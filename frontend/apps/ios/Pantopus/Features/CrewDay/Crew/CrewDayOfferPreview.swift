//
//  CrewDayOfferPreview.swift
//  Pantopus
//
//  The offer as every home will read it, before anyone can open it, with what the crew keeps of each price.
//

import SwiftUI

struct CrewDayOfferPreview: View {
    struct Price: Hashable {
        let label: String
        let cents: Int?
    }

    struct Offer: Equatable {
        var serviceLabel = ""
        var place = ""
        var when = ""
        var isGuaranteed = true
        var minHomes = 0
        var decideBy: String?
        var included: [String] = []
        var excluded: [String] = []
        var prepNote = ""
        var outsideOnly = false
        var prices: [Price] = []
        var taxRateBp = 0
        /// Pantopus's percent of a price before tax; nil where the reader doesn't see the money.
        var feePct: Double?
    }

    let offer: Offer

    /// What the crew keeps of a total, as the server takes its fee: a percent of the price before tax, rounded down.
    static func keeps(_ total: Int, taxBp: Int, feePct: Double) -> Int {
        let net = taxBp > 0 ? (Double(total) * 10000 / Double(10000 + taxBp)).rounded() : Double(total)
        return total - Int((net * feePct / 100).rounded(.down))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                CrewDayWords(text: offer.place, isQuiet: true)
                Text(offer.serviceLabel)
                    .scaledFont(20, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                CrewDayWhen(text: offer.when)
            }
            CrewDayStateCard(
                tone: offer.isGuaranteed ? "good" : "info",
                title: offer.isGuaranteed ? "The crew is coming" : "Goes ahead with \(offer.minHomes) homes",
                words: offer.isGuaranteed ? "Every booking is guaranteed, even if no one else joins."
                    : "If it falls short\(offer.decideBy.map { " by \($0)" } ?? ""), nobody pays."
            )
            CrewDayRows(rows: offer.prices.map { price in
                .init(
                    label: price.label,
                    value: price.cents.map(CrewDayMoney.text) ?? "Private quote",
                    under: price.cents.flatMap { cents in
                        offer.feePct.map { "You keep \(CrewDayMoney.text(Self.keeps(cents, taxBp: offer.taxRateBp, feePct: $0)))" }
                    }
                )
            })
            CrewDayChecks(items: offer.included)
            if !offer.excluded.isEmpty { CrewDayLabelled(label: "Extra:", text: offer.excluded.joined(separator: ". ") + ".") }
            if !offer.prepNote.isEmpty { CrewDayLabelled(label: "Before the visit:", text: offer.prepNote) }
            if offer.outsideOnly { CrewDayWords(text: "Outside only. Homes don't need to be there.", isQuiet: true) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.preview")
    }
}

extension CrewDayOfferPreview.Offer {
    /// A saved day's.
    init(_ day: CrewDayDetailDTO) {
        self.init(
            serviceLabel: day.offer.serviceLabel,
            place: "\(day.offer.streetLabel), \(day.offer.city)",
            when: "\(day.offer.dateText), \(day.offer.windowText)",
            isGuaranteed: day.form.commitment != "conditional",
            minHomes: day.offer.minHomes ?? 0,
            decideBy: day.offer.decideByText,
            included: day.offer.included,
            excluded: day.offer.excluded,
            prepNote: day.offer.prepNote ?? "",
            outsideOnly: day.offer.outsideOnly,
            prices: day.offer.priceOptions.map { .init(label: $0.label, cents: $0.needsLook ? nil : $0.priceCents) }
                + day.offer.addOns.map { .init(label: "Extra: \($0.label)", cents: $0.needsLook ? nil : $0.priceCents) },
            taxRateBp: day.form.taxRateBp,
            feePct: day.money?.feePct
        )
    }
}
