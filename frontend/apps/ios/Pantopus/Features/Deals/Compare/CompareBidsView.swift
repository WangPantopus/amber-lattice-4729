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
        onBack: @escaping @MainActor () -> Void,
        onOpenProfile: @escaping @MainActor (String) -> Void,
        onOpenTask: @escaping @MainActor () -> Void
    ) {
        _model = State(initialValue: CompareBidsModel(gigId: gigId))
        self.opens = opens
        self.onBack = onBack
        self.onOpenProfile = onOpenProfile
        self.onOpenTask = onOpenTask
    }

    /// Once someone is hired there is nothing left to compare.
    private var bids: [GigCompareBid] {
        model.hired == nil ? model.page?.bids ?? [] : []
    }

    /// People who suggested terms and have no bid yet.
    private var talks: [GigTalkItem] {
        model.hired == nil ? model.page?.talks ?? [] : []
    }

    private var isEmpty: Bool {
        bids.isEmpty && talks.isEmpty
    }

    var body: some View {
        ListBesideDetail(
            opened: Binding(get: { opened.flatMap { isHere($0) ? $0 : nil } }, set: { opened = $0 }),
            hasRows: !isEmpty,
            isNew: isEmpty,
            list: { isBeside in list(isBeside: isBeside) },
            detail: { detail($0) { opened = nil } },
            placeholder: {
                BesideListNote(
                    icon: .copy,
                    title: model.title,
                    line: model.speaksOfOffers
                        ? "Choose someone to see everything they include." : "Choose a bid to see everything it includes.",
                    identifier: "compareBids.placeholder"
                )
            }
        )
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await model.read() }
        // Whichever read brings the bids: one that a newer read overtook brings none.
        .onChange(of: bids.map(\.id), initial: true) { openAsked() }
        .modifier(CompareBidsFollower(model: model))
        .navigationDestination(item: $pushed) { page in
            detail(page) { pushed = nil }
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
                // It covers the list, which stops listening.
                .modifier(CompareBidsFollower(model: model))
                .pushedPage(page)
        }
        .modifier(BeginsGigTalk(beginning: $beginning, onBegan: { talkId, words in
            model.toast = words
            open(.talk(talkId))
            Task { await model.read() }
        }, onStale: { words in
            model.toast = ToastMessage(text: words, kind: .error)
            Task { await model.read() }
        }))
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
                model: GigTalkModel(gigId: model.gigId, talkId: id),
                places: GigTalkPlaces(
                    onBack: onClose,
                    onOpenProfile: onOpenProfile,
                    onOpenTask: onOpenTask,
                    onOpenBids: { bidId in if let bidId { open(.bid(bidId)) } else { onClose() } },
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
            if !isBeside, let bid = model.paying ?? model.picked, model.hired == nil { button(bid) }
        }
    }

    /// On a phone: the one Pantopus would pick, or the booking that was begun.
    private func button(_ bid: GigCompareBid) -> some View {
        let mayTap = NetworkMonitor.shared.isOnline && model.busy == nil
        let letGo = DealAct(title: "Cancel payment setup", isEnabled: mayTap, identifier: "compareBids.letGo") {
            Task { await model.letGo(bid) }
        }
        return DealBottomBar(
            primary: DealAct(
                title: bid.review.label,
                isEnabled: bid.review.enabled && mayTap,
                isBusy: model.busy == bid.id,
                identifier: "compareBids.review"
            ) { Task { await model.book(bid) } },
            quiet: bid.isBeingPaid ? letGo : model.page?.profilesLabel.map(profiles),
            why: model.unfinished(bid)
        )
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
                CompareBidCard(
                    bid: bid,
                    isBeside: isBeside,
                    isOpen: isBeside && (opened == .bid(bid.id) || opened == bid.talk.map { .talk($0.id) }),
                    isPicked: page.recommendation?.bidId == bid.id,
                    tellsWhy: !bids.contains(where: \.isBeingPaid)
                ) { open(.bid(bid.id)) }
                    .id(Opened.bid(bid.id))
                    .arrowKeyHighlight(highlighted == .bid(bid.id))
                if !isBeside, let talk = bid.talk {
                    GigTalkCard(isLive: talk.isLive, line: talk.line, identifier: "compareBids.talk.\(bid.id)") { open(.talk(talk.id)) }
                }
            }
            if let why = page.recommendation {
                DealCard(title: why.title, line: why.line, tone: .info, identifier: "compareBids.why")
            } else if let words = page.noPick {
                DealCard(title: words, tone: .info, identifier: "compareBids.noPick")
            }
            if let line = page.reviewLine { DealNote(text: line).accessibilityIdentifier("compareBids.reviewBy") }
            if let words = model.clock { DealNote(text: words).accessibilityIdentifier("compareBids.clock") }
            if !isBeside, model.picked == nil, let label = page.profilesLabel {
                // Where no button for a booking stands at the bottom, it ends the list.
                DealQuietButton(act: profiles(label))
            }
        }
        discussed(isBeside: isBeside)
        if model.hired == nil { handle(page) }
    }

    @ViewBuilder
    private func discussed(isBeside: Bool) -> some View {
        if !talks.isEmpty {
            DealOverline(text: "For discussion")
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

/// Keeps the page of whichever screen is on top: it is read again when a bid comes or changes, when one closes and when the
/// app comes back. The list under an iPhone's open bid stops doing so while it is covered.
struct CompareBidsFollower: ViewModifier {
    let model: CompareBidsModel
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content
            .task { await model.follow() }
            .task(id: model.page?.reviewBy) { await model.readWhenDue() }
            .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await model.read() } } }
    }
}

