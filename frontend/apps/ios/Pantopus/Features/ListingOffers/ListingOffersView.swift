//
//  ListingOffersView.swift
//  Pantopus
//
//  T5.3.4 — Listing offers. Thin wrapper around the shared
//  `ListOfRowsView`. No tabs, no FAB, listing-context header card pinned
//  above the flat offer list, share icon in the top-bar trailing slot.
//  Row actions (accept / counter / decline) hit the listing-offers
//  routes; the counter flow goes through a half-sheet so the seller can
//  pick an amount before posting.
//

import SwiftUI

public struct ListingOffersView: View {
    @State private var viewModel: ListingOffersViewModel
    @Environment(\.openBeside) private var openBeside
    @Environment(\.dismiss) private var dismiss

    /// The offer a link named (`deal_items`).
    private let opens: String?
    /// The trades offered for it, under the offers of money in the older list.
    @State private var trades: ListingTradesModel

    public init(viewModel: ListingOffersViewModel, opens: String? = nil) {
        _viewModel = State(initialValue: viewModel)
        _trades = State(initialValue: ListingTradesModel(listingId: viewModel.listingId))
        self.opens = opens
    }

    public var body: some View {
        @Bindable var bindable = viewModel
        return Group {
            if DealItemsFlags.shared.isOn { itemOffers } else { list }
        }
        .sheet(item: $bindable.leaveReviewTarget) { target in
            TransactionReviewSheetView(
                target: target,
                onSubmit: { draft in
                    await viewModel.submitLeaveReview(draft)
                },
                onClose: { viewModel.cancelLeaveReview() }
            )
            .presentationDetentsFittingContentOnIPad([.medium, .large])
        }
    }

    /// In the seller's own order, each offer with its day, hour and loading (`deal_items`).
    private var itemOffers: some View {
        ItemOffersView(
            listingId: viewModel.listingId,
            opens: opens,
            places: ItemOffersPlaces(
                onBack: { dismiss() },
                onOpenProfile: { viewModel.openBuyer(of: $0.asListingOffer) },
                onOpenPerson: { viewModel.openPerson($0) },
                onMessage: { viewModel.messageBuyer(of: $0.asListingOffer) },
                onReview: { viewModel.requestLeaveReview($0.asListingOffer) }
            )
        )
        // `dismiss` is another one after every step of the stack, and with it this page would be.
        .pushedPage([viewModel.listingId, opens ?? ""])
    }

    private var list: some View {
        @Bindable var bindable = viewModel
        @Bindable var trades = trades
        return listWithBeside
            .rowDialogs { row in AnyView(declineQuestion(ofOffer: row.id)) }
            .accessibilityIdentifier("listing-offers")
            .sheet(item: $bindable.counterTarget) { target in
                CounterOfferSheet(
                    target: target,
                    onCancel: { viewModel.cancelCounter() },
                    onConfirm: { amount, message in
                        Task { await viewModel.confirmCounter(amount: amount, message: message, target: target) }
                    }
                )
                .presentationDetentsFittingContentOnIPad([.medium])
            }
            .overlay(alignment: .bottom) { errorToast }
            .task {
                trades.onSaid = { words, isError in if isError { viewModel.actionError = words } }
                trades.onChanged = { await viewModel.refresh() }
                viewModel.onRefreshed = { await trades.read() }
                viewModel.onLook = { trades.looking = TradeLook(id: $0) }
                await trades.read()
            }
            .onChange(of: trades.rows.map(\.id), initial: true) { _, ids in viewModel.tradeIds = ids }
            .navigationDestination(item: $trades.looking) { look in
                TradeWholeView(model: trades, tradeId: look.id) { trades.looking = nil }
                    .readableColumn()
                    .pushedPage(look)
            }
    }

    /// The rows, with what opens beside them on a big screen: an offer's buyer where the tab has that page, and a
    /// trade itself.
    private var listWithBeside: ListOfRowsView<ListingOffersViewModel, EmptyView> {
        let list = ListOfRowsView(dataSource: viewModel)
            .rowContent { row in
                guard let id = ListingOffersViewModel.tradeId(ofRow: row.id) else { return nil }
                return AnyView(
                    VStack(alignment: .leading, spacing: Spacing.s3) {
                        // The row's own tap opens it, beside the list where that fits.
                        TradeRows(model: trades, only: id) { _ in row.onTap() }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, Spacing.s3)
                )
            }
        guard openBeside != nil || !viewModel.tradeIds.isEmpty else { return list }
        return list.opensBeside(placeholder: "Pick an offer to see who made it.", icon: .handCoins) { row in
            if let id = ListingOffersViewModel.tradeId(ofRow: row.id) {
                return AnyView(OpenedBesideList { besideList in
                    TradeWholeView(model: trades, tradeId: id) { besideList.close() }
                })
            }
            guard let buyerId = viewModel.buyerId(ofOffer: row.id) else { return nil }
            return openBeside?(HubRoute.publicProfile(userId: buyerId), YouRoute.publicProfile(userId: buyerId))
        }
    }

