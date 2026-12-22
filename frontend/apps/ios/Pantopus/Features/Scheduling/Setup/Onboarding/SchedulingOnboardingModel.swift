//
//  SchedulingOnboardingModel.swift
//  Pantopus
//
//  A6 Scheduling Onboarding view-model — Home (green, 3 steps: Members ·
//  Combine · Share) and Business (violet, 4 steps: Link · Service · Team ·
//  Confirm). The Members / Team steps list the real household (occupants) or
//  team (business members). On finish: Business claims its slug (PUT
//  booking-page/slug), then both create an event type for the owner
//  (collective/round_robin for Home; one_on_one + requires_approval for
//  Business) and make the chosen people its assignees, as web's
//  OnboardingWizard does. Conforms `WizardModel`.
//  Matches `onboarding-home-frames.jsx` / `onboarding-business-frames.jsx`.
//

import Foundation
import Observation
import SwiftUI

@Observable
@MainActor
// swiftlint:disable:next type_body_length
final class SchedulingOnboardingModel: WizardModel {
    enum Flow { case home, business }

    let flow: Flow
    let owner: SchedulingOwner
    let push: @MainActor (SchedulingRoute) -> Void

    private(set) var stepIndex = 1
    private(set) var isFinished = false
    var pendingShareURL: URL?
    private(set) var isSubmitting = false
    /// Inline failure copy for the wizard footer when finishSetup couldn't
    /// create the event type. The wizard stays on the last input step so the
    /// user can retry — advancing to the success frame on failure showed
    /// "taking bookings" over a page with zero event types. Mirrors Android's
    /// `OnboardingHomeBusinessViewModel.submitError`.
    private(set) var submitError: String?

    /// A real occupant or teammate; `id` is the user id assignees take.
    struct Person: Identifiable, Hashable {
        let id: String
        let name: String
        let role: String
    }

    enum PeopleState: Equatable { case loading, ready, failed }

    /// The household (Home) or team (Business) from the server, never seeded.
    private(set) var people: [Person] = []
    private(set) var peopleState: PeopleState = .loading
    private var peopleEdited = false

    // Home state.
    var selectedMembers: Set<String> = []
    var combineMode: String = "collective" // collective | round_robin
    var roundRobinRule: String = "balanced" // balanced | priority

    /// Business state.
    var slug = "" {
        didSet {
            // Backend slug charset only (lowercase letters, digits, hyphens) — see
            // FirstRunWizardModel.slug for the rationale; both wizards share the behavior.
            let cleaned = String(slug.lowercased().filter { "abcdefghijklmnopqrstuvwxyz0123456789-".contains($0) })
            if cleaned != slug { slug = cleaned }
            if slug != oldValue { onSlugEdited() }
        }
    }

    private(set) var slugState: SlugFieldState = .idle
    var serviceType = "consultation"
    var duration = 30
    var priceText = "120"
    var seatedTeam: Set<String> = []
    var confirmMode = "approve" // auto | approve

    private let client = SchedulingClient.shared
    private var slugCheckTask: Task<Void, Never>?

    var theme: SchedulingIdentityTheme {
        owner.theme
    }

    var identity: WizardIdentity {
        flow == .home ? .home : .business
    }

    var accent: Color {
        identity.accent
    }

    var accentBg: Color {
        identity.accentBg
    }

    var paidEnabled: Bool {
        SchedulingFeatureFlags.paidEnabled
    }

    let timezoneIdentifier: String

    init(owner: SchedulingOwner, push: @escaping @MainActor (SchedulingRoute) -> Void) {
        self.owner = owner
        self.push = push
        switch owner {
        case .business: flow = .business
        default: flow = .home
        }
        timezoneIdentifier = SchedulingTime.deviceTimeZoneIdentifier
    }

    // MARK: Steps metadata

    var steps: [(Int, String)] {
        switch flow {
        case .home: [(1, "Members"), (2, "Combine"), (3, "Share")]
        case .business: [(1, "Link"), (2, "Service"), (3, "Team"), (4, "Confirm")]
        }
    }

    var totalSteps: Int {
        steps.count
    }

