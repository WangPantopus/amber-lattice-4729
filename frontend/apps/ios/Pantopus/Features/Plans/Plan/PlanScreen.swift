//
//  PlanScreen.swift
//  Pantopus
//
//  One plan (boards J1 to J9 for a guest, H9 for its host): the map on
//  top, the plan in a panel that overlaps it, and one main action in the
//  sticky footer. J8 ("Didn't work out") and J9 (a playdate for someone
//  without a verified address) are plain screens with a top bar.
//

import SwiftUI

struct PlanScreen: View {
    @State private var viewModel: PlanScreenViewModel
    let intent: PlanOpenIntent
    @Binding var path: [PlansRoute]
    let onHost: (PlansHostStart?) -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    /// Where the plan's own pages open beside it (the Plans tab on a wide screen).
    @Environment(PlansPagesBeside.self) private var pages: PlansPagesBeside?
    @State private var needsForegroundRead = false
    @State private var showsAsk = false
    @State private var askIsChange = false
    @State private var confirmation: PlanConfirmation?
    @State private var showsCancel = false
    @State private var showsInvite = false
    /// The public card an open ask or invite sheet was opened with. Leaving the app clears
    /// the plan until it is read again; the sheet and what was typed in it stay.
    @State private var sheetCard: PlanCardDTO?
    @State private var showsReport = false
    @State private var toast: String?
    @State private var toastOpensSaved = false // "Saved.": it has the way to Saved
    @State private var askedOnOpen = false
    /// The assistant, opened about this plan ("Ask Pantopus", not asking to join).
    @State private var pantopusTopic: AIAskTopic?

    init(planId: String, intent: PlanOpenIntent, path: Binding<[PlansRoute]>, onHost: @escaping (PlansHostStart?) -> Void) {
        _viewModel = State(initialValue: PlanScreenViewModel(planId: planId))
        self.intent = intent
        _path = path
        self.onHost = onHost
    }

