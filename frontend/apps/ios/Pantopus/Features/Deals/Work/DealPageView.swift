//
//  DealPageView.swift
//  Pantopus
//
//  A deal's own page (`docs/product/deal-agent/design-revision-2.html`, page 29, and `03-seven-screens.html`, 15 and 16):
//  what Pantopus is doing, the private terms, the jobs that fit with why, and the buttons for this one goal. It stands
//  beside "Taken care of" on a big screen, over it on a phone, and opens from a link by itself. Nothing is sent from
//  here: a job opens, and the helper decides whether to bid.
//

import SwiftUI

struct DealPageView: View {
    /// A page this one opens over itself.
    private enum Over: Hashable {
        case gig(String)
        case bids(String)
        case profile(String)
        case talk(gigId: String, id: String)
        case item(ItemPlace)
        /// The one that repeats, or one that it started.
        case deal(String)
        /// "Reserve one match for me", and one hold on a card.
        case hold
    }

    @State private var model: DealPageModel
    @State private var over: Over?
    @State private var changing: FindWorkModel?
    @State private var instructing: LetPantopusModel?
    @State private var reviewing: DealReviewModel?
    /// "Change search" and "Change instructions" for an item.
    @State private var finding: FindItemModel?
    @State private var selling: SellModel?
    @State private var offering: ItemOfferModel?
    /// The sheet of something that repeats, or a poster's "Repeat for new tasks".
    @State private var repeating: RepeatSheet?
    /// The job of a weekend plan that stands beside its days, whether there is room for that, and its sums over the page.
    @State private var picked: String?
    @State private var isJobBeside = false
    @State private var breakdown: WeekendBreakdown?
    /// An offer or a question Pantopus would have sent, for the poster to send.
    @State private var beginning: GigTalkBeginning?
    @State private var begun: GigTalkBegun?
    /// What the list beside it knows of this deal: when that changes, the page is read again.
    private let known: String
    private let onBack: @MainActor () -> Void
    /// Paused, changed or stopped: the list beside it reads again.
    private let onChanged: @MainActor () -> Void
    @Environment(\.isOpenedBesideList) private var isBeside
    @Environment(\.scenePhase) private var scenePhase
    @Environment(RootTabModel.self) private var tabs: RootTabModel?