    /// Steps that actually collect input, which is not always `totalSteps`.
    ///
    /// The Home flow's third rail step ("Share") IS the success frame — see
    /// `onboarding-home-frames.jsx` `HomeSuccess`, which draws the rail at step 3 of 3 with
    /// every step done and no input below it. Treating it as an input step left step 3
    /// rendering an empty body under a live "Continue" button. Business genuinely has four
    /// input steps, so the two counts coincide there. Mirrors Android's
    /// `inputSteps`/`railSteps` split in `OnboardingHomeBusinessViewModel`.
    var inputSteps: Int {
        switch flow {
        case .home: 2
        case .business: 4
        }
    }

    var isSuccess: Bool {
        stepIndex > inputSteps
    }

    var displayStep: Int {
        min(stepIndex, totalSteps)
    }

    // MARK: Derived

    var shareLink: String {
        let s = slug.isEmpty ? "your-link" : slug
        switch flow {
        // The home's real page slug, captured at finishSetup — a hardcoded guess here
        // ("family") produced a link that 404'd or opened a stranger's page.
        case .home:
            if let pageSlug, !pageSlug.isEmpty { return "pantopus.com/book/\(pageSlug)" }
            return "pantopus.com/book/…"
        case .business: return "pantopus.com/book/\(s)"
        }
    }

    /// The owner's real BookingPage slug, from the finishSetup page-update response.
    private(set) var pageSlug: String?

    private var bizStep1Ready: Bool {
        if case .available = slugState { return true }
        return false
    }

    // MARK: WizardModel chrome

    var chrome: WizardChrome {
        let title = flow == .home ? "Family scheduling" : "Business booking"
        if isSuccess {
            return WizardChrome(
                title: title,
                progressLabel: .stepOf(current: totalSteps, total: totalSteps),
                progressFraction: 1,
                leading: .back,
                primaryCTALabel: "Share link",
                primaryCTAEnabled: true,
                primaryCTAIdentifier: "onboardingShare",
                secondaryCTA: WizardSecondaryCTA(
                    label: flow == .home ? "Members" : "Add service",
                    identifier: "onboardingSecondary",
                    icon: flow == .home ? .users : .plus
                ),
                isSubmitting: false,
                dirty: false,
                showsProgressBar: false
            )
        }
        return WizardChrome(
            title: title,
            progressLabel: .stepOf(current: displayStep, total: totalSteps),
            progressFraction: Double(displayStep) / Double(totalSteps),
            // Design: every onboarding step (incl. step 1) leads with a back
            // chevron — no X / discard sheet. `.back` exits via leadingTapped().
            leading: .back,
            primaryCTALabel: primaryLabel,
            primaryCTAEnabled: primaryEnabled,
            primaryCTAIdentifier: "onboardingPrimary",
            secondaryCTA: secondaryCTA,
            isSubmitting: isSubmitting,
            dirty: stepIndex > 1 || !slug.isEmpty || peopleEdited,
            showsProgressBar: false
        )
    }

    private var primaryLabel: String {
        switch flow {
        case .home:
            switch stepIndex {
            case 1: "Continue · \(selectedMembers.count) selected"
            default: "Continue"
            }
        case .business:
            switch stepIndex {
            case 1: "Continue · add a service"
            case 4: "Finish setup"
            default: "Continue"
            }
        }
    }

    private var primaryEnabled: Bool {
        if flow == .business && stepIndex == 1 { return bizStep1Ready }
        // An empty household can still continue, as on web.
        if flow == .home && stepIndex == 1 { return !selectedMembers.isEmpty || (peopleState == .ready && people.isEmpty) }
        return true
    }

    private var secondaryCTA: WizardSecondaryCTA? {
        switch flow {
        case .home where stepIndex == 2:
            WizardSecondaryCTA(label: "Use defaults", identifier: "onboardingDefaults")
        case .business where stepIndex == 2:
            WizardSecondaryCTA(label: "Use defaults", identifier: "onboardingDefaults")
        case .business where stepIndex == 3:
            WizardSecondaryCTA(label: "Skip · just me", identifier: "onboardingSkipTeam")
        default:
            nil
        }
    }

    func leadingTapped() {
        if isSuccess {
            // Back out of success to the last step that takes input. Using `totalSteps` here
            // would leave Home stuck (rail step 3 is itself the success frame).
            stepIndex = inputSteps
            return
        }
        if stepIndex == 1 { isFinished = true } else { stepIndex -= 1 }
        submitError = nil
    }

