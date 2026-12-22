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
    /// The request whose answer `error` is about.
    private(set) var failed: String?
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
        failed = nil
        defer { working.remove(key) }
        do {
            try await work()
            PlansStoreReads.changed(planId: planId)
            await load()
            return true
        } catch {
            failed = key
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
    @Environment(\.planPersonFitsBeside) private var fitsBeside
    /// The first person asking was opened by itself, or the host opened somebody.
    @State private var hasOpenedOne = false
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
            PlanNavBar(title: "Requests", plan: viewModel.plan?.card.title, leading: .back, onLeading: onBack)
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
            .keepsOpenPersonInView(columns: columns, people: peopleInLines, card: cardId, open: openPerson)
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
        .onChange(of: firstToOpen, initial: true) { _, first in
            // A list of people to answer starts with the first of them, where their profile fits beside it.
            if let first { openPerson(first) }
        }
        .preference(key: PlanPersonAnswer.Key.self, value: answerBeside)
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
            PlanGridLayout(columns: columns) {
                ForEach(0..<columns, id: \.self) { _ in Shimmer(width: nil, height: 140, cornerRadius: Radii.xl2) }
            }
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
                    onOpenProfile: opensProfiles,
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
        request(of: person)?.id
    }

    private func request(of person: String) -> PlanRequestViewDTO? {
        guard let requests = viewModel.requests else { return nil }
        return (requests.pending + requests.waitlisted).first { $0.user.userId == person }
    }

    private var opensProfiles: ((String) -> Void)? {
        if viewModel.plan?.card.isBusiness == true { return nil }
        return { openPerson($0) }
    }

    private func openPerson(_ person: String) {
        hasOpenedOne = true
        onOpenProfile(person)
    }

    /// Who opens by themselves. A business's team sees no profiles.
    private var firstToOpen: String? {
        guard fitsBeside, !hasOpenedOne, viewModel.plan?.card.isBusiness == false else { return nil }
        return viewModel.requests?.pending.first?.user.userId
    }

    /// The people with a profile, as their cards lie on the page.
    private var peopleInLines: [[String]] {
        guard let requests = viewModel.requests, viewModel.plan?.card.isBusiness == false else { return [] }
        return [requests.pending, requests.waitlisted].flatMap { part in
            part.inLines(of: PlanPageWidth.columns(columns, for: part.count)).map { $0.compactMap(\.user.userId) }
        }
    }

    /// Decline and Accept at the foot of the profile that is open.
    private var answerBeside: PlanPersonAnswer? {
        guard let personBeside, let request = request(of: personBeside) else { return nil }
        return PlanPersonAnswer(
            person: personBeside,
            name: PlanCardLines.firstName(request.user.displayName),
            isWorking: viewModel.working.contains(request.id),
            isResting: viewModel.isRechecking,
            error: viewModel.failed == request.id ? viewModel.error : nil,
            decline: { answer(request) { await viewModel.decline(request) } },
            accept: { accept(request) }
        )
    }

    private func accept(_ request: PlanRequestViewDTO) {
        if viewModel.isAtHome, !PlanHomeSharing.isConfirmed(viewModel.planId) {
            pendingAccept = request
        } else {
            answer(request) { await viewModel.accept(request, confirmedSharing: true) }
        }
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