    /// `says`: what to say over it as it opens.
    init(
        id: String,
        known: String = "",
        says: String? = nil,
        onBack: @escaping @MainActor () -> Void,
        onChanged: @escaping @MainActor () -> Void = {}
    ) {
        let model = DealPageModel(id: id)
        model.toast = says.map { ToastMessage(text: $0, kind: .neutral) }
        _model = State(initialValue: model)
        self.known = known
        self.onBack = onBack
        self.onChanged = onChanged
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if !isBeside { DealTopBar(title: model.page.map(title) ?? "", onBack: onBack) }
            ScrollView {
                content
                    .wideColumnsMargins()
                    .padding(.top, isBeside ? Spacing.s5 : Spacing.s1)
                    .padding(.bottom, Spacing.s8)
            }
            .refreshable { await model.read() }
            .overlay(alignment: .bottom) { toast }
            if let page = model.page { buttons(page) }
        }
        .background(Theme.Color.appBg)
        .wideColumnsScreen()
        .task { await readAndAsk() }
        .task { await GigRoom.hearReservations { await model.read() } }
        // Started again, or paused, from the list.
        .onChange(of: known) { Task { await model.read() } }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await model.read() } } }
        // Changed on another device, or an answer that got lost: the page behind a sheet is read again when it closes.
        .onChange(of: changing == nil && instructing == nil && reviewing == nil && repeating == nil && isItemClosed) { _, closed in
            if closed { Task { await readAndAsk() } }
        }
        .modifier(DealPageSheets(
            changing: $changing,
            instructing: $instructing,
            reviewing: $reviewing,
            onDone: { changed() },
            onChange: { edit() }
        ))
        .modifier(ItemGoalSheets(
            finding: $finding,
            selling: $selling,
            offering: $offering,
            onDone: { changed() },
            onSaid: { model.toast = ToastMessage(text: $0, kind: $1) }
        ))
        .repeats($repeating) { id in
            changed()
            if id != model.id { over = .deal(id) }
        }
        .sheet(item: $breakdown) { about in
            if let schedule = model.page?.schedule {
                WeekendBreakdownSheet(
                    schedule: schedule,
                    about: about,
                    onOpen: { id in
                        breakdown = nil
                        over = .gig(id)
                    },
                    onClose: { breakdown = nil }
                )
            }
        }
        .modifier(BeginsGigTalk(
            beginning: $beginning,
            onBegan: { talkId, words in
                begun = GigTalkBegun(talkId: talkId, words: words)
                if let gigId = model.page?.gigId { over = .talk(gigId: gigId, id: talkId) }
            },
            onStale: { words in
                model.toast = ToastMessage(text: words, kind: .error)
                Task { await model.read() }
            }
        ))
        .alert(
            model.asking?.confirm?.title ?? "",
            isPresented: Binding(get: { model.asking != nil }, set: { if !$0 { model.asking = nil } }),
            presenting: model.asking
        ) { control in
            Button(control.confirm?.yes ?? control.label, role: control.style == "destructive" ? .destructive : nil) { run(control) }
            Button(control.confirm?.no ?? "Not now", role: .cancel) {}
        } message: { control in
            if let body = control.confirm?.body, !body.isEmpty { Text(body) }
        }
        // It is said once: opened again from its row, nothing was just sent.
        .onChange(of: over) { _, now in if now == nil { begun = nil } }
        .navigationDestination(item: $over) { page in
            opened(page)
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
                .pushedPage(page)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("deal.page")
    }

    @ViewBuilder
    private func opened(_ page: Over) -> some View {
        switch page {
        case let .gig(id):
            GigDetailView(
                viewModel: GigDetailViewModel(gigId: id),
                onBack: { over = nil },
                onOpenChat: { chat in
                    if case let .room(room) = chat.mode { open("pantopus://chat/\(room)") }
                },
                onOpenProfile: { open("pantopus://user/\($0)") }
            )
        case let .bids(id):
            CompareBidsScreen(gigId: id, onBack: { over = nil }, onOpenProfile: { open("pantopus://user/\($0)") })
        case let .profile(id):
            PublicProfileView(userId: id) { over = nil }
        case let .item(place):
            ItemPlaceView(place: place) { over = nil }
        case let .deal(id):
            DealPageView(id: id, onBack: { over = nil }, onChanged: onChanged)
        case .hold:
            HoldPermissionPage(dealId: model.id, onBack: { over = nil }, onAllowed: { said($0.title) }, onTakenBack: { said($0) })
        case let .talk(gigId, id):
            GigTalkScreen(
                gigId: gigId,
                talkId: id,
                toast: begun?.words(for: id),
                onBack: { over = nil },
                onOpenProfile: { open("pantopus://user/\($0)") },
                onOpenTask: { over = .gig(gigId) }
            )
        }
    }

    private func open(_ link: String) {
        if let tabs { tabs.openLink(link) } else { DeepLinkRouter.shared.handle(path: link) }
    }

    @ViewBuilder private var toast: some View {
        if let message = model.toast {
            ToastView(message: message)
                .padding(.bottom, Spacing.s3)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .dismissToast(after: message) { model.toast = nil }
                .accessibilityIdentifier("deal.toast")
        }
    }

    // MARK: What it says

    @ViewBuilder private var content: some View {
        switch model.stage {
        case .reading:
            DealSkeleton(rows: 5)
        case let .unread(words):
            DealUnread(words: words) { await model.read() }
                .padding(.top, Spacing.s16)
        case .gone:
            EmptyState(icon: .sparkles, headline: DealWords.gone, subcopy: "")
                .padding(.top, Spacing.s16)
                .frame(maxWidth: .infinity)
                .accessibilityIdentifier("deal.gone")
        case .ready:
            if let page = model.page { sections(page) }
        }
    }

    /// On a big screen what was found stands beside what the person set, one each side of the Duo's fold.
    private func sections(_ page: DealPageResponse) -> some View {
        WideColumns {
            doing(page).placeColumn(.leading, order: 0)
            terms(page).placeColumn(.trailing, order: 1)
        }
    }

    /// What it is doing, and what it found.
    private func doing(_ page: DealPageResponse) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealPageHead(page: page, title: isBeside ? title(page) : nil)
            if let permission = page.permission, permission.takeBack != nil { holdPermission(permission) }
            if let part = page.part {
                DealCard(title: part.line, opens: true, identifier: "deal.part") { over = .deal(part.dealId) }
            }
            if let repeats = page.repeats {
                RepeatNow(page: page, repeats: repeats) { over = running($0, in: page) }
            } else if page.state != "on" || !page.isKnown, let line = page.line {
                DealCard(title: line, tone: page.state == "paused" ? .warning : .plain, identifier: "deal.line")
            }
            // Also while it is paused or over: the poster may still pick.
            if !page.yeses.isEmpty { DealYeses(yeses: page.yeses) { over = .gig($0) } }
            if let schedule = page.schedule {
                WeekendScheduleView(schedule: schedule, picked: $picked, isBeside: $isJobBeside) { breakdown = $0 }
            }
            if !page.talks.isEmpty { talks(page) }
            if !page.wouldOffer.isEmpty, let gigId = page.gigId {
                DealWouldOffer(items: page.wouldOffer, gigId: gigId) { beginning = $0 }
            }
            if page.isHelpers, page.state == "on", page.repeats == nil { DealJobs(page: page) { over = .gig($0) } }
            if let item = page.item { found(page, item) }
            // What it did comes before what the person set (drawing 84B); a repeat and a plan are drawn the other way round.
            if page.repeats == nil, page.schedule == nil { DealHistory(page: page) }
        }
        .padding(.bottom, Spacing.s3)
    }

    // MARK: Its buttons

    @ViewBuilder
    private func buttons(_ page: DealPageResponse) -> some View {
        let main = mainKinds(page).compactMap(model.control)
        if let schedule = page.schedule {
            // Beside its days the job has them.
            if !isJobBeside {
                WeekendButtons(
                    schedule: schedule,
                    edit: model.control(.dealEdit).map { act($0, label: nil) },
                    onOpen: { over = .gig($0) },
                    onBreakdown: { breakdown = $0 }
                )
            }
        } else if let first = main.first {
            DealBottomBar(
                primary: act(first, label: page.none?.actions?.first),
                quiet: main.dropFirst().first.map { act($0, label: page.none?.actions?.dropFirst().first) }
            )
        }
    }

    private func act(_ control: AITakenCareRowDTO.Control, label: String?) -> DealAct {
        DealAct(
            title: label ?? control.label,
            isEnabled: control.known == .dealOpen || NetworkMonitor.shared.isOnline,
            isBusy: model.busy != nil && model.busy == control.known,
            isDestructive: control.style == "destructive",
            identifier: "deal.control.\(control.kind)"
        ) { tap(control) }
    }

    private func tap(_ control: AITakenCareRowDTO.Control) {
        switch control.known {
        case .dealOpen: if let gigId = model.page?.gigId { over = .bids(gigId) }
        case .dealEdit: edit()
        case .repeatEdit, .repeatResume, .repeatAgain: repeating = model.page.flatMap { RepeatSheet(changing: $0) }
        case .dealResume: reviewing = model.page.map { DealReviewModel(page: $0) }
        case .dealPause: run(control)
        case .dealEnd, .deleteRule: if control.confirm == nil { run(control) } else { model.asking = control }
        default: break
        }
    }

    private func run(_ control: AITakenCareRowDTO.Control) {
        Task {
            guard await model.run(control) else { return }
            onChanged()
            if control.known == .deleteRule { onBack() }
        }
    }

    private func changed() {
        onChanged()
    }
}

