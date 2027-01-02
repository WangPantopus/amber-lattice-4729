//
//  HoldReceiptSheet.swift
//  Pantopus
//
//  "See permission and receipt" (`docs/product/deal-agent/13-spending-rules.md`, section 11): what the buyer allowed, in the words they
//  saw, what the seller had confirmed, and what happened, each with its time. Only the buyer can read it.
//

import SwiftUI

/// "Cancel free until 2:30 PM", first on the page of something that Pantopus reserved by itself: the clock runs even if no alert came.
struct HoldFreeUntil: View {
    let offer: ListingOfferDTO

    private var end: Date? {
        guard offer.receipt != nil, let now = offer.reservation?.now, now.state == "held" else { return nil }
        return DealTimes.date(now.cancel?.freeUntil)
    }

    var body: some View {
        if let end {
            TimelineView(.everyMinute) { moment in
                if moment.date < end {
                    DealCard(
                        title: "Cancel free until \(DealTimes.hour(end, zone: offer.itemZone))",
                        line: "You haven\u{2019}t been charged. After that you can still cancel until the handover, with a reason.",
                        tone: .info,
                        identifier: "hold.freeUntil"
                    )
                }
            }
        }
    }
}

private extension ListingOfferDTO {
    /// The clock where the item is, as in everything else that is said about it.
    var itemZone: TimeZone {
        view?.terms?.window?.zone.flatMap(TimeZone.init(identifier:)) ?? .current
    }
}

/// The way to it, wherever the buyer's own purchase stands. Nothing where no hold was placed by Pantopus.
struct HoldReceiptRow: View {
    let offer: ListingOfferDTO
    @State private var isOpen = false

    var body: some View {
        if let receipt = offer.receipt {
            HandoverRow(title: receipt.label, rests: false, identifier: "hold.receipt") { isOpen = true }
                .sheet(isPresented: $isOpen) { HoldReceiptSheet(about: .init(offer)) { isOpen = false } }
        }
    }
}

struct HoldReceiptSheet: View {
    /// What the page that opens it knows, and the receipt doesn't say.
    struct About {
        let id: String
        var isHeld = false
        var isPaid = false
        /// "With this one" only while it counts.
        var counts = false
        var zone = TimeZone.current

        /// A thing's.
        init(_ offer: ListingOfferDTO) {
            id = offer.id
            (isHeld, isPaid) = (offer.isCardHeld, offer.badge?.key == "paid")
            (counts, zone) = (offer.receipt?.month != nil, offer.itemZone)
        }

        /// A task's: only its bid is known, and the receipt says the rest.
        init(bidId: String, zone: TimeZone) {
            id = bidId
            self.zone = zone
        }
    }

    private enum Stage {
        case reading, unread(String), ready(HoldReceipt)
    }

    let about: About
    let onClose: () -> Void
    @State private var stage = Stage.reading

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Permission and receipt", onClose: onClose)
            ScrollView {
                Group {
                    switch stage {
                    case .reading: DealSkeleton(rows: 5)
                    case let .unread(words): DealUnread(words: words) { await read() }.padding(.top, Spacing.s10)
                    case let .ready(receipt): content(receipt)
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s1)
                .padding(.bottom, Spacing.s8)
            }
        }
        .background(Theme.Color.appBg)
        .task { await read() }
        .closesOnEscape(perform: onClose)
        .cardIdealHeight(760)
        .presentationDetentsFittingContentOnIPad([.large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("hold.receipt.sheet")
    }

    private func read() async {
        stage = .reading
        do {
            stage = try await .ready(APIClient.shared.request(DealEndpoints.holdReceipt(offerId: about.id)))
        } catch {
            guard !Task.isCancelled else { return }
            stage = .unread(DealWords.reading(error))
        }
    }

    private func content(_ receipt: HoldReceipt) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let title = receipt.title { DealHeading(text: title) }
            if receipt.isTask { DealBadgeLabel(badge: receipt.badge) }
            DealRowGroup(rows: rows(receipt), identifier: "hold.receipt.rows")
            DealOverline(text: "What you allowed")
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text(receipt.allowed.text.dotsStay)
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appText)
                Text(proof(receipt.allowed).dotsStay)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .dealBox()
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("hold.receipt.allowed")
            if !receipt.confirmed.isEmpty {
                DealOverline(text: receipt.headings?.confirmed ?? "What it had to be")
                DealMarkedList(lines: receipt.confirmed.map(\.label), isNo: false)
            }
            DealOverline(text: "What happened")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(Array(receipt.happened.enumerated()), id: \.offset) { index, step in
                    if index > 0 { PlaceRowDivider() }
                    DealRow(label: step.text, value: step.when, identifier: "hold.receipt.step")
                }
            }
        }
    }

    /// "Allowed Tue at 2 PM · By your face · Visa ending in 4242".
    private func proof(_ allowed: HoldReceipt.Allowed) -> String {
        ["Allowed \(allowed.given)", allowed.verified, allowed.card].compactMap(\.self).joined(separator: " · ")
    }

    /// Money that is only held, or was let go, never reads as paid.
    private func rows(_ receipt: HoldReceipt) -> [DealRowDTO] {
        // A task's month is there for as long as something is held or was charged for it, and a charge ends the hold.
        let isHeld = receipt.isTask ? receipt.month != nil && receipt.cardUntil != nil : about.isHeld
        let ofThing = isHeld ? "Held, not charged" : about.isPaid ? "Paid" : "Agreed total"
        let price = receipt.isTask ? receipt.headings?.price ?? "Price" : ofThing
        var rows = [DealRowDTO(label: price, value: receipt.price)]
        if let parts = receipt.parts { rows.append(DealRowDTO(label: "Item + delivery", value: parts)) }
        // Let go, the link to this page has no month any more.
        if about.counts || receipt.isTask, let month = receipt.month { rows.append(DealRowDTO(label: month.line, value: month.text)) }
        guard isHeld else { return rows }
        let free = receipt.isTask ? "Canceling the task is free until" : "Free to cancel until"
        for (label, time) in [(free, receipt.freeUntil), ("The bank holds it until", receipt.cardUntil)] {
            guard let date = DealTimes.date(time), !receipt.isTask || date > .now else { continue }
            rows.append(DealRowDTO(label: label, value: DealTimes.moment(date, zone: about.zone)))
        }
        return rows
    }
}
