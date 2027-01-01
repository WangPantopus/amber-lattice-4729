//
//  CompareBidsView.swift
//  Pantopus
//
//  "Compare bids" (`docs/product/deal-agent/design-revision-2.html`, 02B and page 30): the bids in the server's order, why
//  Pantopus would pick one, and the way into the booking step the app has. On a big screen the open bid stands beside the
//  list, on the other side of the open Duo's fold; on a phone it is pushed. Nothing is chosen when the page opens beside
//  its list, and a yes is always to the bid that is on the screen.
//

import SwiftUI

/// Where a link or a button to Compare bids leads: this page, or the task's own while `gig_scope` is off for the person.
struct CompareBidsScreen: View {
    let gigId: String
    /// A link to one bid opens it.
    var opensBid: String?
    let onBack: @MainActor () -> Void
    let onOpenProfile: @MainActor (String) -> Void
    /// The task's own page, where it isn't the one under this.
    var onOpenTask: (@MainActor () -> Void)?
    @Environment(RootTabModel.self) private var tabs: RootTabModel?
    /// The switch has been asked about in this session.
    @State private var isKnown = GigScopeFlags.shared.isOn

    var body: some View {
        Group {
            if GigScopeFlags.shared.isOn {
                CompareBidsView(
                    gigId: gigId,
                    opens: opensBid.map(CompareBidsView.Opened.bid),
                    onBack: onBack,
                    onOpenProfile: onOpenProfile,
                    onOpenTask: onOpenTask ?? openTask
                )
            } else if isKnown {
                GigDetailView(
                    viewModel: GigDetailViewModel(gigId: gigId),
                    onBack: onBack,
                    onOpenChat: { chat in
                        guard case let .room(room) = chat.mode else { return }
                        if let tabs { tabs.openLink("pantopus://chat/\(room)") } else {
                            DeepLinkRouter.shared.handle(path: "pantopus://chat/\(room)")
                        }
                    },
                    onOpenProfile: onOpenProfile
                )
            } else {
                VStack(spacing: 0) {
                    DealTopBar(title: "Compare bids", onBack: onBack)
                    DealSkeleton().padding(.horizontal, Spacing.s4)
                    Spacer(minLength: 0)
                }
                .background(Theme.Color.appBg)
            }
        }
        .task {
            _ = await GigScopeFlags.shared.isSureOn()
            isKnown = true
        }
    }

    private func openTask() {
        let link = "pantopus://gigs/\(gigId)"
        if let tabs { tabs.openLink(link) } else { DeepLinkRouter.shared.handle(path: link) }
    }
}

struct CompareBidsView: View {
    /// What stands beside the list, or over it on an iPhone.
    enum Opened: Hashable {
        case bid(String)
        /// A discussion.
        case talk(String)
    }

    @State private var model: CompareBidsModel
    /// Beside the list, or in its place on a narrow big screen.
    @State private var opened: Opened?
    @State private var pushed: Opened?
    @State private var asking: GigCompareBid?
    /// An offer or a question that begins a discussion.
    @State private var beginning: GigTalkBeginning?
    /// The discussion that was just begun, and what it says of that.
    @State private var begun: GigTalkBegun?
    @State private var instructing: LetPantopusModel?
    @State private var highlighted: Opened?
    private let opens: Opened?
    private let onBack: @MainActor () -> Void
    private let onOpenProfile: @MainActor (String) -> Void
    private let onOpenTask: @MainActor () -> Void
    @State private var hasOpenedAsked = false

    init(
        gigId: String,
        opens: Opened? = nil,
        begun: GigTalkBegun? = nil,
        onBack: @escaping @MainActor () -> Void,
        onOpenProfile: @escaping @MainActor (String) -> Void,
        onOpenTask: @escaping @MainActor () -> Void
    ) {
        _model = State(initialValue: CompareBidsModel(gigId: gigId))
        _begun = State(initialValue: begun)
        self.opens = opens
        self.onBack = onBack
        self.onOpenProfile = onOpenProfile
        self.onOpenTask = onOpenTask
    }

    /// Once someone is hired there is nothing left to compare.
    private var bids: [GigCompareBid] {
        guard model.hired == nil else { return [] }
        guard let best = model.best else { return model.page?.bids ?? [] }
        return [best] + model.others
    }

    /// People who suggested terms and have no bid yet.
    private var talks: [GigTalkItem] {
        model.hired == nil ? model.page?.talks ?? [] : []
    }

    private var isEmpty: Bool {
        bids.isEmpty && talks.isEmpty
    }