// MARK: - What the person set

private extension DealPageView {
    func edit() {
        guard let page = model.page else { return }
        if !page.isEditable {
            reviewing = DealReviewModel(page: page, onlyLooks: true)
        } else if page.weekend != nil {
            repeating = RepeatSheet(changing: page)
        } else if page.isHelpers {
            changing = FindWorkModel(changing: page)
        } else if page.isBuyers {
            finding = FindItemModel(changing: page)
        } else if page.isSellers {
            selling = page.item?.ref.map { ref in
                let sheet = SellModel(ref: ref, title: page.title)
                sheet.photoUrl = page.item?.best?.card?.photoUrl
                return sheet
            }
        } else if let gigId = page.gigId {
            instructing = LetPantopusModel(gigId: gigId, ruleId: page.id)
        }
    }

    @ViewBuilder
    func found(_ page: DealPageResponse, _ item: ItemGoalPage) -> some View {
        if page.isBuyers {
            discussed(item)
            BuyerGoalSections(
                page: page,
                item: item,
                asking: model.askingAbout,
                onOpen: { over = .item($0) },
                onReview: { offering = ItemOfferModel(reviewing: $0) },
                onReviewProposal: { offering = ItemOfferModel(reviewing: $0, among: item.matches) },
                onAsk: { match in Task { await model.ask(about: match) } }
            )
        } else {
            // The offer to decide on comes before what is only discussed (drawing 31A).
            SellerGoalSections(page: page, item: item) { over = .item($0) }
            discussed(item)
        }
    }