    var body: some View {
        Group {
            switch viewModel.phase {
            case .loading:
                loading
            case .loaded:
                if let card = viewModel.card { loaded(card) } else { loading }
            case let .needsVerification(city, invitedBy):
                PlanVerifyScreen(city: city, invitedBy: invitedBy, onClose: close)
            case .unavailable:
                unavailable
            case let .error(message):
                errorState(message)
            }
        }
        .planHeaderFits()
        .toolbar(.hidden, for: .navigationBar)
        .background(Theme.Color.appBg)
        // Opens out of its card on the Plans map; drag it down to close it back in.
        .itemZoomDestination(.plan, id: viewModel.planId)
        .task {
            // An email or text invitation becomes this account's before the plan is read.
            if case let .invite(token) = intent, !askedOnOpen { await viewModel.claimInvite(token: token) }
            if case let .openLink(token) = intent, !askedOnOpen { await viewModel.claimOpenLink(token: token) }
            if case let .spot(token) = intent, !askedOnOpen { await viewModel.readSpot(token: token) }
            await viewModel.resume()
            if let notice = PlansNavigator.shared.notice {
                PlansNavigator.shared.notice = nil
                viewModel.actionError = notice
            }
            if let done = PlansNavigator.shared.toast { (PlansNavigator.shared.toast, toast) = (nil, done) }
            guard !askedOnOpen else { return }
            askedOnOpen = true
            if intent == .ask, let viewer = viewModel.card?.viewer, viewer.canAsk || viewer.cannotAskReason == .fullUseWaitlist {
                showsAsk = true
            }
            if intent == .chat { openChat() }
        }
        .keepsPlanCurrent(viewModel)
        .opensChatAskedAgain(for: viewModel.planId, isRead: viewModel.plan != nil, open: openChat)
        .onDisappear { viewModel.suspend() }
        .onChange(of: scenePhase) { _, phase in sceneChanged(phase) }
        .sheet(isPresented: $showsAsk) { askSheet }
        .sheet(isPresented: $showsCancel) { PlanCancelSheet(viewModel: viewModel) { showsCancel = false } }
        .sheet(
            isPresented: $showsInvite,
            onDismiss: { Task { await viewModel.load() } },
            content: { if let card = viewModel.card ?? sheetCard { PlanInviteSheet(card: card) } }
        )
        .onChange(of: showsAsk || showsInvite) { _, shows in sheetCard = shows ? viewModel.card : nil }
        .askPantopus($pantopusTopic)
        .confirmationDialog("Report this plan", isPresented: $showsReport, titleVisibility: .visible) {
            ForEach(PlanReportReason.all, id: \.token) { reason in
                Button(reason.label) {
                    Task { if await viewModel.report(reason: reason.token) { toast = "Thanks. We'll look into it." } }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Pantopus reviews every report. The host isn't told who reported.")
        }
        .alert(
            confirmation?.title ?? "",
            isPresented: Binding(get: { confirmation != nil }, set: { if !$0 { confirmation = nil } }),
            presenting: confirmation
        ) { item in
            Button(item.confirmLabel, role: .destructive) {
                Task { if let done = await item.perform(viewModel) { toast = done } }
            }
            Button("Not now", role: .cancel) {}
        } message: { item in
            Text(item.message)
        }
        .modifier(AsksAboutTable(question: $viewModel.tableQuestion) { words in
            toast = words ?? toast
            viewModel.tableAnswered()
        })
        .modifier(AsksTableForPlan(ask: $viewModel.askingTable) { await viewModel.load() })
        // From the page about its time, which may stand beside it.
        .onChange(of: PlansNavigator.shared.said, initial: true) { _, said in
            guard let said, said.planId == viewModel.planId else { return }
            (PlansNavigator.shared.said, toast) = (nil, said.words)
        }
        .environment(\.planOpenRoute) { open($0) } // B5: the check and the guest list with money
        .overlay(alignment: .bottom) { toastView }
        .onChange(of: viewModel.notice) { _, notice in
            guard let notice else { return }
            toast = notice
            viewModel.notice = nil
        }
        .onChange(of: viewModel.nextPlanId) { _, next in
            guard let next else { return }
            viewModel.nextPlanId = nil
            openNext(next)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planScreen")
    }

    // MARK: - Loaded

    @ViewBuilder
    private func loaded(_ card: PlanCardDTO) -> some View {
        switch viewModel.mode {
        case let .notThisTime(status):
            PlanNotThisTimeScreen(
                card: card,
                status: status,
                otherPlans: viewModel.otherPlans,
                onBack: close,
                onOpen: openOther,
                onSeeAll: close
            ) { onHost(PlansHostStart(kind: card.kind)) }
        default:
            mapLayout(card)
        }
    }

    private func mapLayout(_ card: PlanCardDTO) -> some View {
        // The map runs under the status bar; the buttons over it stay below it.
        ZStack(alignment: .top) {
            planScroll(card)
            topButtons(card)
        }
    }

    private func planScroll(_ card: PlanCardDTO) -> some View {
        PlanBringScroll { // a ScrollView that "See what to bring" can scroll to the bring card
            VStack(spacing: 0) {
                PlanHeader(card: card, viewModel: viewModel)
                PlanScreenSections(
                    viewModel: viewModel,
                    onOpenHost: { open(.profile(userId: $0)) },
                    onOpenRequests: { open(.requests(planId: viewModel.planId)) },
                    onInvite: { showsInvite = true },
                    onOpenChat: openChat,
                    onChange: { open(.change(planId: viewModel.planId)) },
                    onCancel: { showsCancel = true },
                    onConfirm: { confirmation = $0 },
                    onAnswer: {
                        askIsChange = true
                        showsAsk = true
                    },
                    onOpenGuests: { open(.whosComing(planId: viewModel.planId)) },
                    onOpenBring: { open(.bringList(planId: viewModel.planId)) }
                )
                .padding(.horizontal, Spacing.s4)
                .padding(.top, 18)
                .padding(.bottom, Spacing.s6)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(
                    UnevenRoundedRectangle(topLeadingRadius: 22, topTrailingRadius: 22, style: .continuous)
                        .fill(Theme.Color.appBg)
                )
                .padding(.top, -22)
            }
        }
        .scrollIndicators(.hidden)
        .ignoresSafeArea(edges: .top)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            PlanFooter(
                viewModel: viewModel,
                onAsk: { change in (askIsChange, showsAsk) = (change, true) },
                onConfirm: { confirmation = $0 }
            )
            PlanSamePeopleFooter(viewModel: viewModel, onHost: onHost)
        }
        .refreshableUnlessZoomed { await viewModel.refreshWithSpot() }
    }

    private func topButtons(_ card: PlanCardDTO) -> some View {
        HStack(spacing: Spacing.s2) {
            PlanGlassButton(icon: .chevronLeft, label: "Back", action: close)
                .accessibilityIdentifier("planBack")
            Spacer()
            AskPantopusButton(accessibilityIdentifier: "planAskPantopus", isDisc: true) {
                pantopusTopic = .plan(id: card.id, title: card.title, isHost: viewModel.mode == .hosting)
            } label: {
                AskPantopusGlyph()
                    .frame(width: 44, height: 44)
                    .background(Circle().fill(.regularMaterial))
                    .shadow(color: .black.opacity(0.12), radius: 5, x: 0, y: 2)
                    .contentShape(Circle())
            }
            // Nothing to share once it's cancelled or over (as on Android), nor ever for a private plan (invitations only).
            if !card.isPrivate, card.state != .cancelled, card.state != .ended, let url = card.shareUrl.flatMap(URL.init(string:)) {
                ThingShareMenu(ref: ChatItemRef(kind: "plan", id: card.id), url: url, message: card.title) {
                    PlanGlassIcon(icon: .share)
                }
                .accessibilityLabel("Share")
                .accessibilityIdentifier("planShare")
            }
            if viewModel.mode != .hosting, let saved = viewModel.plan?.saved {
                PlanSaveButton(planId: card.id, saved: saved) { words, isSaved in (toast, toastOpensSaved) = (words, isSaved) }
            }
            PlanHostInsightsButton(card: card, isHosting: viewModel.mode == .hosting)
            if viewModel.mode != .hosting {
                Menu {
                    Button("Report this plan", role: .destructive) { showsReport = true }
                    Button("Block \(PlanCardLines.hostName(card))", role: .destructive) {
                        confirmation = .blockHost(name: PlanCardLines.hostName(card))
                    }
                } label: {
                    PlanGlassIcon(icon: .moreHorizontal)
                }
                .accessibilityLabel("More: report or block")
                .accessibilityIdentifier("planMore")
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.top, Spacing.s1)
    }

    private func openChat() {
        guard let room = viewModel.plan?.chatRoomId, let card = viewModel.card else { return }
        let calendar = PlanFormat.calendar(for: card.timezone)
        let when = PlanFormat.rowWhen(state: card.state, start: card.startsAtDate, end: card.endsAtDate, calendar: calendar)
            ?? PlanFormat.dayPart(card.dayPart)
        let host = PlanCardLines.hostName(card)
        let place = viewModel.plan?.place?.name ?? (card.placeKind == .home ? "\(host)'s place" : card.area.label)
        open(.planChat(PlanChatRoute(
            roomId: room,
            planId: card.id,
            title: card.details?.game.map { "\($0.label) game" } ?? card.title,
            kind: card.kind,
            when: when,
            place: place,
            closedNote: viewModel.plan.flatMap { PlanChatRules.closedNote($0) },
            peopleCount: viewModel.plan?.people.map { people in people.reduce(0) { $0 + max($1.partySize, 1) } }
        )))
    }

    private func openOther(_ card: PlanCardDTO) {
        path.append(.plan(id: card.id, intent: .view))
    }

    private func close() {
        if path.isEmpty { dismiss() } else { path.removeLast() }
    }

    // MARK: - Other phases

    private var loading: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            PlanHeaderShimmer()
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Shimmer(width: 120, height: 30, cornerRadius: Radii.pill)
                Shimmer(width: 280, height: 28, cornerRadius: Radii.xs)
                Shimmer(width: 220, height: 16, cornerRadius: Radii.xs)
                Shimmer(width: nil, height: 72, cornerRadius: Radii.xl)
            }
            .padding(.horizontal, Spacing.s4)
            Spacer()
        }
        .ignoresSafeArea(edges: .top)
        .overlay(alignment: .topLeading) {
            PlanGlassButton(icon: .chevronLeft, label: "Back", action: close).padding(.horizontal, Spacing.s3)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Loading the plan")
    }

    private var unavailable: some View {
        // The plan's one link for everyone refused (contract 6.9): the words for an invitation that's gone.
        PlanMessageScreen(
            title: viewModel.openLinkRefused ? "This invitation isn't available anymore" : "This plan isn't available",
            message: viewModel.openLinkRefused ? "Ask the person who shared the link to send it again."
                : "It may have ended, been cancelled, or be just for people closer by.",
            onBack: close
        ) {
            // A way on, as on Android (J8's "See all plans" goes back the same way).
            Button("See other plans", action: close)
                .planButton(.secondary, size: .small)
                .frame(maxWidth: 220)
                .accessibilityIdentifier("planSeeOtherPlans")
        }
    }

    private func errorState(_ message: String) -> some View {
        PlanMessageScreen(title: "Couldn't load this plan", message: message, onBack: close) {
            Button("Try again") { Task { await viewModel.load() } }
                .planButton(.secondary, size: .small)
                .frame(maxWidth: 220)
        }
    }

    @ViewBuilder private var toastView: some View {
        if let toast {
            ToastView(message: ToastMessage(text: toast), action: toastOpensSaved ? SavedDoor.toastAction("plans") : nil)
                .padding(.bottom, 96)
                .dismissToast(after: toast, minimum: toastOpensSaved ? 6 : 2.5) {
                    (self.toast, toastOpensSaved) = (nil, false)
                }
        }
    }
}

// MARK: - Small shared pieces

private extension PlanScreen {
    /// One of the plan's own pages: beside the plan where the screen has room for both, else over it.
    func open(_ page: PlansRoute) {
        if let pages, pages.takes(pageOf: viewModel.planId) {
            pages.open(page, beside: path)
        } else if path.last != page {
            path.append(page)
        }
    }

