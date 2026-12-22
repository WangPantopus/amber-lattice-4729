//
//  PlanRequestsScreen.swift
//  Pantopus
//
//  Board H10 "Requests": spots filled, the "people you've hosted" switch,
//  each request (first name, verified badge, distance band, plans joined,
//  mutual connections, party, hello) with Decline and Accept, and the
//  waitlist. At home, accepting shares the address; the screen says so and
//  the first accept asks once (`confirm_shares_address`).
//

import SwiftUI

@Observable
@MainActor
final class PlanRequestsViewModel {
    let planId: String
    private(set) var plan: PlanDetailDTO?
    private(set) var requests: PlanRequestsResponse?
    private(set) var loadFailed = false
    private(set) var loadError: String?
    private var isLoading = false
    /// Set once a person's profile has been open beside the list: from then on the list stays in view while it is read
    /// again, instead of going blank next to the profile.
    @ObservationIgnored var keepsList = false
    private(set) var working: Set<String> = []
    var error: String?
    /// "Accepted. They're in." after an answer (as Android's toast).
    var toast: String?
    private let api: APIClient

    init(planId: String, api: APIClient = .shared) {
        self.planId = planId
        self.api = api
    }

    var isAtHome: Bool {
        plan?.card.placeKind == .home
    }

    /// The list in view is being read again: nobody on it can be answered until it is in.
    var isRechecking: Bool {
        isLoading && requests != nil
    }

    func load() async {
        guard !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        // Requests are sensitive and actionable: never leave an old roster
        // available while access and current availability are being rechecked.
        if !keepsList {
            plan = nil
            requests = nil
        }
        loadFailed = false
        loadError = nil
        do {
            async let detail = PlansStoreReads.detail(id: planId)
            async let list = PlansStoreReads.requests(planId: planId)
            let (loadedPlan, loadedRequests) = try await (detail, list)
            plan = loadedPlan
            requests = loadedRequests
        } catch {
            plan = nil
            requests = nil
            loadFailed = true
            loadError = PlanErrors.sentence(for: error)
        }
    }

    func accept(_ request: PlanRequestViewDTO, confirmedSharing: Bool) async -> Bool {
        let accepted = await act(request.id) {
            _ = try await api.request(
                PlansEndpoints.accept(planId: planId, requestId: request.id, confirmSharesAddress: isAtHome ? confirmedSharing : nil),
                as: EmptyResponse.self
            )
        }
        if accepted { toast = "Accepted. They're in." }
        return accepted
    }

    func decline(_ request: PlanRequestViewDTO) async -> Bool {
        let declined = await act(request.id) {
            _ = try await api.request(PlansEndpoints.decline(planId: planId, requestId: request.id), as: EmptyResponse.self)
        }
        if declined { toast = "Declined. They won't see who said no." }
        return declined
    }

    /// "Let in people you've hosted".
    func setHostedBefore(_ isOn: Bool) async {
        var rules = Set(plan?.autoRules ?? [])
        if isOn { rules.insert(.hostedBefore) } else { rules.remove(.hostedBefore) }
        var body = UpdatePlanBody()
        body.autoRules = PlanAutoRule.allCases.filter(rules.contains)
        await act("rules") {
            plan = try await api.request(PlansEndpoints.update(id: planId, body))
        }
    }

    @discardableResult
    private func act(_ key: String, _ work: () async throws -> Void) async -> Bool {
        working.insert(key)
        error = nil
        defer { working.remove(key) }
        do {
            try await work()
            PlansStoreReads.changed(planId: planId)
            await load()
            return true
        } catch {
            // Android's words for the two answers the server can refuse.
            if case let APIError.clientError(status, body) = error, status == 409, PlanErrors.code(in: body) == "full" {
                self.error = "Their party doesn't fit the spots left. Make room first, or decline."
            } else if case let APIError.clientError(_, body) = error, PlanErrors.code(in: body) == "not_waiting" {
                self.error = "They're no longer waiting."
            } else {
                self.error = PlanErrors.sentence(for: error)
            }
            return false
        }
    }
}

struct PlanRequestsScreen: View {
    @State private var viewModel: PlanRequestsViewModel
    let onBack: () -> Void
    /// A requester's profile, from their card.
    let onOpenProfile: (String) -> Void
    /// A person was answered: the next one's profile takes the place of theirs, if it is open beside the list.
    let onPersonLeft: (_ person: String, _ next: String?) -> Void
    /// The person whose profile is open beside the list.
    @Environment(\.planPersonBeside) private var personBeside
    @State private var pendingAccept: PlanRequestViewDTO?
    /// How many cards fit across: two or three on a big screen, one on a phone.
    @State private var columns = 1

