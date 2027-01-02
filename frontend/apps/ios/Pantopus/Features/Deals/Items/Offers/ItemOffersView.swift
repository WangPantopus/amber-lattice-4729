//
//  ItemOffersView.swift
//  Pantopus
//
//  The seller's offers in one list (`docs/product/deal-agent/12-eight-screens.html`, 31 and 36). The one Pantopus would accept has a
//  frame and its reason right under it; nothing is chosen for anyone, and no list has a yes in it. On a big screen the open offer
//  stands beside the list; on a phone it is pushed.
//

// swiftlint:disable file_length
// The list, what stands beside it and the pieces only they use.

import SwiftUI

/// Where the offers lead, given by whichever tab shows them.
struct ItemOffersPlaces {
    let onBack: @MainActor () -> Void
    let onOpenProfile: @MainActor (ItemInboxOffer) -> Void
    /// Somebody in a discussion, by their account.
    let onOpenPerson: @MainActor (String) -> Void
    let onMessage: @MainActor (ItemInboxOffer) -> Void
    let onReview: @MainActor (ItemInboxOffer) -> Void
    /// The page on which it changes hands.
    var onHandover: @MainActor (String) -> Void = { _ in }
}

struct ItemOffersView: View {
    /// What stands beside the list, or over it on an iPhone.
    enum Opened: Hashable {
        case offer(String)
        /// A discussion.
        case talk(String)
        /// How it changes hands with this offer's buyer.
        case handover(String)
        /// A trade offered for it.
        case trade(String)
    }

    @State private var model: ItemOffersModel
    /// An agreed trade comes before offers that can only be declined.
    @State private var trades: ListingTradesModel
    /// Beside the list, or in its place on a narrow big screen.
    @State private var opened: Opened?
    @State private var pushed: Opened?
    @State private var countering: ItemInboxOffer?
    /// An offer that begins a discussion, to whom, and what was just begun.
    @State private var beginning: ItemTalkOfferModel?
    @State private var beginsWith: String?
    @State private var begun: GigTalkBegun?
    @State private var highlighted: Opened?
    @State private var hasOpenedAsked = false
    @State private var selling: SellModel?
    @State private var openedDeal: String?
    /// A link to one offer opens it.
    private let opens: String?
    private let places: ItemOffersPlaces
    @Environment(\.scenePhase) private var phase

    init(listingId: String, opens: String? = nil, places: ItemOffersPlaces) {
        _model = State(initialValue: ItemOffersModel(listingId: listingId))
        _trades = State(initialValue: ListingTradesModel(listingId: listingId))
        self.opens = opens
        self.places = places
    }

    private var offers: [ItemInboxOffer] {
        model.page?.offers ?? []
    }

    private var talks: [ItemTalkItem] {
        model.page?.talks ?? []
    }

    private var isEmpty: Bool {
        offers.isEmpty && talks.isEmpty && ended == nil && trades.rows.isEmpty
    }

    /// With trades beside them, all of them are counted.
    private var heading: String {
        let others = trades.rows.count
        guard others > 0, model.taken == nil else { return model.heading }
        let count = offers.count + others
        return "\(count) offer\(count == 1 ? "" : "s")"
    }

    /// What became of a handover whose offer has left the list.
    private var ended: ListingOfferDTO? {
        model.handover.flatMap { model.offer($0.id) == nil ? $0 : nil }
    }

    private var fromAnOffer: ItemOffersPlaces {
        var places = places
        places.onHandover = { open(.handover($0)) }
        return places
    }

