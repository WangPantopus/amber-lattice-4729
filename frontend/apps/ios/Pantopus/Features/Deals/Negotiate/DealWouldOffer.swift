//
//  DealWouldOffer.swift
//  Pantopus
//
//  "What I'd offer" (`docs/product/deal-agent/06-six-screens.html`, 25A): for a poster who lets Pantopus only compare, what it
//  would have sent, which it didn't. "Look at it" fills the sheet in; the poster changes it and sends it themself.
//

import SwiftUI

struct DealWouldOffer: View {
    let items: [DealPageResponse.WouldOffer]
    let gigId: String
    let onLook: (GigTalkBeginning) -> Void
    /// The one whose sheet is being filled in.
    @State private var opening: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealOverline(text: "What I\u{2019}d offer")
            ForEach(items) { item in card(item) }
            DealNote(text: "I sent nothing. You can change it before you send it yourself.")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("deal.wouldOffer")
    }

    private func card(_ item: DealPageResponse.WouldOffer) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(item.name)
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            Text(item.line)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            Button { look(item) } label: {
                Text(opening == item.id ? "Opening\u{2026}" : "Look at it")
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
            }
            .buttonStyle(.plain)
            .disabled(opening != nil)
            .accessibilityHint(item.name)
            .accessibilityIdentifier("deal.wouldOffer.look.\(item.id)")
        }
        .dealBox()
    }

    private func look(_ item: DealPageResponse.WouldOffer) {
        opening = item.id
        Task {
            // The bid it answers, and the task's own names for what is asked.
            let page: GigCompareResponse? = try? await APIClient.shared.request(GigScopeEndpoints.compare(gigId: gigId))
            opening = nil
            let bid = page?.bids.first { $0.id == item.bidId }
            if let form = item.form {
                onLook(GigTalkBeginning(gigId: gigId, bidId: item.bidId, name: item.name, what: .offer(GigOfferModel(
                    gigId: gigId,
                    about: .bid(item.bidId),
                    form: form,
                    heading: "Suggest a change to \(item.name)",
                    table: bid.map { DealRowDTO(label: "\(item.name)\u{2019}s bid", value: DealMoney.text(cents: $0.amountCents)) },
                    isPoster: true
                ))))
                return
            }
            guard let about = item.about, !about.isEmpty else { return }
            let points = about.map { id in
                bid?.propose?.canAsk?.first { $0.id == id } ?? GigTalkPoint(id: id, label: Self.name(of: id, in: bid))
            }
            onLook(GigTalkBeginning(
                gigId: gigId,
                bidId: item.bidId,
                name: item.name,
                what: .ask(points),
                price: bid.map { DealMoney.text(cents: $0.amountCents) }
            ))
        }
    }

    private static func name(of id: String, in bid: GigCompareBid?) -> String {
        switch id {
        case "time": "What time it would be"
        case "duration": "How long it takes"
        default: bid?.rows?.first { $0.key == id }?.text.replacingOccurrences(of: ": not said", with: "") ?? id
        }
    }
}
