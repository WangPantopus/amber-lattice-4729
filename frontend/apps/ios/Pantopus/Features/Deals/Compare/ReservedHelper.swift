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
    /// A bar at the bottom has the two buttons of a payment that was begun: on a phone.
    var hasBar = true
    @Environment(\.dynamicTypeSize) private var typeSize

    private var mayTap: Bool {
        NetworkMonitor.shared.isOnline && model.busy == nil && !model.isSettling
    }

    private var isPaying: Bool {
        reservation.state == "paying"
    }

    /// "Saturday, 10–11 AM. Everything you asked for."
    private var whole: String? {
        let parts = [bid?.card?.when, bid?.card?.completeLine].compactMap(\.self)
        return parts.isEmpty ? nil : parts.joined(separator: ". ") + "."
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                if let bid { person(bid) }
                DealBadgeLabel(badge: reservation.badge)
                if let bid { DealPrice(text: bid.totalLine) }
                Text(reservation.title)
                    .scaledFont(18, weight: .semibold)
                    .accessibilityAddTraits(.isHeader)
                if let whole { Text(whole.dotsStay).scaledFont(16) }
                // A payment that was begun says so; else the button does.
                if isPaying { Text(reservation.lead).scaledFont(16) }
                Text(reservation.line).scaledFont(16)
                if let why = reservation.why, !why.isEmpty { DealWhy(line: why, identifier: "reserved.why").id(reservation.bidId) }
                buttons
            }
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
            .dealResultFrame()
            words(reservation.whatHappens)
            DealRowGroup(rows: reservation.rows, identifier: "reserved.rows")
            words(reservation.othersSee)
            ReservationReceiptRow(gigId: model.gigId, bidId: reservation.bidId, about: bid?.inTwo)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("reserved")
    }

    private func person(_ bid: GigCompareBid) -> some View {
        HStack(alignment: .center, spacing: Spacing.s3) {
            if !typeSize.isAccessibilitySize { BidderFace(person: bid.person, size: 56) }
            VStack(alignment: .leading, spacing: 1) {
                Text(bid.person.name).scaledFont(18, weight: .semibold)
                WrittenByPantopus(line: bid.byLine)
                if let rating = bid.person.ratingLine {
                    Text(rating.dotsStay)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .accessibilityLabel(DealWords.spoken(rating: rating))
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private var buttons: some View {
        if let bid, isPaying, !hasBar {
            DecisionButton(act: Decision.Act(id: "finish", title: bid.review.label, isBusy: model.busy == bid.id, isEnabled: mayTap)) {
                Task { await model.book(bid) }
            }
            .disabled(!mayTap)
            .padding(.top, Spacing.s1)
            .accessibilityIdentifier("reserved.finish")
            DealQuietButton(
                act: DealAct(title: "Cancel payment setup", identifier: "reserved.letGo") { Task { await model.letGo(bid) } },
                rests: !mayTap
            )
        } else if let bid, !isPaying {
            DecisionButton(act: Decision.Act(
                id: "pay",
                title: reservation.pay.label,
                isBusy: model.busy == bid.id,
                isEnabled: mayTap || model.busy == bid.id
            )) { Task { await model.book(bid) } }
                .disabled(!mayTap)
                .padding(.top, Spacing.s1)
                .accessibilityIdentifier("reserved.pay")
        }
        if let cancel = reservation.cancel {
            DealQuietButton(
                act: DealAct(title: cancel.label, identifier: "reserved.release") { model.asksToRelease = reservation },
                rests: !mayTap
            )
        }
    }

    private func words(_ words: ItemReservation.Words) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            DealOverline(text: words.title)
            DealNote(text: words.line)
        }
    }
}

/// The same beside the list, while no bid is open there.
struct ReservedBeside: View {
    let model: CompareBidsModel
    let reservation: GigReservation

    var body: some View {
        ScrollView {
            ReservedHelperCard(model: model, reservation: reservation, bid: model.bid(reservation.bidId), hasBar: false)
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s5)
                .padding(.bottom, Spacing.s8)
        }
        .background(Theme.Color.appBg)
    }
}

