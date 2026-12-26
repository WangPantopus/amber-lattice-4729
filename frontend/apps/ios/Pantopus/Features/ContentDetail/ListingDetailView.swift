//
//  ListingDetailView.swift
//  Pantopus
//
//  T2.6 listing detail. Wraps `TransactionalDetailShell`. The primary dock
//  action opens an offer sheet; the secondary opens a placeholder
//  message thread to the seller.
//

import SwiftUI

public struct ListingDetailView: View {
    @State private var viewModel: ListingDetailViewModel
    @State private var offerSheetVisible = false
    @State private var sendingInChat: ChatItemRef?
    @State private var offerSending = false
    @State private var offerError: String?
    /// The buyer's open offer ("Your offer $X"): shown with Withdraw, as on web.
    @State private var myOfferSheetVisible = false
    @State private var withdrawing = false
    @State private var accepting = false
    /// The open-offer sheet's refused action (accept or withdraw), with the server's reason.
    @State private var myOfferError: String?
    @State private var toast: ToastMessage?
    /// The toast is "Saved.": it has the way to Saved.
    @State private var toastOpensSaved = false
    @State private var shareSheetVisible = false
    @State private var insights: InsightsPath?
    /// The seller changes what they confirmed, or when it changes hands (`deal_items`).
    @State private var changingItem: ListingItemEditing?
    /// An offer with its day, hour and loading, and one's own (`deal_items`).
    @State private var offering = ItemOffering()
    @State private var asking = ItemAskModel()
    @State private var waiting = WaitingQuestionsModel()
    /// "Sell with Pantopus", and what it runs.
    @State private var selling: SellModel?
    @State private var openedDeal: String?
    @Environment(\.besideList) private var besideList
    private let onBack: @MainActor () -> Void
    private let onMessage: (@MainActor (ListingDTO) -> Void)?
    /// The seller's own "Message": their Messages inbox (a chat with
    /// themselves isn't one).
    private let onOpenInbox: (@MainActor () -> Void)?
    private let onViewOffers: (@MainActor (ListingDTO) -> Void)?
    private let onEditListing: (@MainActor (ListingDTO) -> Void)?
    /// A sold listing's "Find similar": the host opens the marketplace.
    private let onFindSimilar: (@MainActor () -> Void)?

    /// What people want to know opens over the listing, at one question where it is named.
    private let opensQuestion: String??

    public init(
        viewModel: ListingDetailViewModel,
        opensQuestion: String?? = nil,
        onBack: @escaping @MainActor () -> Void = {},
        onMessage: (@MainActor (ListingDTO) -> Void)? = nil,
        onOpenInbox: (@MainActor () -> Void)? = nil,
        onViewOffers: (@MainActor (ListingDTO) -> Void)? = nil,
        onEditListing: (@MainActor (ListingDTO) -> Void)? = nil,
        onFindSimilar: (@MainActor () -> Void)? = nil
    ) {
        _viewModel = State(initialValue: viewModel)
        self.opensQuestion = opensQuestion
        self.onBack = onBack
        self.onMessage = onMessage
        self.onOpenInbox = onOpenInbox
        self.onViewOffers = onViewOffers
        self.onEditListing = onEditListing
        self.onFindSimilar = onFindSimilar
    }

    public var body: some View {
        TransactionalDetailShell(
            state: viewModel.state,
            overflowItems: overflowItems,
            onGlassAction: { icon in handleGlassAction(icon) },
            activeGlassActions: viewModel.isSaved ? [.bookmark] : [],
            onBack: onBack,
            onPrimaryAction: { handlePrimaryAction() },
            onSecondaryAction: { handleMessage() },
            onQuietAction: {
                if let start = viewModel.talks?.start { offering.suggest(start, listingId: viewModel.listingId) }
            },
            onRetry: { Task { await viewModel.load() } },
            onMessageCounterparty: { handleMessage() },
            scrollFooter: { itemSections }
        )
        // From the photo's Share button: on an iPad the share list points at it.
        .buttonDialogs(glass: photoDialogs)
        .leadsWith { offerCards }
        .sendsInChat($sendingInChat)
        .opensInsights($insights, own: insightDoers)
        .hearsSaved { viewModel.heard($0) }
        .task { await viewModel.load() }
        .sheet(isPresented: $offerSheetVisible) {
            MakeOfferSheet(
                isFree: listingIsFree,
                askingPrice: viewModel.rawListing?.price,
                sending: $offerSending,
                errorText: $offerError
            ) { amount, message in
                Task { await sendOffer(amount: amount, message: message) }
            }
        }
        .sheet(isPresented: $myOfferSheetVisible) {
            if let offer = viewModel.myOffer {
                myOfferSheet(offer)
            }
        }
        .sheet(item: $changingItem) { editing in
            ListingItemSheet(
                editing: editing,
                onSaved: {
                    changingItem = nil
                    toast = ToastMessage(text: "Saved.", kind: .success)
                    Task { await viewModel.refresh() }
                },
                onClose: { changingItem = nil }
            )
        }
        .modifier(OffersOnItem(
            offering: offering,
            listing: viewModel,
            listingId: viewModel.listingId,
            onMessage: handleMessage,
            onPay: { Task { await pay() } },
            onSaid: { toast = ToastMessage(text: $0, kind: $1) }
        ))
        .modifier(AnswersQuestions(
            model: waiting,
            listing: viewModel.rawListing,
            isMine: viewModel.isOwnedByMe,
            opens: opensQuestion
        ) { Task { await viewModel.refresh() } })
        .modifier(SellsItem(selling: $selling, deal: $openedDeal) { words in
            if let words { toast = ToastMessage(text: words, kind: .success) }
            Task { await waiting.read(viewModel.rawListing) }
        })
        .modifier(CodeWithoutConnection(isUnread: isUnread, listingId: viewModel.listingId) { offering.handover = $0 })
        .onChange(of: listedFacts) { old, new in
            if old != nil, new != nil { besideList?.itemChanged() }
        }
        .overlay(alignment: .bottom) { toastOverlay }
    }