    private var reservation: GigReservation? {
        model.hired == nil && model.page?.booked == nil ? model.page?.reservation : nil
    }

    var body: some View {
        ListBesideDetail(
            opened: Binding(get: { opened.flatMap { isHere($0) ? $0 : nil } }, set: { opened = $0 }),
            hasRows: !isEmpty,
            isNew: isEmpty,
            list: { isBeside in list(isBeside: isBeside) },
            detail: { detail($0) { opened = nil } },
            placeholder: {
                if let reservation {
                    ReservedBeside(model: model, reservation: reservation)
                } else {
                    BesideListNote(
                        icon: .copy,
                        title: model.title,
                        line: model.speaksOfOffers
                            ? "Choose someone to see everything they include." : "Choose a bid to see everything it includes.",
                        identifier: "compareBids.placeholder"
                    )
                }
            }
        )
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await model.read() }
        // Whichever read brings the bids: one that a newer read overtook brings none.
        .onChange(of: bids.map(\.id), initial: true) { openAsked() }
        .modifier(CompareBidsFollower(model: model))
        .modifier(AsksToRelease(model: model, asked: Binding(get: { model.asksToRelease }, set: { model.asksToRelease = $0 })))
        .asksToHold(Binding(get: { model.asksToHold }, set: { model.asksToHold = $0 }), title: \.holdTitle) { bid in
            Task { await model.book(bid) }
        }
        // It is said once: opened again from its row, nothing was just sent.
        .onChange(of: opened) { before, _ in if before != nil { begun = nil } }
        .onChange(of: pushed) { _, now in if now == nil { begun = nil } }
        .navigationDestination(item: $pushed) { page in
            detail(page) { pushed = nil }
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
                // It covers the list, which stops listening.
                .modifier(CompareBidsFollower(model: model))
                .pushedPage(page)
        }
        .modifier(BeginsGigTalk(
            beginning: $beginning,
            onBegan: { talkId, words in
                begun = GigTalkBegun(talkId: talkId, words: words)
                open(.talk(talkId))
                Task { await model.read() }
            },
            onStale: { words in
                model.toast = ToastMessage(text: words, kind: .error)
                Task { await model.read() }
            }
        ))
        .sheet(item: $asking) { bid in
            AskForChangeSheet(gigId: model.gigId, bid: bid) { words in
                asking = nil
                if let words { model.toast = ToastMessage(text: words, kind: .success) }
                Task { await model.read() }
            }
        }
        .sheet(item: $instructing) { sheet in
            LetPantopusSheet(
                model: sheet,
                onUse: { _ in
                    instructing = nil
                    Task { await model.read() }
                },
                onManual: { instructing = nil },
                onClose: { instructing = nil }
            )
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("compareBids")
    }

    /// Its own page stands beside the list, or its discussion.
    private func isOpen(_ bid: GigCompareBid) -> Bool {
        guard let opened else { return false }
        return opened == .bid(bid.id) || bid.talk.map { opened == .talk($0.id) } == true
    }

    /// A bid that was withdrawn meanwhile isn't; what became of a discussion its own page says.
    private func isHere(_ page: Opened) -> Bool {
        if case let .bid(id) = page { return model.bid(id) != nil }
        return true
    }

    @ViewBuilder
    private func detail(_ page: Opened, onClose: @escaping @MainActor () -> Void) -> some View {
        switch page {
        case let .bid(id):
            CompareBidPage(
                model: model,
                bidId: id,
                onOpenProfile: onOpenProfile,
                onBack: onClose,
                onAsk: { asking = $0 },
                onBegin: { beginning = $0 },
                onOpenTalk: { open(.talk($0)) }
            )
        case let .talk(id):
            GigTalkPageView(
                model: GigTalkModel(about: .gig(model.gigId), talkId: id, toast: begun?.words(for: id)),
                places: GigTalkPlaces(
                    onBack: onClose,
                    onOpenProfile: onOpenProfile,
                    onOpenTask: onOpenTask,
                    onOpenBids: { bidId in if let bidId { openBid(bidId) } else { onClose() } },
                    onChanged: { Task { await model.read() } }
                )
            )
        }
    }

    // MARK: The list