    var body: some View {
        ListBesideDetail(
            opened: $opened,
            hasRows: !isEmpty,
            isNew: isEmpty,
            list: { list(isBeside: $0) },
            detail: { detail($0) { opened = nil } },
            placeholder: {
                BesideListNote(
                    icon: .handCoins,
                    title: "Offers",
                    line: "Choose an offer to see everything it says.",
                    identifier: "itemOffers.placeholder"
                )
            }
        )
        .background(Theme.Color.appBg)
        .toolbar(.hidden, for: .navigationBar)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await model.read() }
        .task { await model.follow() }
        .task { await readTrades() }
        .onChange(of: phase) { _, now in if now == .active { Task { await readAll() } } }
        .onChange(of: offers.map(\.id), initial: true) { openAsked() }
        // It is said once: opened again from its row, nothing was just sent.
        .onChange(of: opened) { before, _ in if before != nil { begun = nil } }
        .onChange(of: pushed) { _, now in if now == nil { begun = nil } }
        .onChange(of: isHandingOver) { was, _ in if was { Task { await model.read() } } }
        .navigationDestination(item: $pushed) { page in
            detail(page) { pushed = nil }
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
                .modifier(AsksAboutItemOffer(model: model))
                .modifier(CountersItemOffer(model: model, offer: $countering))
                .modifier(BeginsItemTalk(beginning: $beginning, name: beginsWith, onBegan: began, onStale: stale))
                .pushedPage(page)
        }
        .modifier(SellsItem(selling: $selling, deal: $openedDeal) { words in
            if let words { model.toast = ToastMessage(text: words, kind: .success) }
            Task { await model.read() }
        })
        // Under a pushed offer the list asks nothing: its own page does.
        .modifier(AsksAboutItemOffer(model: model, rests: pushed != nil))
        .modifier(CountersItemOffer(model: model, offer: $countering, rests: pushed != nil))
        .modifier(BeginsItemTalk(
            beginning: Binding(get: { pushed == nil ? beginning : nil }, set: { beginning = $0 }),
            name: beginsWith,
            onBegan: began,
            onStale: stale
        ))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("itemOffers")
    }

    @ViewBuilder
    private func detail(_ page: Opened, onClose: @escaping @MainActor () -> Void) -> some View {
        switch page {
        case let .offer(id):
            ItemOfferPage(
                model: model,
                offerId: id,
                places: fromAnOffer,
                onBack: onClose,
                onCounter: { countering = $0 },
                onSuggest: { suggest($0) },
                onOpenTalk: { open(.talk($0)) }
            )
        case let .trade(id):
            TradeWholeView(model: trades, tradeId: id, onBack: onClose)
        case let .handover(id):
            HandoverView(
                model: HandoverModel(listingId: model.listingId, offerId: id, title: model.page?.title),
                places: HandoverPlaces(
                    onBack: onClose,
                    onMessage: { person in
                        if let offer = model.offer(id) { places.onMessage(offer) } else { places.onOpenPerson(person.id) }
                    },
                    onLookAgain: { onClose() },
                    onChanged: { Task { await model.read() } }
                )
            )
        case let .talk(id):
            GigTalkPageView(
                model: GigTalkModel(about: .listing(model.listingId), talkId: id, toast: begun?.words(for: id)),
                places: GigTalkPlaces(
                    onBack: onClose,
                    onOpenProfile: { places.onOpenPerson($0) },
                    onOpenTask: places.onBack,
                    onOpenBids: { _ in onClose() },
                    onChanged: { Task { await model.read() } }
                )
            )
        }
    }

    private var isHandingOver: Bool {
        if case .handover = pushed ?? opened { return true }
        return false
    }

    private func readTrades() async {
        trades.onSaid = { words, isError in
            model.toast = ToastMessage(text: words, kind: isError ? .error : .success)
        }
        trades.onChanged = { await model.read() }
        await trades.read()
    }

    private func readAll() async {
        await model.read()
        await trades.read()
    }

    private func open(_ page: Opened) {
        highlighted = nil
        if WideLayout.mayBeBigScreen { opened = page } else { pushed = page }
    }

    /// The offer a link named, once; one that is over says so on its own page.
    private func openAsked() {
        guard !hasOpenedAsked, let opens, model.page != nil else { return }
        hasOpenedAsked = true
        open(.offer(opens))
    }

    // MARK: Suggesting a change

    private func suggest(_ offer: ItemInboxOffer) {
        guard let form = offer.propose?.form else { return }
        beginsWith = offer.firstName
        beginning = ItemTalkOfferModel(
            listingId: model.listingId,
            about: .offer(offer.id),
            form: form,
            heading: "Suggest a change to \(offer.firstName)",
            table: DealRowDTO(label: "\(offer.firstName)\u{2019}s offer", value: offer.view.title),
            isBuyer: false
        )
    }

    private func began(_ talkId: String, _ words: ToastMessage) {
        begun = GigTalkBegun(talkId: talkId, words: words)
        open(.talk(talkId))
        Task { await model.read() }
    }

    private func stale(_ words: String) {
        model.toast = ToastMessage(text: words, kind: .error)
        Task { await model.read() }
    }

    // MARK: The list

    private func list(isBeside: Bool) -> some View {
        VStack(spacing: Spacing.s0) {
            DealTopBar(title: "Offers", onBack: places.onBack) {
                if isBeside, model.page != nil, heading != "Offers" {
                    Text(heading)
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .accessibilityIdentifier("itemOffers.count")
                }
            }
            ScrollViewReader { proxy in
                ScrollView {
                    content(isBeside: isBeside)
                        .padding(.horizontal, Spacing.s4)
                        .padding(.top, Spacing.s1)
                        .padding(.bottom, Spacing.s8)
                }
                .refreshable { await readAll() }
                .arrowKeysMove(
                    selection: $highlighted, through: offers.map { .offer($0.id) } + talks.map { .talk($0.id) }, scrollingWith: proxy
                ) { open($0) }
            }
            .overlay(alignment: .bottom) { ItemOffersToast(model: model) }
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
            if let page = model.page {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    if !isBeside { DealHeading(text: heading) }
                    DealNote(text: [page.title, page.askingLine].compactMap(\.self).joined(separator: " \u{00B7} "))
                    if let trade = trades.accepted { TradeKeptFor(trade: trade) }
                    if let ended, let now = ended.reservation?.now {
                        HandoverCard(now: now, kept: ended.reservation, badge: ended.badge, isSeller: true) { open(.handover(ended.id)) }
                    }
                    if let empty = page.empty, trades.rows.isEmpty {
                        EmptyState(icon: .handCoins, headline: empty.title, subcopy: empty.line ?? "")
                            .padding(.top, Spacing.s10)
                            .frame(maxWidth: .infinity)
                            .accessibilityIdentifier("itemOffers.empty")
                    }
                    if let words = page.noPick { DealCard(title: words, tone: .warning, identifier: "itemOffers.noPick") }
                    offersAndTrades(page, isBeside: isBeside)
                    discussed(isBeside: isBeside)
                    if model.offersToSell {
                        SellCard(
                            deal: page.deal,
                            onOpenDeal: { openedDeal = $0 },
                            onSell: {
                                let sheet = SellModel(listingId: page.listingId, title: page.title)
                                sheet.photoUrl = page.offers.lazy.compactMap(\.card?.photoUrl).first
                                selling = sheet
                            }
                        )
                    }
                    if let line = page.evidence?.line, page.askingLine != nil {
                        DealOverline(text: "Prices around here")
                        DealNote(text: line).accessibilityIdentifier("itemOffers.evidence")
                    }
                }
            }
        }
    }

    private func openedTrade(isBeside: Bool) -> String? {
        if isBeside, case let .trade(id) = opened { return id }
        return nil
    }

    /// Its own page stands beside the list, or its discussion.
    private func isOpen(_ offer: ItemInboxOffer) -> Bool {
        [.offer(offer.id), .handover(offer.id)].contains(opened) || offer.talk.map { opened == .talk($0.id) } == true
    }

    /// People who suggested terms and have no offer yet.
    @ViewBuilder
    private func discussed(isBeside: Bool) -> some View {
        if !talks.isEmpty {
            DealOverline(text: "Terms for discussion")
            ForEach(talks) { talk in
                ItemTalkRow(item: talk, isOpen: isBeside && opened == .talk(talk.id)) { open(.talk(talk.id)) }
                    .id(Opened.talk(talk.id))
                    .arrowKeyHighlight(highlighted == .talk(talk.id))
            }
        }
    }
}