    private var listingIsFree: Bool {
        viewModel.rawListing?.isFree == true
    }

    private var insightDoers: InsightDoers {
        var doers: InsightDoers = [:]
        if let onEditListing { doers["edit_listing"] = { _ in if let listing = viewModel.rawListing { onEditListing(listing) } } }
        if let onViewOffers { doers["see_offers"] = { _ in if let listing = viewModel.rawListing { onViewOffers(listing) } } }
        return doers
    }

    /// Drive the dock's primary action. When the listing is owned by
    /// the current user — surfaced server-side via the listing payload
    /// — and the host wired an `onViewOffers` callback, we push to the
    /// seller's offers panel instead of the buyer's "Make offer" sheet.
    private func handlePrimaryAction() {
        if viewModel.opensHandover {
            offering.handover = viewModel.handover?.id
            return
        }
        if viewModel.asksToConfirm {
            offering.askToConfirm(viewModel.acceptedOffer)
            return
        }
        if viewModel.hasCheckoutAction {
            // What holding the card means is read on their own offer first.
            if let offer = viewModel.ownOffer, offer.view?.outdated != nil || offer.reservation?.pay != nil {
                offering.showOwn(offer)
            } else {
                Task { await pay() }
            }
            return
        }
        // A sold listing's "Find similar" browses the marketplace; a sold listing takes no offers.
        if viewModel.isSold {
            onFindSimilar?()
            return
        }
        if let settled = viewModel.settledTalk {
            offering.talk = ItemOffering.OpenedTalk(id: settled)
        } else if let listing = viewModel.rawListing,
                  viewModel.isOwnedByMe,
                  let onViewOffers {
            onViewOffers(listing)
        } else if let offer = viewModel.ownOffer {
            offering.showOwn(offer)
        } else if viewModel.myOffer == nil, let listing = viewModel.rawListing, DealItemsFlags.shared.isOn, listing.item != nil {
            offering.make(listing)
        } else if viewModel.myOffer != nil {
            myOfferError = nil
            myOfferSheetVisible = true
        } else {
            offerError = nil
            offerSheetVisible = true
        }
    }

    private func pay() async {
        switch await viewModel.continueCheckout() {
        case .awaitingConfirmation:
            toast = ToastMessage(text: "Payment submitted. Confirmation is still pending. Check status again.", kind: .neutral)
        case let .error(message):
            toast = ToastMessage(text: message, kind: .error)
        case nil: break
        }
    }

    /// "Message": the chat with the seller; the seller's own opens their inbox, or its form where the button says "Edit".
    private func handleMessage() {
        if viewModel.isOwnedByMe, DealItemsFlags.shared.isOn, let onEditListing, let listing = viewModel.rawListing {
            onEditListing(listing)
        } else if viewModel.isOwnedByMe {
            onOpenInbox?()
        } else if let listing = viewModel.rawListing {
            onMessage?(listing)
        }
    }

    /// The cover's chips: share sends the listing's web link (as the gig
    /// detail shares); the bookmark saves or unsaves it.
    private func handleGlassAction(_ icon: PantopusIcon) {
        switch icon {
        case .share:
            shareSheetVisible = true
        case .bookmark:
            let saving = !viewModel.isSaved
            Task {
                let ok = await viewModel.toggleSave()
                toastOpensSaved = ok && saving
                if ok {
                    toast = ToastMessage(text: saving ? "Saved." : "Removed from Saved.", kind: saving ? .success : .neutral)
                } else {
                    toast = ToastMessage(
                        text: saving ? "Couldn't save this item. Try again." : "Couldn't take it off Saved. Try again.",
                        kind: .error
                    )
                }
            }
        default:
            break
        }
    }