    @ViewBuilder
    private func discussed(_ item: ItemGoalPage) -> some View {
        if !item.talks.isEmpty {
            DealOverline(text: "Terms for discussion")
            ForEach(item.talks) { talk in
                ItemTalkRow(item: talk) { if let id = talk.listingId { over = .item(.talk(listingId: id, id: talk.id)) } }
            }
        }
    }

    /// The filled one and the quiet one at the bottom: with nothing that fits, changing the search comes first. While it runs there
    /// is no next step of its own: pausing and changing it stand quietly at the end.
    func mainKinds(_ page: DealPageResponse) -> [AITakenCareRowDTO.Control.Kind] {
        if !page.isKnown { return [.dealPause] }
        if page.schedule != nil { return [] }
        if page.repeats != nil { return [.repeatAgain, .repeatResume].filter { model.control($0) != nil }.prefix(1).map(\.self) }
        if page.none != nil { return [.dealEdit, .dealEnd] }
        if model.control(.dealResume) != nil { return [.dealResume, .dealEdit] }
        return page.isHelpers || page.item != nil || model.control(.dealPause) == nil ? [] : [.dealOpen]
    }

    /// What the bottom bar doesn't hold, in one quiet line at the end of the page: "Change search · Pause · Stop looking".
    func otherButtons(_ page: DealPageResponse) -> some View {
        let main = mainKinds(page)
        let rest = page.controls.filter { control in
            guard let kind = control.known, !main.contains(kind) else { return false }
            // The page it would open is this one, and so are its discussions.
            return kind != .dealTalk && !(kind == .dealOpen && (page.isHelpers || page.item != nil || page.repeats != nil))
        }
        return DealQuietRow(acts: rest.map { act($0, label: nil) }).padding(.top, Spacing.s2)
    }

    /// While it has days with jobs a plan is a schedule.
    func title(_ page: DealPageResponse) -> String {
        page.schedule == nil ? page.title : "Weekend schedule"
    }

    /// None of an item's sheets is open.
    var isItemClosed: Bool {
        finding == nil && selling == nil && offering == nil
    }

    func readAndAsk() async {
        await model.read()
        // "Handle everything" was chosen on the sheet: the permission is asked for here, on a page of its own.
        if HoldAsk.take(model.id), model.page?.permission != nil { over = .hold }
    }

    func holdPermission(_ permission: HoldPermission) -> some View {
        HoldPermissionCard(dealId: model.id, permission: permission, onOpen: { over = .hold }, onSaid: { said($0, $1) })
    }