private extension ItemOffersView {
    @ViewBuilder
    func offersAndTrades(_ page: ItemInbox, isBeside: Bool) -> some View {
        if trades.accepted == nil { rows(page, isBeside: isBeside) }
        TradeRows(model: trades, openedId: openedTrade(isBeside: isBeside)) { open(.trade($0)) }
        if trades.accepted != nil {
            if trades.rows.count == 1, trades.rows.first?.status == "accepted",
               !page.offers.isEmpty, page.offers.allSatisfy(\.isLive) {
                DealOverline(text: "Still waiting for your answer")
            }
            rows(page, isBeside: isBeside)
        }
    }

    func rows(_ page: ItemInbox, isBeside: Bool) -> some View {
        ForEach(page.offers) { offer in
            let isPicked = page.recommendation?.offerId == offer.id
            let why = isPicked ? page.recommendation?.line : nil
            Group {
                if isPicked, !isBeside {
                    ItemPickedOffer(offer: offer, why: why) { open(.offer(offer.id)) }
                } else {
                    ItemOfferRow(offer: offer, isPicked: isPicked, isOpen: isBeside && isOpen(offer)) { open(.offer(offer.id)) }
                }
            }
            .id(Opened.offer(offer.id))
            .arrowKeyHighlight(highlighted == .offer(offer.id))
            if let talk = offer.talk {
                GigTalkCard(isLive: talk.isLive, line: talk.statusLine, badge: talk.badge, identifier: "itemOffers.talk.\(offer.id)") {
                    open(.talk(talk.id))
                }
            }
            if isBeside, let why { DealWhy(line: why, identifier: "itemOffers.why") }
            if isPicked, page.offers.count > 1 { DealOverline(text: "Other offers") }
        }
    }
}

