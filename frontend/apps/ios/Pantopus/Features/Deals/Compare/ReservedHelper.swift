//
//  ReservedHelper.swift
//  Pantopus
//
//  One helper Pantopus reserved for a poster who let it handle everything (`docs/product/deal-agent/17-review-screens.html`, 81A, and
//  `09-commitment-contract.md`, section 4): two hours to pay. Every sentence and the end are the server's. Nothing here books anyone:
//  "Pay and book" is the app's own payment step.
//

import SwiftUI

struct ReservedHelperCard: View {
    let model: CompareBidsModel
    let reservation: GigReservation
    /// As it was read, for the payment step.
    let bid: GigCompareBid?

    private var mayTap: Bool {
        NetworkMonitor.shared.isOnline && model.busy == nil && !model.isSettling
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealBadgeLabel(badge: reservation.badge)
            DealHeading(text: reservation.title)
            if let bid { DealPrice(text: bid.totalLine) }
            VStack(alignment: .leading, spacing: 2) {
                Text(reservation.lead)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                DealNote(text: reservation.line)
            }
            DealRowGroup(rows: reservation.rows, identifier: "reserved.rows")
            words(reservation.whatHappens)
            // One that is being paid has its two buttons at the bottom already.
            if let bid, reservation.state != "paying" {
                DecisionButton(act: Decision.Act(
                    id: "pay",
                    title: reservation.pay.label,
                    isBusy: model.busy == bid.id,
                    isEnabled: mayTap || model.busy == bid.id
                )) { Task { await model.book(bid) } }
                    .disabled(!mayTap)
                    .accessibilityIdentifier("reserved.pay")
            }
            if let cancel = reservation.cancel {
                DealQuietButton(
                    act: DealAct(title: cancel.label, isDestructive: true, identifier: "reserved.release") {
                        model.asksToRelease = reservation
                    },
                    rests: !mayTap
                )
            }
            words(reservation.othersSee)
            ReservationReceiptRow(gigId: model.gigId, bidId: reservation.bidId)
        }
        .dealResultFrame()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("reserved")
    }

    private func words(_ words: ItemReservation.Words) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            DealOverline(text: words.title)
            DealNote(text: words.line)
        }
    }
}

/// "Release this reservation?": it costs nothing, and the helper is told.
struct AsksToRelease: ViewModifier {
    @Bindable var model: CompareBidsModel

    func body(content: Content) -> some View {
        content.alert(
            "Release this reservation?",
            isPresented: Binding(get: { model.asksToRelease != nil }, set: { if !$0 { model.asksToRelease = nil } }),
            presenting: model.asksToRelease
        ) { reservation in
            Button(reservation.cancel?.label ?? "Release reservation", role: .destructive) { Task { await model.release(reservation) } }
            Button("Keep it", role: .cancel) {}
        } message: { _ in
            Text("They\u{2019}re free again, and nothing is charged. You can still book them.")
        }
    }
}

/// What was reserved, when, and what became of the money: the poster's alone, also once it is over.
struct ReservationReceiptRow: View {
    let gigId: String
    let bidId: String
    var title = "See the receipt"
    @State private var isOpen = false

    var body: some View {
        DealQuietButton(act: DealAct(title: title, identifier: "reserved.receipt") { isOpen = true })
            .sheet(isPresented: $isOpen) { ReservationReceiptSheet(gigId: gigId, bidId: bidId) { isOpen = false } }
    }
}

private struct ReservationReceiptSheet: View {
    let gigId: String
    let bidId: String
    let onClose: () -> Void
    @State private var receipt: GigReservationReceipt?
    @State private var unread: String?

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Reservation", onClose: onClose)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    if let receipt {
                        DealBadgeLabel(badge: receipt.badge)
                        DealRowGroup(rows: receipt.rows, identifier: "receipt.rows")
                        DealNote(text: "Only you see this.")
                    } else if let unread {
                        DealUnread(words: unread) { await read() }
                    } else {
                        DealSkeleton(rows: 3)
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s2)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
        .background(Theme.Color.appBg)
        .task { await read() }
        .closesOnEscape(enabled: true, perform: onClose)
        .cardIdealHeight(420)
        .presentationDetentsFittingContentOnIPad([.medium, .large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("receipt")
    }

    private func read() async {
        do {
            let answer: GigReservationReceiptResponse = try await APIClient.shared.request(
                GigScopeEndpoints.reservationReceipt(gigId: gigId, bidId: bidId)
            )
            receipt = answer.receipt
        } catch {
            if !Task.isCancelled, receipt == nil { unread = DealWords.reading(error) }
        }
    }
}

/// "Pantopus, for Alex": who wrote it, under the name. Never why, or what was allowed.
struct WrittenByPantopus: View {
    let line: String?
    var size: CGFloat = 14

    var body: some View {
        if let line {
            HStack(spacing: Spacing.s1) {
                Icon(.sparkles, size: size, color: Theme.Color.magic).accessibilityHidden(true)
                Text(line)
                    .scaledFont(size)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine)
        }
    }
}