    /// Allowed, or taken back, here or on the permission's own page.
    func said(_ words: String, _ kind: ToastKind = .success) {
        over = nil
        model.toast = ToastMessage(text: words, kind: kind)
        Task { await model.read() }
    }

    /// The discussions this one instruction speaks in.
    @ViewBuilder
    func talks(_ page: DealPageResponse) -> some View {
        DealOverline(text: "Terms for discussion")
        ForEach(page.talks) { item in
            GigTalkItemRow(item: item, namesTask: page.isHelpers) { over = .talk(gigId: item.gigId, id: item.id) }
        }
    }

    /// The person's own terms, what it promises, and what it did.
    func terms(_ page: DealPageResponse) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let schedule = page.schedule {
                WeekendJobBeside(schedule: schedule, picked: picked, onOpen: { over = .gig($0) }, onBreakdown: { breakdown = $0 })
            }
            if page.isBuyers, page.state != "over", let household = page.household {
                HomeShare(dealId: page.id, household: household) { words in
                    if let words { model.toast = ToastMessage(text: words, kind: .success) }
                    onChanged()
                    Task { await model.read() }
                }
            }
            if page.repeats == nil {
                DealOverline(text: overline(page))
                DealRowGroup(rows: rows(page), identifier: "deal.terms")
            } else {
                RepeatTermsRows(page: page)
            }
            if let words = clock(page) { DealNote(text: words).accessibilityIdentifier("deal.clock") }
            if page.isHelpers, page.state == "on", page.level == .assist, page.repeats == nil {
                DealNote(text: "I never widen the distance or lower your minimum by myself.")
            }
            if page.repeats == nil, let promise = page.promise {
                DealNote(text: page.isBuyers ? "\(promise) Nobody sees your limit." : promise)
            }
            if let permission = page.permission, permission.takeBack == nil { holdPermission(permission) }
            if !page.isKnown { DealNote(text: DealWords.newer).accessibilityIdentifier("deal.newer") }
            if page.repeats != nil || page.schedule != nil { DealHistory(page: page) }
            if canRepeat(page) {
                DealQuietButton(act: DealAct(title: "Repeat for new tasks", identifier: "deal.repeatTasks") { repeatTasks(page) })
            }
            otherButtons(page)
        }
    }

    /// Where something it started has its page.
    private func running(_ one: RepeatPage.Running, in page: DealPageResponse) -> Over {
        let gigId = page.role == "poster" ? one.link.components(separatedBy: "/gigs/").last?.components(separatedBy: "/").first : nil
        return gigId.map(Over.bids) ?? .deal(one.dealId)
    }

    /// The same instructions for each new task of this kind, from one that is about a task.
    func canRepeat(_ page: DealPageResponse) -> Bool {
        page.role == "poster" && page.repeats == nil && page.part == nil && page.state != "paused" && DealLearningFlags.shared.isOn
    }

    func repeatTasks(_ page: DealPageResponse) {
        guard case let .poster(terms)? = page.terms else { return }
        repeating = .tasks(RepeatTasksModel(gigId: page.gigId, from: terms))
    }

    func overline(_ page: DealPageResponse) -> String {
        switch page.role {
        case "helper": page.weekend == nil ? "Your search" : "Your plan"
        case "buyer": "What I\u{2019}m looking for"
        case "seller": "Your instructions"
        default: page.isKnown ? "Only you see this" : "What you set"
        }
    }

    /// A comparison's times are the task's; a search's hours are those at the helper's home.
    func clock(_ page: DealPageResponse) -> String? {
        switch page.terms {
        case let .poster(terms): DealTimes.note(zone: terms.zone)
        case let .helper(terms): DealTimes.note(zone: terms.zone, place: "your home")
        case let .buyer(terms): DealTimes.note(zone: terms.zone, place: "your home")
        case let .seller(terms): DealTimes.note(zone: terms.zone, place: "the item")
        default: nil
        }
    }

    /// The person's own terms, without how they are written down.
    func rows(_ page: DealPageResponse) -> [DealRowDTO] {
        page.summary.isEmpty || !page.isKnown ? page.rows : page.summary
    }
}
