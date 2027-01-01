//
//  CrewDayOfferPreview.swift
//  Pantopus
//
//  The offer as every home will read it, before anyone can open it, and apart from it what the crew keeps of each price.
//

import SwiftUI

struct CrewDayOfferPreview: View {
    struct Price: Hashable {
        let label: String
        let cents: Int?
        /// Neither a price nor a private quote yet: only the form has one, and the server takes none.
        var needsPrice = false
    }

    struct Offer: Equatable {
        var serviceLabel = ""
        var place = ""
        var when = ""
        var isGuaranteed = true
        var minHomes = 0
        var publicCondition: String?
        var decideBy: String?
        var included: [String] = []
        var excluded: [String] = []
        var prepNote = ""
        var outsideOnly = false
        var prices: [Price] = []
        var taxRateBp = 0
        /// Pantopus's percent of a price before tax; nil where the reader doesn't see the money.
        var feePct: Double?
        var rain: String?
        var foundBy: String?
    }

    let offer: Offer

    /// What the crew keeps of a total from a customer Pantopus brought, as the server takes its fee: a percent of the price
    /// before tax, rounded down. One the crew had before costs another rate and the card's fee, which only the server knows.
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
                title: offer.isGuaranteed ? "The crew is coming" : offer.publicCondition ?? "Goes ahead with \(offer.minHomes) homes",
                words: offer.isGuaranteed ? "Every booking is guaranteed, even if no one else joins."
                    : "If it falls short\(offer.decideBy.map { " by \($0)" } ?? ""), nobody pays."
            )
            CrewDayRows(rows: offer.prices.map { price in
                .init(
                    label: price.label,
                    value: price.cents.map(CrewDayMoney.text) ?? (price.needsPrice ? "No price yet" : "Private quote")
                )
            })
            if offer.rain != nil || offer.foundBy != nil {
                CrewDayRows(rows: [("Rain date", offer.rain), ("Who can find it", offer.foundBy)].compactMap { label, value in
                    value.map { .init(label: label, value: $0) }
                })
            }
            CrewDayChecks(items: offer.included)
            if !offer.excluded.isEmpty { CrewDayLabelled(label: "Extra:", text: offer.excluded.joined(separator: ". ") + ".") }
            if !offer.prepNote.isEmpty { CrewDayLabelled(label: "Before the visit:", text: offer.prepNote) }
            if offer.outsideOnly { CrewDayWords(text: "Outside only. Homes don't need to be there.", isQuiet: true) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.preview")
    }
}

/// What the crew keeps of each listed price. Never part of what homes see.
struct CrewDayKeeps: View {
    let offer: CrewDayOfferPreview.Offer

    var body: some View {
        if let feePct = offer.feePct, offer.prices.contains(where: { $0.cents != nil }) {
            CrewDayRows(rows: offer.prices.compactMap { price in
                price.cents.map { cents in
                    .init(
                        label: price.label,
                        value: "You keep \(CrewDayMoney.text(CrewDayOfferPreview.keeps(cents, taxBp: offer.taxRateBp, feePct: feePct)))",
                        under: "of \(CrewDayMoney.text(cents)), from a customer new to you"
                    )
                }
            })
            .accessibilityIdentifier("crewDay.keeps")
        }
    }
}

extension CrewDayOfferPreview.Offer {
    /// A saved day's.
    init(_ day: CrewDayDetailDTO) {
        self.init(
            serviceLabel: day.offer.serviceLabel,
            place: "\(day.offer.streetLabel), \(day.offer.city)",
            when: "\(day.offer.dateText), \(day.offer.windowText)",
            isGuaranteed: day.form.commitment == "guaranteed",
            minHomes: day.publicMinimum ?? 0,
            publicCondition: day.publicMinimum == nil ? day.publicCondition : nil,
            decideBy: day.offer.decideByText,
            included: day.offer.included,
            excluded: day.offer.excluded,
            prepNote: day.offer.prepNote ?? "",
            outsideOnly: day.offer.outsideOnly,
            prices: day.offer.priceOptions.map { .init(label: $0.label, cents: $0.needsLook ? nil : $0.priceCents) }
                + day.offer.addOns.map { .init(label: "Extra: \($0.label)", cents: $0.needsLook ? nil : $0.priceCents) },
            taxRateBp: day.form.taxRateBp,
            feePct: day.money.flatMap { $0.feePct > 0 ? $0.feePct : nil },
            rain: day.offer.rainDate.map { "\($0.dateText), \($0.windowText)" },
            foundBy: day.discoverable ? "The link, and homes nearby" : "Only the link"
        )
    }
}

extension CrewDayOfferPreview.Price {
    /// A price as it stands on the form.
    init(typed: CrewDayPriceInput, before: String) {
        label = before + typed.label
        cents = typed.needsLook ? nil : typed.priceCents
        needsPrice = !typed.needsLook && typed.priceCents == nil
    }
}