/// The one Pantopus would accept: who, the price as the largest thing, when it is collected, why, and the only filled button.
private struct ItemPickedOffer: View {
    let offer: ItemInboxOffer
    let why: String?
    let onOpen: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    private var how: String {
        [offer.view.line, offer.view.lead].compactMap(\.self).joined(separator: "\n")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(spacing: Spacing.s3) {
                if !typeSize.isAccessibilitySize { BidderFace(person: offer.person, size: 46) }
                Text(offer.name)
                    .scaledFont(17, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            DealPrice(text: offer.view.title)
            if let line = offer.view.receives { DealNote(text: line).accessibilityIdentifier("itemOffers.receives") }
            DealBadgeLabel(badge: offer.badge)
            if !how.isEmpty {
                Text(how.dotsStay)
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let message = offer.message, !message.isEmpty {
                Text("\u{201C}\(message)\u{201D}")
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(2)
            }
            if let why { DealWhy(line: why, identifier: "itemOffers.why") }
            DecisionButton(
                act: Decision.Act(id: "review", title: "Review \(ItemOffersModel.price(offer)) offer"),
                action: onOpen
            )
            .padding(.top, Spacing.s1)
            .accessibilityIdentifier("itemOffers.review")
        }
        .dealResultFrame()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("itemOffers.picked")
    }
}

/// One offer in the list: who, how much and when, how it changes hands, their note in one line, and what it falls short of.
private struct ItemOfferRow: View {
    let offer: ItemInboxOffer
    let isPicked: Bool
    let isOpen: Bool
    let onOpen: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    private var how: String? {
        let words = [offer.view.line, offer.view.lead].compactMap(\.self).joined(separator: "\n")
        return words.isEmpty ? nil : words
    }

    var body: some View {
        Button(action: onOpen) {
            HStack(alignment: .top, spacing: Spacing.s3) {
                if !typeSize.isAccessibilitySize { BidderFace(person: offer.person, size: 40) }
                VStack(alignment: .leading, spacing: 2) {
                    quiet(offer.name)
                    Text(offer.view.title.dotsStay)
                        .scaledFont(17, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                    if let line = offer.view.receives { quiet(line) }
                    DealBadgeLabel(badge: offer.badge).padding(.vertical, 2)
                    if let how { quiet(how) }
                    if let message = offer.message, !message.isEmpty {
                        Text("\u{201C}\(message)\u{201D}")
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appText)
                            .lineLimit(1)
                    }
                    if let line = offer.noteLine { said(line, Theme.Color.warning) }
                    if offer.view.outdated != nil { said("They have to look at what you corrected first.", Theme.Color.warning) }
                    if offer.badge == nil, let line = ItemOffersModel.standing(offer) {
                        said(line, offer.hasIt ? Theme.Color.success : Theme.Color.primaryInkStrong)
                    }
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                    .padding(.top, 3)
                    .accessibilityHidden(true)
            }
            .dealBox(tone: isOpen ? .info : .plain)
            .overlay {
                if isPicked || isOpen {
                    RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).strokeBorder(Theme.Color.primary600, lineWidth: 2)
                }
            }
            .contentShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isOpen ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("itemOffers.offer.\(offer.id)")
    }

    private func quiet(_ words: String) -> some View {
        Text(words)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
    }

    private func said(_ words: String, _ color: Color) -> some View {
        Text(words)
            .scaledFont(14, weight: .semibold)
            .foregroundStyle(color)
    }
}

/// What came of a tap, above the buttons.
struct ItemOffersToast: View {
    let model: ItemOffersModel

    var body: some View {
        if let message = model.toast {
            ToastView(message: message)
                .padding(.bottom, Spacing.s3)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .dismissToast(after: message) { model.toast = nil }
                .accessibilityIdentifier("itemOffers.toast")
        }
    }
}

/// The question before a yes, a no or the end of a sale.
struct AsksAboutItemOffer: ViewModifier {
    @Bindable var model: ItemOffersModel
    var rests = false

    func body(content: Content) -> some View {
        content.alert(
            model.asking?.title ?? "",
            isPresented: Binding(get: { model.asking != nil && !rests }, set: { if !$0 { model.asking = nil } }),
            presenting: model.asking
        ) { question in
            Button(question.yes, role: [.pass, .letGo].contains(question.step) ? .destructive : nil) {
                Task { await model.run(question.step, on: question.offer) }
            }
            Button(question.no, role: .cancel) {}
        } message: { Text($0.body) }
    }
}