    /// A repeating plan's next date, in place of the date just skipped (Plans step 2).
    func openNext(_ id: String) {
        PlansNavigator.shared.toast = PlanRepeatCopy.skippedToast
        let route = PlansRoute.plan(id: id, intent: .view)
        if let last = path.last, case .plan = last { path[path.count - 1] = route } else { path.append(route) }
    }

    func sceneChanged(_ phase: ScenePhase) {
        if phase == .background {
            needsForegroundRead = true
            viewModel.suspend()
        } else if phase == .active, needsForegroundRead {
            needsForegroundRead = false
            Task { await viewModel.resume() }
        }
    }
}

/// A 44 pt round glass button over a map.
struct PlanGlassButton: View {
    let icon: PantopusIcon
    let label: String
    let action: () -> Void

    var body: some View {
        Button(action: action) { PlanGlassIcon(icon: icon) }
            .buttonStyle(.plain)
            .accessibilityLabel(label)
    }
}

struct PlanGlassIcon: View {
    let icon: PantopusIcon

    var body: some View {
        Icon(icon, size: 20, color: Theme.Color.appText)
            .frame(width: 44, height: 44)
            .background(Circle().fill(.regularMaterial))
            .shadow(color: .black.opacity(0.12), radius: 5, x: 0, y: 2)
            .contentShape(Circle())
            .pointerLift(cornerRadius: Radii.pill)
    }
}

/// A plain screen with a back button, a title and a sentence.
struct PlanMessageScreen<Extra: View>: View {
    let title: String
    let message: String
    let onBack: () -> Void
    @ViewBuilder var extra: () -> Extra