    /// Asked at the offer's own buttons.
    private func declineQuestion(ofOffer id: String) -> some View {
        Color.clear.confirmationDialog(
            declineTitle,
            isPresented: DialogPlace.button(id).isPresented(viewModel.declineTarget?.id) { viewModel.cancelDecline() },
            titleVisibility: .visible,
            presenting: viewModel.declineTarget
        ) { target in
            Button("Decline", role: .destructive) {
                Task { await viewModel.confirmDecline(target) }
            }
            Button("Keep offer", role: .cancel) { viewModel.cancelDecline() }
        } message: { _ in
            Text("A declined offer can't be reopened.")
        }
    }

    private var declineTitle: String {
        guard let target = viewModel.declineTarget else { return "Decline this offer?" }
        return "Decline \(ListingOffersViewModel.displayName(for: target.buyer))'s offer?"
    }

    /// A seller action the server refused, with its reason.
    @ViewBuilder private var errorToast: some View {
        if let message = viewModel.actionError {
            ToastView(message: ToastMessage(text: message, kind: .error))
                .padding(.bottom, Spacing.s8)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .dismissToast(after: message, minimum: 3) {
                    viewModel.actionError = nil
                }
                .accessibilityIdentifier("listing-offers-error-toast")
        }
    }
}

// MARK: - Counter sheet

private struct CounterOfferSheet: View {
    let target: CounterSheetTarget
    let onCancel: () -> Void
    let onConfirm: (Double, String?) -> Void

    @State private var amountText: String = ""
    @State private var messageText: String = ""
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("Counter \(target.buyerName)'s offer")
                    .pantopusTextStyle(.h3)
                    .foregroundStyle(Theme.Color.appText)
                if let original = target.originalAmount {
                    Text("Original offer: \(ListingOffersViewModel.formatPrice(original))")
                        .pantopusTextStyle(.small)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }

            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("Your counter amount")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                HStack(spacing: Spacing.s1) {
                    Text("$")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .allowsHitTesting(false)
                    TextField("Amount", text: $amountText)
                        .keyboardType(.decimalPad)
                        .font(Theme.Font.body)
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityIdentifier("counter-amount")
                }
                .padding(Spacing.s3)
                .typesInFieldOnTap()
                .background(
                    RoundedRectangle(cornerRadius: Radii.md)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
            }

            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("Optional message")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                TextField("Add a note (optional)", text: $messageText, axis: .vertical)
                    .lineLimit(1...3)
                    .font(Theme.Font.small)
                    .foregroundStyle(Theme.Color.appText)
                    .padding(Spacing.s3)
                    .typesInFieldOnTap()
                    .background(
                        RoundedRectangle(cornerRadius: Radii.md)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .accessibilityIdentifier("counter-message")
            }

            Spacer(minLength: Spacing.s0)

            HStack(spacing: Spacing.s2) {
                Button(action: cancel) {
                    Text("Cancel")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .padding(.vertical, Spacing.s3)
                        .frame(maxWidth: .infinity)
                        .background(
                            RoundedRectangle(cornerRadius: Radii.md)
                                .stroke(Theme.Color.appBorder, lineWidth: 1)
                        )
                        .pointerClickArea()
                        .pointerHighlight(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("counter-cancel")

                Button(action: send) {
                    Text("Send counter")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(.white)
                        .padding(.vertical, Spacing.s3)
                        .frame(maxWidth: .infinity)
                        .background(
                            RoundedRectangle(cornerRadius: Radii.md)
                                .fill(canSend ? Theme.Color.primarySolid : Theme.Color.appTextMuted)
                        )
                        .pointerLift(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .disabled(!canSend)
                .accessibilityIdentifier("counter-confirm")
            }
        }
        .padding(Spacing.s4)
        .onAppear {
            if amountText.isEmpty { amountText = suggestedText }
        }
        .sendsOnCommandReturn("Send Counter", enabled: canSend, perform: send)
        .keepsTypedWords(!closesFreely)
        .closesOnEscape("Cancel", enabled: closesFreely, perform: cancel)
    }

    /// Nothing typed yet: Esc closes the sheet, and so does a tap beside it on a big screen.
    private var closesFreely: Bool {
        messageText.isEmpty && [suggestedText, ""].contains(amountText)
    }

    /// The amount it opens with.
    private var suggestedText: String {
        target.suggestedAmount.map { String(Int($0.rounded())) } ?? ""
    }

    private func cancel() {
        onCancel()
        dismiss()
    }

    private func send() {
        guard let amount = parsedAmount else { return }
        onConfirm(amount, messageText.isEmpty ? nil : messageText)
        dismiss()
    }

    private var parsedAmount: Double? {
        Double(amountText.trimmingCharacters(in: .whitespaces))
    }

    private var canSend: Bool {
        guard let amount = parsedAmount else { return false }
        return amount > 0
    }
}

#Preview {
    NavigationStack {
        ListingOffersView(
            viewModel: ListingOffersViewModel(
                listingId: "preview-listing",
                listingTitleHint: "Mid-century walnut credenza"
            )
        )
    }
}