    init(
        planId: String,
        onOpenProfile: @escaping (String) -> Void,
        onPersonLeft: @escaping (_ person: String, _ next: String?) -> Void,
        onBack: @escaping () -> Void
    ) {
        _viewModel = State(initialValue: PlanRequestsViewModel(planId: planId))
        self.onOpenProfile = onOpenProfile
        self.onPersonLeft = onPersonLeft
        self.onBack = onBack
    }

    var body: some View {
        VStack(spacing: 0) {
            PlanNavBar(title: "Requests", leading: .back, onLeading: onBack)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if let plan = viewModel.plan {
                        // A business's plan lets everyone in or approves each person; it has no "people you've hosted"
                        // rule.
                        let hasSwitch = plan.card.kind != .playdate && !plan.card.isBusiness
                        PlanGridLayout(columns: hasSwitch ? min(columns, 2) : 1, spacing: Spacing.s4) {
                            summary(plan.card)
                            if hasSwitch { hostedSwitch(plan) }
                        }
                    }
                    if let error = viewModel.error {
                        Text(error).planFont(.small).foregroundStyle(Theme.Color.error).fixedSize(horizontal: false, vertical: true)
                    }
                    requestList
                    if viewModel.isAtHome {
                        PlanScopeLine(
                            text: "This plan is at your place. Accepting someone shares your address with them. "
                                + "Declining needs no reason, and they won't see who said no.",
                            icon: .home
                        )
                    } else {
                        PlanScopeLine(text: "Declining needs no reason, and they won't see who said no.")
                    }
                    waitlist
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s1)
                .padding(.bottom, Spacing.s6)
            }
            .keepsOpenPersonInView(columns: columns, card: cardId)
            .refreshable { await viewModel.load() }
        }
        .readsPlanPageColumns($columns)
        .background(Theme.Color.appBg)
        .overlay(alignment: .bottom) {
            if let toast = viewModel.toast {
                ToastView(message: ToastMessage(text: toast))
                    .padding(.bottom, Spacing.s8)
                    .dismissToast(after: toast, minimum: 2.5) {
                        viewModel.toast = nil
                    }
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .task {
            if let notice = PlansNavigator.shared.notice {
                PlansNavigator.shared.notice = nil
                viewModel.error = notice
            }
            await viewModel.load()
        }
        .refreshesOnStoreChange(affects: { PlansStoreReads.affects($0) }, perform: { await viewModel.load() })
        .onChange(of: personBeside) { _, person in
            // Read again once their profile is closed, as on the way back from a pushed one.
            if person == nil { Task { await viewModel.load() } } else { viewModel.keepsList = true }
        }
        .alert(
            // The brief's words (section 6), as on Android.
            "Accepting shares your address with them",
            isPresented: Binding(get: { pendingAccept != nil }, set: { if !$0 { pendingAccept = nil } }),
            presenting: pendingAccept
        ) { request in
            Button("Accept and share") {
                PlanHomeSharing.markConfirmed(viewModel.planId)
                answer(request) { await viewModel.accept(request, confirmedSharing: true) }
            }
            Button("Not now", role: .cancel) {}
        } message: { request in
            let first = PlanCardLines.firstName(request.user.displayName)
            Text("\(first) will see your address, your note and who's going. You'll be asked once for this plan.")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planRequests")
    }

    private func summary(_ card: PlanCardDTO) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            // Board H10: "Seahawks game · Sun 1:25 PM".
            Text("\(card.details?.game.map { "\($0.label) game" } ?? card.title) · \(PlanScreenLines.shortWhen(card))")
                .planFont(.small)
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appTextSecondary)
            HStack {
                (Text("\(card.goingCount) of \(card.spots)").fontWeight(.semibold)
                    + Text(" spots filled").foregroundColor(Theme.Color.appTextSecondary))
                    .planFont(.small)
                    .foregroundStyle(Theme.Color.appText)
                Spacer()
                Text(card.isFull ? "Full" : "\(card.spotsLeft) left").planFont(.small).foregroundStyle(Theme.Color.appTextSecondary)
            }
            PlanSlotMeter(spots: card.spots, filled: card.goingCount)
        }
        .accessibilityElement(children: .combine)
    }

    private func hostedSwitch(_ plan: PlanDetailDTO) -> some View {
        let isOn = plan.autoRules?.contains(.hostedBefore) ?? false
        return Toggle(isOn: Binding(get: { isOn }, set: { new in Task { await viewModel.setHostedBefore(new) } })) {
            VStack(alignment: .leading, spacing: 0) {
                Text("Let in people you've hosted").planFont(.bodyStrong).foregroundStyle(Theme.Color.appText)
                Text("They get in right away, until the spots fill").planFont(.small).foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .tint(Theme.Color.successSolid)
        .disabled(viewModel.working.contains("rules"))
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).fill(Theme.Color.appSurface))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityIdentifier("planHostedBeforeSwitch")
    }

    @ViewBuilder private var requestList: some View {
        if let pending = viewModel.requests?.pending {
            if pending.isEmpty {
                Text("No requests right now. We'll tell you when someone asks.")
                    .planFont(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            } else {
                cards(pending, spacing: Spacing.s4)
            }
        } else if viewModel.loadFailed {
            Text(viewModel.loadError ?? "Couldn't load requests. Try again.")
                .planFont(.small)
                .foregroundStyle(Theme.Color.error)
                .fixedSize(horizontal: false, vertical: true)
            Button("Try again") { Task { await viewModel.load() } }.planButton(.secondary, size: .small)
        } else {
            Shimmer(width: nil, height: 140, cornerRadius: Radii.xl2)
        }
    }

    @ViewBuilder private var waitlist: some View {
        if let waiting = viewModel.requests?.waitlisted, waiting.isEmpty {
            Text("Waitlist: nobody yet").planFont(.caption).foregroundStyle(Theme.Color.appTextSecondary)
        } else if let waiting = viewModel.requests?.waitlisted {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Text.planOverline("Waitlist")
                cards(waiting, spacing: Spacing.s3)
            }
        }
    }

    private func cards(_ requests: [PlanRequestViewDTO], spacing: CGFloat) -> some View {
        PlanGridLayout(
            columns: PlanPageWidth.columns(columns, for: requests.count),
            spacing: columns > 1 ? Spacing.s4 : spacing
        ) {
            ForEach(requests) { request in
                PlanRequestCard(
                    request: request,
                    kind: viewModel.plan?.card.kind ?? .watchParty,
                    isWorking: viewModel.working.contains(request.id),
                    onDecline: { answer(request) { await viewModel.decline(request) } },
                    onAccept: { accept(request) },
                    // A business's team sees a guest's first name only: no profile, no derived facts.
                    onOpenProfile: viewModel.plan?.card.isBusiness == true ? nil : onOpenProfile,
                    isBusiness: viewModel.plan?.card.isBusiness == true
                )
                // Cards beside each other are read one person at a time.
                .accessibilityElement(children: .contain)
                .id(request.id)
            }
        }
        .allowsHitTesting(!viewModel.isRechecking)
    }

    /// Sends an answer. With the person's profile open beside the list, the next one waiting opens in its place.
    private func answer(_ request: PlanRequestViewDTO, send: @escaping @MainActor () async -> Bool) {
        guard !viewModel.isRechecking else { return }
        let later = (viewModel.requests?.pending ?? []).drop { $0.id != request.id }.dropFirst().map(\.id)
        Task {
            guard await send(), let person = request.user.userId else { return }
            // The answered one can still be in it, while the list is being read again.
            let pending = (viewModel.requests?.pending ?? []).filter { $0.id != request.id }
            onPersonLeft(person, (pending.first { later.contains($0.id) } ?? pending.first)?.user.userId)
        }
    }

    private func cardId(of person: String) -> String? {
        guard let requests = viewModel.requests else { return nil }
        return (requests.pending + requests.waitlisted).first { $0.user.userId == person }?.id
    }

    private func accept(_ request: PlanRequestViewDTO) {
        if viewModel.isAtHome, !PlanHomeSharing.isConfirmed(viewModel.planId) {
            pendingAccept = request
        } else {
            answer(request) { await viewModel.accept(request, confirmedSharing: true) }
        }
    }
}