    init(title: String, message: String, onBack: @escaping () -> Void, @ViewBuilder extra: @escaping () -> Extra = { EmptyView() }) {
        self.title = title
        self.message = message
        self.onBack = onBack
        self.extra = extra
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            PlanNavBar(title: "", leading: .back, onLeading: onBack)
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text(title).planFont(.h2).foregroundStyle(Theme.Color.appText)
                Text(message)
                    .planFont(.body)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, Spacing.s4)
            extra().padding(.horizontal, Spacing.s4)
            Spacer()
        }
    }
}

// MARK: - Asking and answering

extension PlanScreen {
    private static let tryAgain = "We couldn't send that. Please try again."

    /// J3/J4's ask, or board 18's answer sheet (Plans for the holidays) for someone invited to a private plan that
    /// takes answers, or in it and changing their answer.
    @ViewBuilder var askSheet: some View {
        if let card = viewModel.card ?? sheetCard, answersHere(card) {
            PlanAnswerSheet(
                card: card,
                prefill: viewModel.answerPrefill,
                onIn: { await viewModel.answerIn($0) },
                onMaybe: { await viewModel.sayMaybe() ? nil : viewModel.actionError ?? Self.tryAgain },
                onCantMakeIt: { await viewModel.declineInvite() ? nil : viewModel.actionError ?? Self.tryAgain }
            )
        } else if let card = viewModel.card ?? sheetCard, card.paysToJoin, !askIsChange {
            PlanPaySpotSheet(card: card, viewModel: viewModel) // B2: paying for a spot (board 11)
        } else if let card = viewModel.card ?? sheetCard {
            PlanAskSheet(
                card: card,
                previous: askIsChange ? viewModel.askPrefill : nil,
                invited: !askIsChange && viewModel.openInvite.map { !$0.needsHostOk } == true
            ) { body in
                await viewModel.ask(body) ? nil : viewModel.actionError ?? Self.tryAgain
            }
        }
    }