/// "Let Pantopus handle it" for a task that is posted, by the instructions it has: on Compare bids and on the task's page.
struct LetPantopusCard: View {
    let page: GigCompareResponse
    let isOffers: Bool
    let identifier: String
    let onOpen: () -> Void

    var body: some View {
        switch page.liveDeal?.state {
        case "on":
            DealCard(
                title: "Your instructions",
                line: page.liveDeal?.level == DealLevel.negotiate.rawValue ? "Negotiate for me." : "Assist me. \(DealWords.assist(isOffers: isOffers))",
                opens: true,
                identifier: identifier,
                action: onOpen
            )
        case "paused":
            DealCard(
                title: "Review and start again",
                line: "Your instructions are paused.",
                tone: .info,
                opens: true,
                identifier: identifier,
                action: onOpen
            )
        default:
            DealCard(
                title: "Let Pantopus handle it",
                line: "Set a limit and choose when to ask you.",
                tone: .info,
                opens: true,
                identifier: identifier,
                action: onOpen
            )
        }
    }
}

/// One bid in the list: who, how much, when, and what is and isn't part of it.
private struct CompareBidCard: View {
    let bid: GigCompareBid
    let isBeside: Bool
    let isOpen: Bool
    let isPicked: Bool
    /// While one is being paid for, all the others wait for the same reason: only their own pages say it.
    let tellsWhy: Bool
    let onOpen: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Button(action: onOpen) {
            Group {
                if isBeside { narrow } else { wide }
            }
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
        .accessibilityAddTraits(isOpen ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("compareBids.bid.\(bid.id)")
    }

    /// Why it can't be taken now: expired, a change was asked for, or the task changed since.
    private var why: String? {
        if bid.isBeingPaid { return "The payment isn\u{2019}t finished." }
        return tellsWhy && !bid.review.enabled ? bid.review.why : nil
    }

    /// 02B: the person, then a box with the price and what it covers.
    private var wide: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(alignment: .center, spacing: Spacing.s3) {
                if !typeSize.isAccessibilitySize { BidderFace(person: bid.person, size: 46) }
                VStack(alignment: .leading, spacing: 1) {
                    Text(bid.person.name)
                        .scaledFont(17, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    if let rating = bid.person.ratingLine {
                        Text(rating).scaledFont(14).foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    badges
                }
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .multilineTextAlignment(.leading)
            DealCard(
                title: bid.totalLine,
                line: [bid.scopeLine, bid.counterLine, why].compactMap(\.self).joined(separator: "\n").dotsStay,
                isChosen: isPicked,
                isComplete: bid.isComplete,
                opens: true
            )
        }
        .padding(.top, Spacing.s1)
    }

    /// Page 30: everything in one box.
    private var narrow: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                Text(bid.person.name)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text(bid.totalShort ?? bid.totalLine)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInkStrong)
            }
            if let rating = bid.person.ratingShort ?? bid.person.ratingLine {
                // The bid's own page says that the home is verified.
                Text(([rating] + (bid.person.badges ?? []).filter { $0 == "Hired before" }).joined(separator: " · "))
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            if let scope = bid.scopeShort {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(scope).scaledFont(14).foregroundStyle(Theme.Color.appTextStrong)
                    if bid.isComplete {
                        Icon(.check, size: 13, strokeWidth: 2.8, color: Theme.Color.success)
                            .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 1 }
                    }
                }
            }
            if let line = bid.counterLine {
                Text(line).scaledFont(14).foregroundStyle(Theme.Color.appTextSecondary)
            }
            if let talk = bid.talk {
                Text(talk.isLive ? talk.line : "Discussion ended")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInkStrong)
            }
            // That the task changed is in the short line already.
            if let why, bid.status != "pending" {
                Text(why).scaledFont(14).foregroundStyle(Theme.Color.warning)
            }
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
        .dealBox(isChosen: isOpen)
    }

    @ViewBuilder private var badges: some View {
        if let badges = bid.person.badges, !badges.isEmpty {
            Text(badges.joined(separator: " · "))
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.success)
        }
    }

    /// One sentence for each part. A star is said as a rating.
    private var spoken: String {
        [
            bid.person.name, bid.person.ratingLine?.replacingOccurrences(of: "\u{2605} ", with: "Rated "),
            bid.person.badges?.joined(separator: ", "), bid.totalLine, isBeside ? bid.scopeShort : bid.scopeLine, bid.counterLine,
            why, isPicked ? "Pantopus would pick this one" : nil, isBeside ? bid.talk?.line : nil
        ]
        .compactMap { $0?.trimmingCharacters(in: CharacterSet(charactersIn: ". ")) }
        .filter { !$0.isEmpty }
        .joined(separator: ". ")
    }
}