    private func photoDialogs(_ icon: PantopusIcon) -> AnyView? {
        guard icon == .share else { return nil }
        return AnyView(Color.clear.systemShareSheet(isPresented: $shareSheetVisible) { [shareText] })
    }

    private var shareText: String {
        let url = viewModel.shareURL.absoluteString
        guard let title = viewModel.rawListing?.title, !title.isEmpty else { return url }
        return "\(title) — \(url)"
    }

    /// One request at a time; a refused offer keeps the sheet open with the server's reason.
    private func sendOffer(amount: Double?, message: String?) async {
        guard !offerSending else { return }
        offerSending = true
        offerError = nil
        defer { offerSending = false }
        let free = listingIsFree
        if let error = await viewModel.makeOffer(amount: free ? nil : amount, message: message) {
            offerError = error
            return
        }
        offerSheetVisible = false
        toast = ToastMessage(text: free ? "Interest sent." : "Offer sent.", kind: .success)
    }

    /// The buyer's open offer, as web shows it: waiting for the seller (their
    /// amount and note) or the seller's counter with Accept, and Withdraw.
    private func myOfferSheet(_ offer: ListingOfferDTO) -> some View {
        let countered = offer.status == "countered"
        let amount = (countered ? offer.counterAmount : offer.amount).flatMap { $0 > 0 ? $0 : nil }
        let note = (countered ? offer.counterMessage : offer.message)?.trimmingCharacters(in: .whitespacesAndNewlines)
        let status = !countered ? "Waiting for the seller"
            : amount != nil ? "The seller countered with" : "The seller countered"
        return VStack(alignment: .leading, spacing: Spacing.s4) {
            Text("Your offer")
                .font(.system(size: 18, weight: .bold))
            Text(status)
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
            if let amount {
                Text(ListingDetailViewModel.usd(amount))
                    .font(.system(size: 24, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
            }
            if let note, !note.isEmpty {
                Text("“\(note)”")
                    .font(.system(size: 13))
                    .italic()
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            if let myOfferError {
                Text(myOfferError)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.Color.error)
                    .accessibilityIdentifier("listingDetailWithdrawError")
            }
            if countered { acceptCounterButton(amount: amount) }
            Button {
                Task { await withdraw() }
            } label: {
                Text(withdrawing ? "Withdrawing…" : listingIsFree ? "Withdraw interest" : "Withdraw offer")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                    .frame(maxWidth: .infinity)
                    .frame(height: 48)
                    .background(Theme.Color.appSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .pointerLift()
            }
            .buttonStyle(.plain)
            .disabled(withdrawing || accepting)
            .accessibilityIdentifier("listingDetailWithdrawOffer")
        }
        .padding(Spacing.s5)
        .presentationDetentsFittingContentOnIPad([.medium])
        .dismissesOnEscape(enabled: !withdrawing && !accepting)
    }

    /// One request at a time; a refused withdrawal keeps the sheet open with the server's reason.
    private func withdraw() async {
        guard !withdrawing, !accepting, viewModel.myOffer != nil else { return }
        withdrawing = true
        myOfferError = nil
        defer { withdrawing = false }
        let free = listingIsFree
        if let error = await viewModel.withdrawOffer() {
            myOfferError = error
            return
        }
        myOfferSheetVisible = false
        toast = ToastMessage(text: free ? "Interest withdrawn." : "Offer withdrawn.", kind: .success)
    }
}

// MARK: - The item, and offers on it

private extension ListingDetailView {
    var isUnread: Bool {
        if case .error = viewModel.state { return true }
        return false
    }

    /// Owner-only overflow: "Edit listing" surfaces here so the dock can
    /// stay clean ("Message" + "View offers"). Buyers see no overflow at
    /// all (avoids signaling actions they can't perform).
    var overflowItems: [ContentDetailOverflowItem] {
        guard let listing = viewModel.rawListing else { return [] }
        let send = ContentDetailOverflowItem(label: "Send in a chat", icon: .send, identifier: "listingDetail.sendInChat") {
            sendingInChat = ChatItemRef(kind: "listing", id: listing.id)
        }
        guard let onEditListing, viewModel.isOwnedByMe else { return [send] }
        return [
            ContentDetailOverflowItem(label: "View insights", icon: .barChart3, identifier: "listingDetailInsights") {
                insights = InsightsPath(path: "listing/\(listing.id)")
            },
            send,
            ContentDetailOverflowItem(label: "Edit listing", icon: .pencil, identifier: "listingDetailEditListing") {
                onEditListing(listing)
            }
        ]
    }

    /// What My listings shows of this one: a change here (edited, an offer accepted) reads the rows beside it again.
    var listedFacts: [String?]? {
        viewModel.rawListing.map { listing in
            [listing.title, listing.status, listing.price.map { String($0) }, listing.isFree.map { String($0) }]
        }
    }

    @ViewBuilder var toastOverlay: some View {
        if let toast {
            ToastView(message: toast, action: toastOpensSaved ? SavedDoor.toastAction("items") : nil)
                // Over the page's buttons, not on them.
                .padding(.bottom, DealItemsFlags.shared.isOn ? 104 : Spacing.s8)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .dismissToast(after: toast, minimum: toastOpensSaved ? 6 : 2.5) {
                    self.toast = nil
                    toastOpensSaved = false
                }
                .accessibilityIdentifier("listing-detail-toast")
        }
    }

    func sell(_ listing: ListingDTO) {
        let sheet = SellModel(
            listingId: listing.id, title: listing.title ?? "", kept: SellingHandover.terms(for: listing.id)
        )
        sheet.photoUrl = listing.mediaUrls?.first
        selling = sheet
    }

    @ViewBuilder var itemSections: some View {
        if DealItemsFlags.shared.isOn, let listing = viewModel.rawListing, let block = listing.item {
            ListingItemSections(
                block: block,
                listingId: listing.id,
                isMine: viewModel.isOwnedByMe,
                asking: asking,
                onChange: { fact in
                    changingItem = ListingItemEditing(
                        listingId: listing.id,
                        category: listing.category ?? "",
                        title: listing.title ?? "",
                        isFree: listing.isFree == true,
                        block: block,
                        fact: fact
                    )
                },
                onAsked: { await viewModel.refresh() }
            )
        }
    }

    @ViewBuilder var offerCards: some View {
        if DealItemsFlags.shared.isOn, !viewModel.isOwnedByMe {
            ListingOfferCards(
                offer: viewModel.ownOffer,
                ended: viewModel.endedOffer,
                isForSale: viewModel.rawListing?.status == "active",
                handover: viewModel.handover,
                onHandover: { offering.handover = $0.id },
                onOpen: { offering.showOwn(viewModel.ownOffer) },
                onMessage: handleMessage
            )
            // Once an offer came of it, that offer says where it stands.
            if let talk = viewModel.talks?.talks.first, talk.isLive || viewModel.ownOffer == nil && viewModel.endedOffer == nil {
                ListingTalkCard(talk: talk) { offering.talk = ItemOffering.OpenedTalk(id: talk.id) }
            }
        } else if DealItemsFlags.shared.isOn, let listing = viewModel.rawListing {
            if let handover = viewModel.handover, let now = handover.reservation?.now {
                HandoverCard(now: now, kept: handover.reservation, badge: handover.badge, isSeller: true) {
                    offering.handover = handover.id
                }
                .padding(.horizontal, Spacing.s5)
                .padding(.top, Spacing.s4)
            } else if let sold = viewModel.sold {
                SoldCard(offer: sold) { offering.handover = sold.id }
            }
            if !waiting.questions.isEmpty {
                WaitingQuestions(questions: waiting.questions) { waiting.answer($0, listingId: listing.id) }
            }
            if waiting.offersToSell {
                SellCard(
                    deal: waiting.inbox?.deal,
                    isKept: SellingHandover.terms(for: listing.id) != nil,
                    onOpenDeal: { openedDeal = $0 },
                    onSell: { sell(listing) }
                )
                .padding(.horizontal, Spacing.s5)
                .padding(.top, Spacing.s4)
            }
        }
    }
}

// MARK: - Accepting the seller's counter

private extension ListingDetailView {
    /// Accept the seller's counter, as web's "Accept": the listing is then held for this buyer.
    func acceptCounterButton(amount: Double?) -> some View {
        Button {
            Task { await acceptCounter() }
        } label: {
            Text(accepting ? "Accepting…" : amount.map { "Accept \(ListingDetailViewModel.usd($0))" } ?? "Accept")
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(Theme.Color.appTextInverse)
                .frame(maxWidth: .infinity)
                .frame(height: 48)
                .background(Theme.Color.primarySolid)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .pointerLift()
        }
        .buttonStyle(.plain)
        .disabled(accepting || withdrawing)
        .accessibilityIdentifier("listingDetailAcceptCounter")
    }

    /// One request at a time; a refused accept keeps the sheet open with the server's reason.
    func acceptCounter() async {
        guard !accepting, !withdrawing, viewModel.myOffer?.status == "countered" else { return }
        accepting = true
        myOfferError = nil
        defer { accepting = false }
        if let error = await viewModel.acceptCounter() {
            myOfferError = error
            return
        }
        myOfferSheetVisible = false
        toast = ToastMessage(text: "Counter-offer accepted.", kind: .success)
    }
}
