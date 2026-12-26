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
    /// The seller changes what they confirmed, or when it changes hands (`deal_items`).
    @State private var changingItem: ListingItemEditing?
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

    public init(
        viewModel: ListingDetailViewModel,
        onBack: @escaping @MainActor () -> Void = {},
        onMessage: (@MainActor (ListingDTO) -> Void)? = nil,
        onOpenInbox: (@MainActor () -> Void)? = nil,
        onViewOffers: (@MainActor (ListingDTO) -> Void)? = nil,
        onEditListing: (@MainActor (ListingDTO) -> Void)? = nil,
        onFindSimilar: (@MainActor () -> Void)? = nil
    ) {
        _viewModel = State(initialValue: viewModel)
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
            onRetry: { Task { await viewModel.load() } },
            onMessageCounterparty: { handleMessage() },
            scrollFooter: { itemSections }
        )
        // From the photo's Share button: on an iPad the share list points at it.
        .buttonDialogs(glass: photoDialogs)
        .sendsInChat($sendingInChat)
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
        .onChange(of: listedFacts) { old, new in
            if old != nil, new != nil { besideList?.itemChanged() }
        }
        .overlay(alignment: .bottom) { toastOverlay }
    }

    @ViewBuilder private var itemSections: some View {
        if DealItemsFlags.shared.isOn, let listing = viewModel.rawListing, let block = listing.item {
            ListingItemSections(block: block, isMine: viewModel.isOwnedByMe) { fact in
                changingItem = ListingItemEditing(
                    listingId: listing.id,
                    category: listing.category ?? "",
                    title: listing.title ?? "",
                    isFree: listing.isFree == true,
                    block: block,
                    fact: fact
                )
            }
        }
    }

    /// What My listings shows of this one: a change here (edited, an offer accepted) reads the rows beside it again.
    private var listedFacts: [String?]? {
        viewModel.rawListing.map { listing in
            [listing.title, listing.status, listing.price.map { String($0) }, listing.isFree.map { String($0) }]
        }
    }

    @ViewBuilder private var toastOverlay: some View {
        if let toast {
            ToastView(message: toast, action: toastOpensSaved ? SavedDoor.toastAction("items") : nil)
                .padding(.bottom, Spacing.s8)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .dismissToast(after: toast, minimum: toastOpensSaved ? 6 : 2.5) {
                    self.toast = nil
                    toastOpensSaved = false
                }
                .accessibilityIdentifier("listing-detail-toast")
        }
    }

    private var listingIsFree: Bool {
        viewModel.rawListing?.isFree == true
    }

    /// Owner-only overflow: "Edit listing" surfaces here so the dock can
    /// stay clean ("Message" + "View offers"). Buyers see no overflow at
    /// all (avoids signaling actions they can't perform).
    private var overflowItems: [ContentDetailOverflowItem] {
        guard let listing = viewModel.rawListing else { return [] }
        let send = ContentDetailOverflowItem(label: "Send in a chat", icon: .send, identifier: "listingDetail.sendInChat") {
            sendingInChat = ChatItemRef(kind: "listing", id: listing.id)
        }
        guard let onEditListing, viewModel.isOwnedByMe else { return [send] }
        return [
            send,
            ContentDetailOverflowItem(
                label: "Edit listing",
                icon: .pencil,
                identifier: "listingDetailEditListing"
            ) {
                onEditListing(listing)
            }
        ]
    }

    /// Drive the dock's primary action. When the listing is owned by
    /// the current user — surfaced server-side via the listing payload
    /// — and the host wired an `onViewOffers` callback, we push to the
    /// seller's offers panel instead of the buyer's "Make offer" sheet.
    private func handlePrimaryAction() {
        if viewModel.hasCheckoutAction {
            Task {
                switch await viewModel.continueCheckout() {
                case .awaitingConfirmation:
                    toast = ToastMessage(text: "Payment submitted. Confirmation is still pending. Check status again.", kind: .neutral)
                case let .error(message):
                    toast = ToastMessage(text: message, kind: .error)
                case nil: break
                }
            }
            return
        }
        // A sold listing's "Find similar" browses the marketplace; a sold listing takes no offers.
        if viewModel.isSold {
            onFindSimilar?()
            return
        }
        if let listing = viewModel.rawListing,
           viewModel.isOwnedByMe,
           let onViewOffers {
            onViewOffers(listing)
        } else if viewModel.myOffer != nil {
            myOfferError = nil
            myOfferSheetVisible = true
        } else {
            offerError = nil
            offerSheetVisible = true
        }
    }

    /// "Message": the chat with the seller; the seller's own opens their inbox.
    private func handleMessage() {
        if viewModel.isOwnedByMe {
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

/// "Make an offer", its own view like the seller's counter sheet: it owns the amount it shows,
/// so Send follows that amount from the first frame. Built in the parent's body, the sheet kept
/// Send disabled over the asking price it opened with until the amount was edited.
private struct MakeOfferSheet: View {
    let isFree: Bool
    @Binding var sending: Bool
    @Binding var errorText: String?
    let onSend: (Double?, String?) -> Void

    @State private var amountText: String
    @State private var messageText = ""
    /// The amount it opens with, to tell what has been typed.
    private let startAmount: String
    @Environment(\.dismiss) private var dismiss

    init(
        isFree: Bool,
        askingPrice: Double?,
        sending: Binding<Bool>,
        errorText: Binding<String?>,
        onSend: @escaping (Double?, String?) -> Void
    ) {
        self.isFree = isFree
        _sending = sending
        _errorText = errorText
        self.onSend = onSend
        // Starts at the asking price, as on web.
        var start = ""
        if !isFree, let price = askingPrice, price > 0 {
            start = price.truncatingRemainder(dividingBy: 1) == 0 ? "\(Int(price))" : String(format: "%.2f", price)
        }
        startAmount = start
        _amountText = State(initialValue: start)
    }

    private var amount: Double? {
        ListingDetailViewModel.parseOfferAmount(amountText)
    }

    private var canSend: Bool {
        !sending && (isFree || (amount ?? 0) > 0)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            Text("Make an offer")
                .font(.system(size: 18, weight: .bold))
            Text("Send the seller your offer. Pickup details get worked out in chat.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
            if !isFree {
                TextField("Offer amount", text: $amountText)
                    .keyboardType(.decimalPad)
                    .textFieldStyle(.roundedBorder)
                    .accessibilityLabel("Offer amount")
            }
            TextField("Message (optional)", text: $messageText, axis: .vertical)
                .lineLimit(2...4)
                .textFieldStyle(.roundedBorder)
                .accessibilityLabel("Offer message")
            if let errorText {
                Text(errorText)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.Color.error)
                    .accessibilityIdentifier("listingDetailOfferError")
            }
            HStack(spacing: Spacing.s2) {
                // Only where the sheet stays open over what is typed; elsewhere a swipe down closes it.
                if WideLayout.isBigScreen { cancelButton }
                sendButton
            }
        }
        .padding(Spacing.s5)
        .presentationDetentsFittingContentOnIPad([.medium])
        .sendsOnCommandReturn("Send Offer", enabled: canSend, isSending: sending, perform: send)
        // While it is being sent it stays, on a phone too: only it says when that failed.
        .keepsTypedWords(!closesFreely, isBusy: sending)
        .dismissesOnEscape(enabled: closesFreely)
    }

    private var cancelButton: some View {
        Button { dismiss() } label: {
            Text("Cancel")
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
        .disabled(sending)
        .accessibilityIdentifier("listingDetailCancelOffer")
    }

    private var sendButton: some View {
        Button(action: send) {
            Text(sending ? "Sending…" : "Send")
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(Theme.Color.appTextInverse)
                .frame(maxWidth: .infinity)
                .frame(height: 48)
                .background(Theme.Color.primarySolid)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .pointerLift()
        }
        .buttonStyle(.plain)
        .disabled(!canSend)
        .accessibilityIdentifier("listingDetailSendOffer")
    }

    /// Nothing typed or on its way: Esc closes the sheet, and so does a tap beside it on a big screen.
    private var closesFreely: Bool {
        !sending && messageText.isEmpty && amountText == startAmount
    }

    private func send() {
        guard canSend else { return }
        let message = messageText.trimmingCharacters(in: .whitespacesAndNewlines)
        onSend(isFree ? nil : amount, message.isEmpty ? nil : message)
    }
}