    private func list(isBeside: Bool) -> some View {
        VStack(spacing: Spacing.s0) {
            DealTopBar(title: model.title, onBack: onBack) {
                if isBeside, let count = model.page?.countLine {
                    Text(count)
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .accessibilityIdentifier("compareBids.count")
                }
            }
            ScrollViewReader { proxy in
                ScrollView {
                    content(isBeside: isBeside)
                        .padding(.horizontal, Spacing.s4)
                        .padding(.top, Spacing.s1)
                        .padding(.bottom, Spacing.s8)
                }
                .refreshable { await model.read() }
                .arrowKeysMove(
                    selection: $highlighted, through: bids.map { .bid($0.id) } + talks.map { .talk($0.id) }, scrollingWith: proxy
                ) { open($0) }
            }
            .overlay(alignment: .bottom) { CompareBidsToast(model: model) }
            if !isBeside, let bid = model.paying, model.hired == nil { button(bid) }
        }
    }

    @ViewBuilder
    private func content(isBeside: Bool) -> some View {
        switch model.stage {
        case .reading:
            DealSkeleton()
        case let .unread(words):
            DealUnread(words: words) { await model.read() }
                .padding(.top, Spacing.s16)
        case .ready:
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if let name = model.hired {
                    DealCard(
                        title: "You hired \(name.split(separator: " ").first.map(String.init) ?? name).",
                        line: "The rest is on the task\u{2019}s page.",
                        tone: .good,
                        opens: true,
                        identifier: "compareBids.hired",
                        action: onOpenTask
                    )
                }
                if let page = model.page { rows(page, isBeside: isBeside) }
            }
        }
    }

    @ViewBuilder
    private func rows(_ page: GigCompareResponse, isBeside: Bool) -> some View {
        if model.hired == nil { stands(page, isBeside: isBeside) }
        if bids.isEmpty {
            if model.hired == nil, talks.isEmpty, let empty = page.empty {
                EmptyState(icon: .copy, headline: empty.title, subcopy: empty.line ?? "")
                    .padding(.top, Spacing.s10)
                    .frame(maxWidth: .infinity)
                    .accessibilityIdentifier("compareBids.empty")
            }
        } else {
            if isBeside, let subject = page.subjectLine { DealOverline(text: subject) } else { DealHeading(text: page.title) }
            ForEach(bids) { bid in
                row(bid, in: page, isBeside: isBeside)
            }
            if page.recommendation == nil, let words = page.noPick {
                DealCard(title: words, tone: .info, identifier: "compareBids.noPick")
            }
            if let line = page.reviewLine { DealNote(text: line).accessibilityIdentifier("compareBids.reviewBy") }
            if let words = model.clock { DealNote(text: words).accessibilityIdentifier("compareBids.clock") }
            if !isBeside, let label = page.profilesLabel { DealQuietButton(act: profiles(label)) }
        }
        discussed(isBeside: isBeside)
        if model.hired == nil { handle(page) }
    }

    @ViewBuilder
    private func discussed(isBeside: Bool) -> some View {
        if !talks.isEmpty {
            DealOverline(text: "Terms for discussion")
            ForEach(talks) { item in
                GigTalkItemRow(item: item, isBeside: isBeside, isOpen: isBeside && opened == .talk(item.id)) { open(.talk(item.id)) }
                    .id(Opened.talk(item.id))
                    .arrowKeyHighlight(highlighted == .talk(item.id))
            }
        }
    }

    private func open(_ page: Opened) {
        highlighted = nil
        if WideLayout.mayBeBigScreen { opened = page } else { pushed = page }
    }

    /// From its discussion: a bid that was just sent may not be in the list yet.
    private func openBid(_ id: String) {
        guard model.bid(id) == nil else { return open(.bid(id)) }
        Task {
            await model.read()
            open(.bid(id))
        }
    }

    /// The bid a link named, once, when it is still here; a discussion says itself what became of it.
    private func openAsked() {
        guard !hasOpenedAsked, let opens, isHere(opens) else { return }
        hasOpenedAsked = true
        open(opens)
    }

    /// "See both profiles": straight there for one, else a menu on the button itself, in the list's order.
    private func profiles(_ label: String) -> DealAct {
        let choices = bids.compactMap { bid in
            bid.userId.map { id in DealAct.Choice(id: id, title: bid.person.name) { onOpenProfile(id) } }
        }
        return DealAct(title: label, identifier: "compareBids.profiles", choices: choices.count > 1 ? choices : []) {
            choices.first?.run()
        }
    }

    /// What Pantopus does for this task: the instructions it has, or the way to give some.
    private func handle(_ page: GigCompareResponse) -> some View {
        Group {
            if model.isTaskOver == true {
                DealCard(
                    title: "This task isn\u{2019}t open any more.",
                    line: "The rest is on the task\u{2019}s page.",
                    opens: true,
                    identifier: "compareBids.over",
                    action: onOpenTask
                )
            } else if model.isTaskOver == false, DealAgentFlags.shared.isOn {
                LetPantopusCard(page: page, isOffers: model.speaksOfOffers, identifier: "compareBids.letPantopus") {
                    instructing = LetPantopusModel(gigId: model.gigId, ruleId: page.liveDeal?.id)
                }
            }
        }
        .padding(.top, Spacing.s2)
    }
}