    func discardConfirmed() {
        isFinished = true
    }

    func primaryTapped() {
        guard !isSubmitting else { return }
        if isSuccess {
            pendingShareURL = URL(string: "https://\(shareLink)")
            return
        }
        if stepIndex < inputSteps {
            if flow == .business && stepIndex == 1 {
                Task { await claimSlug() }
            } else {
                stepIndex += 1
            }
        } else {
            Task { await finishSetup() }
        }
    }

    func secondaryTapped() {
        if isSuccess { isFinished = true
            return
        }
        // "Skip · just me" seats only the signed-in user.
        if flow == .business, stepIndex == 3, case let .signedIn(user) = AuthManager.shared.state { seatedTeam = [user.id] }
        // Defaults / skip simply advance. Gate on `inputSteps`, not `totalSteps`, or Home's
        // skip would jump straight to the success frame without ever running finishSetup().
        if stepIndex < inputSteps { stepIndex += 1 } else { Task { await finishSetup() } }
    }

    func finishAfterShare() {
        isFinished = true
    }

    // MARK: Members / team selection

    func toggleMember(_ id: String) {
        peopleEdited = true
        if selectedMembers.contains(id) { selectedMembers.remove(id) } else { selectedMembers.insert(id) }
    }

    func toggleSeat(_ id: String) {
        peopleEdited = true
        if seatedTeam.contains(id) { seatedTeam.remove(id) } else { seatedTeam.insert(id) }
    }

    /// Loads the real household (occupants) or team (business members), the same
    /// sources web's OnboardingWizard uses, and selects everyone by default.
    func loadPeople() async {
        peopleState = .loading
        do {
            switch owner {
            case let .home(homeId):
                let response: OccupantsResponse = try await client.request(
                    HomesEndpoints.listOccupants(homeId: homeId)
                )
                people = response.occupants.filter(\.isActive).map {
                    Person(id: $0.userId, name: $0.displayName ?? $0.username ?? "Member", role: Self.roleLabel($0.role))
                }
                selectedMembers = Set(people.map(\.id))
            case let .business(businessId):
                let response: BusinessTeamMembersResponse = try await client.request(
                    BusinessTeamEndpoints.members(businessId: businessId)
                )
                people = response.members.compactMap { member in
                    guard let user = member.user else { return nil }
                    return Person(
                        id: user.id,
                        name: user.name ?? user.username ?? "Member",
                        role: member.title ?? Self.roleLabel(member.roleBase)
                    )
                }
                seatedTeam = Set(people.map(\.id))
            case .personal:
                people = []
            }
            peopleState = .ready
        } catch {
            peopleState = .failed
        }
    }

    private static func roleLabel(_ raw: String?) -> String {
        guard let raw, !raw.isEmpty else { return "Member" }
        return raw.replacingOccurrences(of: "_", with: " ").capitalized
    }

    func pickSuggestion(_ s: String) {
        slug = s
    }

    // MARK: Slug check (Business)

