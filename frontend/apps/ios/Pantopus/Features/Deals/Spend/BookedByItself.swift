//
//  BookedByItself.swift
//  Pantopus
//
//  "I booked Alex for you" (`docs/product/deal-agent/21-hiring-hold-contract.md`, sections 7 and 12), first on the task's page and on
//  Compare bids: who, when, how much is held, until when it is free, and the way out. The helper has the same card in their own words,
//  without a reason, a limit or a receipt. It stands also when no notice ever came.
//

import SwiftUI

struct BookedByItselfCard: View {
    let gigId: String
    let booking: AutomaticBooking
    var badge: DealBadge?
    /// Where the task is.
    var zone = TimeZone.current
    /// "Cancel this booking", "Can't make it": the sheet that is there for it.
    let onCancel: () -> Void
    @State private var showsReceipt = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DealBadgeLabel(badge: badge)
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text(booking.title)
                    .scaledFont(18, weight: .semibold)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("booking.title")
                Text(booking.line.dotsStay).scaledFont(16).accessibilityIdentifier("booking.line")
            }
            .modifier(SaysBookingSeen(gigId: gigId, isAsked: booking.seen == false))
            if let seen = booking.seenLine { Text(seen).scaledFont(16).accessibilityIdentifier("booking.seenLine") }
            if let starts = booking.startLine { Text(starts.dotsStay).scaledFont(16).accessibilityIdentifier("booking.starts") }
            if let why = booking.why, !why.isEmpty { DealWhy(line: why, identifier: "booking.why") }
            if let receipt = booking.receipt {
                DealQuietButton(act: DealAct(title: receipt.label, identifier: "booking.receipt") { showsReceipt = true }, isTight: true)
                    // Its words begin where the ones above do.
                    .padding(.leading, -Spacing.s3)
                    .sheet(isPresented: $showsReceipt) {
                        HoldReceiptSheet(about: .init(bidId: receipt.bidId, zone: zone)) { showsReceipt = false }
                    }
            }
            if let cancel = booking.cancel {
                if let late = cancel.lateLine { Text(late).scaledFont(15).accessibilityIdentifier("booking.late") }
                let isOnline = NetworkMonitor.shared.isOnline
                DecisionButton(act: Decision.Act(id: "cancel", title: cancel.label, style: .outlined, isEnabled: isOnline), action: onCancel)
                    .disabled(!isOnline)
                    .accessibilityIdentifier("booking.cancel")
                if let free = cancel.freeLine { DealNote(text: free).accessibilityIdentifier("booking.cancel.free") }
            }
            // About the whole task, so apart from the button.
            if let free = booking.freeLine {
                PlaceRowDivider()
                DealNote(text: free).accessibilityIdentifier("booking.free")
            }
        }
        .foregroundStyle(Theme.Color.appText)
        .fixedSize(horizontal: false, vertical: true)
        .dealResultFrame()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("booking")
    }
}

/// The sheet for leaving a booking that Pantopus made, over a page that isn't the task's own.
struct CancelsBooking: ViewModifier {
    @Binding var stop: GigStopViewModel?
    let booking: AutomaticBooking?
    let onEnd: () -> Void

    func body(content: Content) -> some View {
        content.sheet(item: $stop, onDismiss: onEnd) { model in
            GigStopView(model: model, booking: booking)
                .cardIdealHeight(540)
                .presentationDetentsFittingContentOnIPad([.large])
        }
    }
}