private extension CompareBidsView {
    /// One of them: large where Pantopus would pick it, and what is discussed about it.
    @ViewBuilder
    func row(_ bid: GigCompareBid, in page: GigCompareResponse, isBeside: Bool) -> some View {
        let isPicked = page.recommendation?.bidId == bid.id
        if let words = model.overOthers, bid.id == model.others.first?.id { DealOverline(text: words) }
        Group {
            if isPicked, !isBeside, model.paying == nil {
                CompareBidPicked(bid: bid, why: page.recommendation?.line, review: review(bid)) { open(.bid(bid.id)) }
            } else {
                CompareBidCard(
                    bid: bid,
                    isBeside: isBeside,
                    isOpen: isBeside && isOpen(bid),
                    isPicked: isPicked,
                    isUnderBest: model.best != nil,
                    tellsWhy: !bids.contains(where: \.isBeingPaid),
                    isWaiting: page.reservation.map { $0.bidId != bid.id } ?? false
                ) { open(.bid(bid.id)) }
            }
        }
        .id(Opened.bid(bid.id))
        .arrowKeyHighlight(highlighted == .bid(bid.id))
        if isBeside, isPicked, let line = page.recommendation?.line { DealWhy(line: line, identifier: "compareBids.why") }
        if !isBeside, let talk = bid.talk {
            GigTalkCard(
                isLive: talk.isLive, line: talk.line, badge: talk.badge, identifier: "compareBids.talk.\(bid.id)"
            ) { open(.talk(talk.id)) }
        }
    }

    /// Whoever is booked or reserved, over the bids.
    @ViewBuilder
    func stands(_ page: GigCompareResponse, isBeside: Bool) -> some View {
        if let booked = page.booked {
            DealCard(
                title: booked.title,
                line: [booked.line, booked.button].compactMap(\.self).joined(separator: "\n"),
                tone: .good,
                badge: booked.badge,
                opens: true,
                identifier: "compareBids.booked",
                action: onOpenTask
            )
            if let bidId = booked.bidId {
                let about = model.bid(bidId)?.inTwo ?? booked.title
                ReservationReceiptRow(gigId: model.gigId, bidId: bidId, about: about, asksFirst: true)
            }
        } else if let reservation = page.reservation, isBeside {
            // Two lines here, the whole of it beside them (drawing 64).
            DealCard(
                title: reservation.title,
                line: reservation.lead,
                badge: reservation.badge,
                isChosen: opened == nil,
                isComplete: false,
                opens: true,
                identifier: "compareBids.reserved"
            ) { opened = nil }
        } else if let reservation = page.reservation {
            ReservedHelperCard(model: model, reservation: reservation, bid: model.bid(reservation.bidId), hasBar: !isBeside)
        } else if page.endedReservation != nil || model.released != nil {
            ended(page.endedReservation, released: model.released)
        }
    }

    /// Whoever missed the notice reads it here for a day, in the server's words. One the poster ended themself while the page was
    /// open has none.
    private func ended(_ words: GigEndedReservation?, released: GigReservation?) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            let stands = released.flatMap { model.bid($0.bidId) }?.review.enabled == true
            DealCard(
                title: words?.title ?? "This reservation is over.",
                line: words?.line ?? (stands ? "Nothing was charged. Their bid is still open." : "Nothing was charged."),
                identifier: "compareBids.released"
            )
            if let released {
                ReservationReceiptRow(gigId: model.gigId, bidId: released.bidId, about: model.bid(released.bidId)?.inTwo)
            }
        }
    }

    var mayTap: Bool {
        NetworkMonitor.shared.isOnline && model.busy == nil
    }

    /// On a phone: the booking that was begun.
    func button(_ bid: GigCompareBid) -> some View {
        DealBottomBar(
            primary: review(bid),
            quiet: DealAct(title: "Cancel payment setup", isEnabled: mayTap, identifier: "compareBids.letGo") {
                Task { await model.letGo(bid) }
            },
            why: model.unfinished(bid)
        )
    }

    func review(_ bid: GigCompareBid) -> DealAct {
        DealAct(
            title: bid.review.label,
            isEnabled: bid.review.enabled && mayTap && !model.isSettling,
            isBusy: model.busy == bid.id,
            identifier: "compareBids.review"
        ) { model.asksToHold = bid }
    }
}
