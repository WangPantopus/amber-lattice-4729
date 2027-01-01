//
//  MakeOfferSheet.swift
//  Pantopus
//
//  An offer on a listing that is only an amount and a message, over the listing's page.
//

import SwiftUI

/// "Make an offer", its own view like the seller's counter sheet: it owns the amount it shows,
/// so Send follows that amount from the first frame. Built in the parent's body, the sheet kept
/// Send disabled over the asking price it opened with until the amount was edited.
struct MakeOfferSheet: View {
    let isFree: Bool
    @Binding var sending: Bool
    @Binding var errorText: String?
    let onSend: (Double?, String?) -> Void

    /// What of mine could be given instead of money, where the item is open to trades.
    @State private var trade: TradeOfferModel?
    @State private var way = TradeWay.money
    @State private var hinge: PlaceHinge?
    private let onTraded: (String) -> Void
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
        tradeFor: ListingDTO? = nil,
        onTraded: @escaping (String) -> Void = { _ in },
        onSend: @escaping (Double?, String?) -> Void
    ) {
        _trade = State(initialValue: tradeFor.map { TradeOfferModel(target: $0) })
        self.onTraded = onTraded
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

    private var isBusy: Bool {
        sending || trade?.isSending == true
    }

    var body: some View {
        sized
            .sendsOnCommandReturn("Send Offer", enabled: canSend && way == .money, isSending: sending, perform: send)
            // While it is being sent it stays, on a phone too: only it says when that failed.
            .keepsTypedWords(!closesFreely || trade?.isTouched == true, isBusy: isBusy)
            .dismissesOnEscape(enabled: closesFreely && trade?.isTouched != true)
    }

    /// The things to pick from need the tall sheet, page-wide on an iPad for their two columns.
    @ViewBuilder private var sized: some View {
        if trade == nil {
            sheet.presentationDetentsFittingContentOnIPad([.medium])
        } else {
            sheet
                .cardIdealHeight(760)
                .presentationSizingPageFittedOnIPad([.large])
        }
    }

    @ViewBuilder private var sheet: some View {
        if let trade, way == .trade {
            VStack(spacing: Spacing.s0) {
                DealSheetBar(title: "Make an offer", isBusy: trade.isSending) { dismiss() }
                TradeOfferForm(model: trade, onSent: onTraded) { TradeWaySwitch(way: $way) }
            }
            .background(Theme.Color.appBg)
        } else {
            money
        }
    }

    @ViewBuilder private var money: some View {
        if WideLayout.mayBeBigScreen {
            ScrollView { moneyFields }
                .scrollBounceBehavior(.basedOnSize)
                .modifier(MoneyOfferColumn(maxWidth: trade == nil ? .infinity : 560, hinge: $hinge))
        } else {
            moneyFields.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        }
    }

    private var moneyFields: some View {
        MoneyOfferFields(hinge: hinge, spacing: Spacing.s4) {
            Text("Make an offer")
                .font(.system(size: 18, weight: .bold))
            if trade != nil { TradeWaySwitch(way: $way) }
            Text("Send the seller your offer. Pickup details get worked out in chat.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
            if !isFree {
                TextField("Offer amount", text: $amountText)
                    .keyboardType(.decimalPad)
                    .textFieldStyle(.roundedBorder)
                    .accessibilityLabel("Offer amount")
            }
        } note: {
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
        .frame(maxWidth: .infinity, alignment: .leading)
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
