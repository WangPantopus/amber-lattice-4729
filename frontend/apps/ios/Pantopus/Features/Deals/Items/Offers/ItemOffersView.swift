//
//  ItemOffersView.swift
//  Pantopus
//
//  The seller's offers in one list (`docs/product/deal-agent/12-eight-screens.html`, 31 and 36). The one Pantopus would accept has a
//  frame and its reason right under it; nothing is chosen for anyone, and no list has a yes in it. On a big screen the open offer
//  stands beside the list; on a phone it is pushed.
//

import SwiftUI

/// Where the offers lead, given by whichever tab shows them.
struct ItemOffersPlaces {
    let onBack: @MainActor () -> Void
    let onOpenProfile: @MainActor (ItemInboxOffer) -> Void
    let onMessage: @MainActor (ItemInboxOffer) -> Void
    let onReview: @MainActor (ItemInboxOffer) -> Void
}

struct ItemOffersView: View {
    @State private var model: ItemOffersModel
    /// Beside the list, or in its place on a narrow big screen.
    @State private var opened: String?
    @State private var pushed: String?
    @State private var countering: ItemInboxOffer?
    @State private var highlighted: String?
    @State private var hasOpenedAsked = false
    @State private var selling: SellModel?
    @State private var openedDeal: String?
    /// A link to one offer opens it.
    private let opens: String?
    private let places: ItemOffersPlaces
    @Environment(\.scenePhase) private var phase

    init(listingId: String, opens: String? = nil, places: ItemOffersPlaces) {
        _model = State(initialValue: ItemOffersModel(listingId: listingId))
        self.opens = opens
        self.places = places
    }

    private var offers: [ItemInboxOffer] {
        model.page?.offers ?? []
    }

    var body: some View {
        ListBesideDetail(
            opened: $opened,
            hasRows: !offers.isEmpty,
            isNew: offers.isEmpty,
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
        .onChange(of: phase) { _, now in if now == .active { Task { await model.read() } } }
        .onChange(of: offers.map(\.id), initial: true) { openAsked() }
        .navigationDestination(item: $pushed) { id in
            detail(id) { pushed = nil }
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
                .modifier(AsksAboutItemOffer(model: model))
                .modifier(CountersItemOffer(model: model, offer: $countering))
                .pushedPage(id)
        }
        .modifier(SellsItem(selling: $selling, deal: $openedDeal) { words in
            if let words { model.toast = ToastMessage(text: words, kind: .success) }
            Task { await model.read() }
        })
        // Under a pushed offer the list asks nothing: its own page does.
        .modifier(AsksAboutItemOffer(model: model, rests: pushed != nil))
        .modifier(CountersItemOffer(model: model, offer: $countering, rests: pushed != nil))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("itemOffers")
    }

    private func detail(_ id: String, onClose: @escaping @MainActor () -> Void) -> some View {
        ItemOfferPage(model: model, offerId: id, places: places, onBack: onClose) { countering = $0 }
    }

    private func open(_ id: String) {
        highlighted = nil
        if WideLayout.mayBeBigScreen { opened = id } else { pushed = id }
    }

    /// The offer a link named, once; one that is over says so on its own page.
    private func openAsked() {
        guard !hasOpenedAsked, let opens, model.page != nil else { return }
        hasOpenedAsked = true
        open(opens)
    }

    // MARK: The list

    private func list(isBeside: Bool) -> some View {
        VStack(spacing: Spacing.s0) {
            DealTopBar(title: "Offers", onBack: places.onBack) {
                if isBeside, model.page != nil, model.heading != "Offers" {
                    Text(model.heading)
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
                .refreshable { await model.read() }
                .arrowKeysMove(selection: $highlighted, through: offers.map(\.id), scrollingWith: proxy) { open($0) }
            }
            .overlay(alignment: .bottom) { ItemOffersToast(model: model) }
            if !isBeside, let offer = model.picked {
                DealBottomBar(primary: DealAct(title: "Review \(ItemOffersModel.price(offer)) offer", identifier: "itemOffers.review") {
                    open(offer.id)
                })
            }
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
                    if !isBeside { DealHeading(text: model.heading) }
                    DealNote(text: [page.title, page.askingLine].compactMap(\.self).joined(separator: " \u{00B7} "))
                    if let empty = page.empty {
                        EmptyState(icon: .handCoins, headline: empty.title, subcopy: empty.line ?? "")
                            .padding(.top, Spacing.s10)
                            .frame(maxWidth: .infinity)
                            .accessibilityIdentifier("itemOffers.empty")
                    }
                    if let words = page.noPick { DealCard(title: words, tone: .warning, identifier: "itemOffers.noPick") }
                    rows(page, isBeside: isBeside)
                    if model.offersToSell {
                        SellCard(
                            deal: page.deal,
                            onOpenDeal: { openedDeal = $0 },
                            onSell: { selling = SellModel(listingId: page.listingId, title: page.title) }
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

    private func rows(_ page: ItemInbox, isBeside: Bool) -> some View {
        ForEach(page.offers) { offer in
            let isPicked = page.recommendation?.offerId == offer.id
            ItemOfferRow(offer: offer, isPicked: isPicked, isOpen: isBeside && opened == offer.id) { open(offer.id) }
                .id(offer.id)
                .arrowKeyHighlight(highlighted == offer.id)
            if isPicked, let why = page.recommendation, let line = why.line {
                DealCard(title: why.title, line: line, tone: .info, identifier: "itemOffers.why")
            }
        }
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
                    if let how { quiet(how) }
                    if let message = offer.message, !message.isEmpty {
                        Text("\u{201C}\(message)\u{201D}")
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appText)
                            .lineLimit(1)
                    }
                    if let line = offer.noteLine { said(line, Theme.Color.warning) }
                    if offer.view.outdated != nil { said("They have to look at what you corrected first.", Theme.Color.warning) }
                    if let line = ItemOffersModel.standing(offer) {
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
            Button(question.yes, role: question.step == .pass ? .destructive : nil) {
                Task { await model.run(question.step, on: question.offer) }
            }
            Button(question.no, role: .cancel) {}
        } message: { Text($0.body) }
    }
}