/// One request: who, how far, their party and hello, Decline and Accept.
struct PlanRequestCard: View {
    let request: PlanRequestViewDTO
    let kind: PlanKind
    let isWorking: Bool
    let onDecline: () -> Void
    let onAccept: () -> Void
    /// The requester's profile, from their photo and name; nil leaves them plain.
    var onOpenProfile: ((String) -> Void)?
    /// A business's plan: the team sees what the server sends and nothing derived from it.
    var isBusiness = false
    /// Their profile is open beside the requests (`PlanListBesideProfile`).
    @Environment(\.planPersonBeside) private var personBeside

    private var isOpenBeside: Bool {
        personBeside != nil && personBeside == request.user.userId
    }

    var body: some View {
        PlanCardBox(padding: Spacing.s4) {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                // Beside a taller card, the buttons are at the bottom of both.
                asking
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxHeight: .infinity, alignment: .top)
                HStack(spacing: 10) {
                    Button("Decline", action: onDecline)
                        .planButton(.secondary, size: .small)
                        .accessibilityLabel("Decline \(PlanCardLines.firstName(request.user.displayName))")
                    Button(action: onAccept) {
                        PlanButtonLabel(title: "Accept", kind: .primary, isLoading: isWorking)
                    }
                    .planButton(.primary, size: .small)
                    .accessibilityLabel("Accept \(PlanCardLines.firstName(request.user.displayName))")
                    .accessibilityIdentifier("planAccept.\(request.id)")
                }
                .disabled(isWorking)
            }
        }
        .overlay {
            if isOpenBeside {
                RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous).stroke(Theme.Color.primary600, lineWidth: 1.5)
            }
        }
    }

    /// Who is asking, how they were invited and their hello.
    private var asking: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let userId = request.user.userId, let onOpenProfile {
                Button { onOpenProfile(userId) } label: {
                    who.contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHint("Opens their profile")
                .accessibilityAddTraits(isOpenBeside ? .isSelected : [])
                .accessibilityIdentifier("planRequestPerson")
            } else {
                who
            }
            // A forwarded email invitation: the host sees whose address it went to before saying yes.
            if let address = request.openedInviteTo {
                PlanFactRow(icon: .mail, text: "Opened your invitation to \(address)", strong: false)
                    .accessibilityIdentifier("planRequestInvite")
            } else if request.invited {
                PlanFactRow(icon: .userPlus, text: "You invited them", strong: false)
                    .accessibilityIdentifier("planRequestInvite")
            }
            if let note = request.note, !note.isEmpty {
                Text("\u{201C}\(note)\u{201D}")
                    .planFont(.body)
                    .italic()
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    /// "About 1 mi away · joined 2 plans · 1 mutual connection".
    /// Who is asking: photo, name, verified, the facts and their party.
    private var who: some View {
        HStack(spacing: Spacing.s3) {
            PlanAvatar(name: request.user.displayName, url: request.user.avatarUrl)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: Spacing.s2) {
                    Text(request.user.displayName).planFont(.bodyStrong).foregroundStyle(Theme.Color.appText)
                    if request.user.verifiedAddress { PlanVerifiedLabel(text: "Verified") }
                }
                Text(facts)
                    .planFont(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            // The word carries the state (board P2); VoiceOver hears just the word.
            StatusChip(party, variant: .neutral).accessibilityLabel(party)
        }
        .accessibilityElement(children: .combine)
    }

    private var facts: String {
        var parts: [String] = []
        if let distance = PlanFormat.distance(request.user.distanceBand) {
            parts.append(distance.prefix(1).uppercased() + distance.dropFirst() + " away")
        }
        if request.user.hostedBefore { parts.append("you hosted them before") }
        if let joined = request.user.plansJoined, joined > 0 {
            parts.append("joined \(joined) plan\(joined == 1 ? "" : "s")")
        }
        if let mutual = request.user.mutualConnections, mutual > 0 {
            parts.append("\(mutual) mutual connection\(mutual == 1 ? "" : "s")")
        }
        // Only when nothing else speaks for them (as on Android); never to a business's team.
        if !isBusiness, (request.user.plansJoined ?? 0) == 0, (request.user.mutualConnections ?? 0) == 0, !request.user.hostedBefore {
            parts.append("new to Pantopus")
        }
        return parts.joined(separator: " · ")
    }

    /// "Just Priya", "Priya + 1" (as the host's push says it); for a playdate "2 kids · ages 2–5".
    private var party: String {
        if kind == .playdate {
            let kids = request.kidsCount ?? 1
            let ages = PlanRowModel.ages(request.kidsAgeBands).map { " · \($0)" } ?? ""
            return "\(kids) kid\(kids == 1 ? "" : "s")\(ages)"
        }
        let name = PlanCardLines.firstName(request.user.displayName)
        return request.partySize <= 1 ? "Just \(name)" : "\(name) + \(request.partySize - 1)"
    }
}

/// Whether the host already agreed, for this plan at home, that accepting shares the address.
@MainActor
enum PlanHomeSharing {
    static func isConfirmed(_ planId: String) -> Bool {
        UserDefaults.standard.bool(forKey: key(planId))
    }

    static func markConfirmed(_ planId: String) {
        UserDefaults.standard.set(true, forKey: key(planId))
    }

    private static func key(_ planId: String) -> String {
        "pantopus.plans.shareConfirmed.\(ScreenStore.accountKey).\(planId.lowercased())"
    }
}