/// Under a helper's own bid: that somebody has two hours to pay for them, that they're paying, that it is over, or that a yes from
/// Pantopus is no booking yet. Nothing here may look like one.
struct GigNotBooked: View {
    let viewModel: GigDetailViewModel

    var body: some View {
        card
            .task(id: viewModel.viewerReservation?.until) { await readWhenOver() }
    }

    @ViewBuilder private var card: some View {
        if let reserved = viewModel.viewerReservation {
            let rows = reserved.rows ?? []
            // A server that sends no rows says the hour only with the bid.
            let hour = rows.isEmpty ? viewModel.viewerBid?.proposedTime : nil
            VStack(alignment: .leading, spacing: Spacing.s2) {
                DealCard(
                    title: reserved.title,
                    line: [hour, reserved.line].compactMap(\.self).joined(separator: "\n"),
                    tone: .warning,
                    identifier: "gigDetail.reserved"
                )
                if !rows.isEmpty { DealRowGroup(rows: rows, identifier: "gigDetail.reserved.rows") }
            }
        } else if viewModel.viewerIsBeingPaidFor {
            DealCard(
                title: "They\u{2019}re booking you now.",
                line: "Wait for confirmation before preparing or leaving.",
                tone: .warning,
                identifier: "gigDetail.reserved"
            )
        } else if viewModel.viewerWasReserved {
            DealCard(
                title: "You aren\u{2019}t reserved any more.",
                line: "Your offer still stands.",
                identifier: "gigDetail.wasReserved"
            )
        } else if viewModel.viewerBid?.byLine != nil, viewModel.viewerCanEditBid {
            DealCard(
                title: "Nothing is booked yet",
                line: "The poster still picks and pays. You can withdraw it until then.",
                identifier: "gigDetail.notBooked"
            )
        }
    }

    private func readWhenOver() async {
        guard let end = DealTimes.date(viewModel.viewerReservation?.until) else { return }
        let wait = end.timeIntervalSinceNow + 1
        guard wait > 0, wait < 24 * 3600 else { return }
        try? await Task.sleep(for: .seconds(wait))
        if !Task.isCancelled { await viewModel.refreshSilently() }
    }
}

/// "Release this reservation?": it costs nothing, and the helper is told.
struct AsksToRelease: ViewModifier {
    let model: CompareBidsModel
    /// The list and one bid's page each ask for themselves: on a phone one lies over the other.
    @Binding var asked: GigReservation?

    func body(content: Content) -> some View {
        content.alert(
            "Release this reservation?",
            isPresented: Binding(get: { asked != nil }, set: { if !$0 { asked = nil } }),
            presenting: asked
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
    /// "Alex · $85": whom it is about.
    var about: String?
    /// Nobody said that this one was ever reserved: it is asked, and without a receipt there is no row.
    var asksFirst = false
    @State private var isThere = false
    @State private var isOpen = false

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if isThere || !asksFirst {
                DealQuietButton(act: DealAct(title: "See the receipt", identifier: "reserved.receipt") { isOpen = true })
            }
        }
        .sheet(isPresented: $isOpen) { ReservationReceiptSheet(gigId: gigId, bidId: bidId, about: about) { isOpen = false } }
        .task {
            guard asksFirst, !isThere else { return }
            let receipt = GigScopeEndpoints.reservationReceipt(gigId: gigId, bidId: bidId)
            isThere = await (try? APIClient.shared.request(receipt, as: GigReservationReceiptResponse.self)) != nil
        }
    }
}

private struct ReservationReceiptSheet: View {
    let gigId: String
    let bidId: String
    let about: String?
    let onClose: () -> Void
    @State private var receipt: GigReservationReceipt?
    @State private var unread: String?

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Reservation", onClose: onClose)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    if let receipt {
                        if let about { DealHeading(text: about) }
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