    /// Board 18 also for the plan's one link with the host's yes (contract 6.9, A10 item 4): their ask carries adults
    /// and kids, and waits.
    private func answersHere(_ card: PlanCardDTO) -> Bool {
        card.answersWithNumbers
            && (viewModel.mode == .going || viewModel.openInvite.map { !$0.needsHostOk || $0.cameByOpenLink } == true)
    }
}

// MARK: - Waiting on the host

private extension View {
    /// A change signal (a plan push, or the socket's notice of one) reads the plan again at once. While the viewer
    /// waits on the host, a light re-read every 30 seconds also brings in the answer when neither reaches the phone.
    func keepsPlanCurrent(_ viewModel: PlanScreenViewModel) -> some View {
        refreshesOnStoreChange(affects: { PlansStoreReads.affects($0) }, perform: { await viewModel.load() })
            .task(id: viewModel.isWaitingForAnswer) { await viewModel.rereadWhileWaiting() }
    }
}

extension PlanScreenViewModel {
    /// How often an open page re-reads the plan while the viewer waits on the host.
    static let answerRecheck: Duration = .seconds(30)

    /// Asked, or on the waitlist: the host's answer (or a spot) is still to come.
    var isWaitingForAnswer: Bool {
        mode == .requested || mode == .waitlisted
    }

    /// While the page is open and waiting, the plan is read again every 30 seconds, so a yes, a no or a request
    /// withdrawn elsewhere shows without leaving the page. A push or the socket's notice reads at once
    /// (`refreshesOnStoreChange`); this covers a phone neither reaches. It stops once the answer is in, the page
    /// is left, or the app goes to the background (`suspend` clears the plan; coming back reads it again).
    func rereadWhileWaiting() async {
        while isWaitingForAnswer {
            do { try await Task.sleep(for: Self.answerRecheck) } catch { return }
            guard isWaitingForAnswer else { return }
            await load(quietly: true)
        }
    }
}