    private func onSlugEdited() {
        slugCheckTask?.cancel()
        let candidate = slug.trimmingCharacters(in: .whitespaces)
        guard !candidate.isEmpty else { slugState = .idle
            return
        }
        slugState = .checking
        slugCheckTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 450_000_000)
            guard !Task.isCancelled else { return }
            await self?.runSlugCheck(candidate)
        }
    }

    private func runSlugCheck(_ candidate: String) async {
        guard candidate == slug.trimmingCharacters(in: .whitespaces) else { return }
        do {
            let result: CheckSlugResponse = try await client.request(SchedulingEndpoints.checkSlug(owner: owner, slug: candidate))
            guard candidate == slug.trimmingCharacters(in: .whitespaces) else { return }
            slugState = result.available ? .available : .taken(suggestions: result.suggestions ?? [])
        } catch {
            guard candidate == slug.trimmingCharacters(in: .whitespaces) else { return }
            slugState = .idle
        }
    }

    private func claimSlug() async {
        let candidate = slug.trimmingCharacters(in: .whitespaces)
        guard !candidate.isEmpty else { return }
        isSubmitting = true
        defer { isSubmitting = false }
        do {
            _ = try await client.request(SchedulingEndpoints.updateBookingPageSlug(
                owner: owner,
                BookingPageSlugRequest(slug: candidate)
            )) as BookingPageResponse
            stepIndex = 2
        } catch let error as SchedulingError {
            if error.code == "SLUG_TAKEN" {
                await runSlugCheck(candidate)
            } else {
                // Not a taken slug — misreporting "taken" sent people hunting for a new handle.
                slugState = .error(message: error.userMessage ?? "Couldn't save the link. Try again.")
            }
        } catch {
            slugState = .error(message: "Couldn't save the link. Check your connection and try again.")
        }
    }

    // MARK: Finish — create the owner's event type

    private func finishSetup() async {
        isSubmitting = true
        submitError = nil
        defer { isSubmitting = false }

        let assignment = flow == .home ? (combineMode == "round_robin" ? "round_robin" : "collective") : "one_on_one"
        let requiresApproval = flow == .business ? (confirmMode == "approve") : false
        // Overflow-safe: `Int(priceText).map { $0 * 100 }` trapped on 17+ digit
        // input (the numpad field has no length cap). Oversized input degrades
        // to "no price" instead of crashing mid-finish.
        let priceCents: Int? = (flow == .business && paidEnabled)
            ? Int(priceText).flatMap { dollars -> Int? in
                let result = dollars.multipliedReportingOverflow(by: 100)
                return result.overflow ? nil : result.partialValue
            }
            : nil

        let name = serviceName
        var created = false
        var eventTypeId: String?
        var attempt = 0
        while attempt < 4 {
            let suffix = attempt == 0 ? "" : "-\(attempt + 1)"
            let etSlug = "\(flow == .home ? "household" : serviceType)-meeting\(suffix)"
            let request = CreateEventTypeRequest(
                name: name,
                slug: etSlug,
                durations: [duration],
                defaultDuration: duration,
                locationMode: serviceLocationMode,
                assignmentMode: assignment,
                requiresApproval: requiresApproval,
                priceCents: priceCents
            )
            do {
                let response: EventTypeResponse = try await client.request(
                    SchedulingEndpoints.createEventType(owner: owner, request)
                )
                eventTypeId = response.eventType.id
                created = true
                break
            } catch let error as SchedulingError {
                if error.code == "SLUG_TAKEN" { attempt += 1
                    continue
                }
                submitError = error.userMessage ?? "Couldn't finish setup. Try again."
                return
            } catch {
                submitError = "Couldn't finish setup. Check your connection and try again."
                return
            }
        }
        guard created else {
            submitError = "Couldn't finish setup. Try again."
            return
        }

        // The chosen members / seated teammates host the event type. Availability
        // for Home and Business comes from its assignees, so without this the
        // new event type had no bookable times. Best effort, as on web.
        let hostIds = flow == .home ? selectedMembers : seatedTeam
        if let eventTypeId, !hostIds.isEmpty {
            let assignees = hostIds.sorted().map {
                AssigneesRequest.Assignee(subjectId: $0, subjectType: "user", weight: 1, priority: 0, isActive: true)
            }
            _ = try? await client.request(
                SchedulingEndpoints.setEventTypeAssignees(owner: owner, id: eventTypeId, AssigneesRequest(assignees: assignees)),
                as: AssigneesResponse.self
            )
        }

        // Seed page timezone and publish only AFTER the event type exists. Pages insert
        // with is_live=false and the success frame tells the user their link is live, so
        // the wizard must flip it — otherwise the shared link 404s until Booking Page
        // Management is visited. Publishing BEFORE creation left a live page with zero
        // event types whenever creation failed. Web's wizards send the same trio
        // (SetupWizard.tsx / OnboardingWizard.tsx).
        let pageResult = try? await client.request(SchedulingEndpoints.updateBookingPage(
            owner: owner,
            BookingPageUpdateRequest(timezone: timezoneIdentifier, isLive: true, isPaused: false)
        )) as BookingPageResponse
        // Capture the real slug — the Home success screen's share link derives from it.
        pageSlug = pageResult?.page.slug

        stepIndex = totalSteps + 1
    }
}
