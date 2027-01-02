//
//  CrewDayFormModel+Worth.swift
//  Pantopus
//
//  What a price is compared with: the crew's word that a catalog service is the same work, and its minutes for one trip.
//  The server works everything out.
//

import Foundation

extension CrewDayFormModel.Draft {
    var trip: CrewDayTrip {
        get { CrewDayTrip(driveMinutes: Self.minutes(drive), setupMinutes: Self.minutes(setup)) }
        set {
            drive = newValue.driveMinutes.map(String.init) ?? ""
            setup = newValue.setupMinutes.map(String.init) ?? ""
        }
    }

    private static func minutes(_ typed: String) -> Int? {
        Int(typed).map { min(240, $0) }
    }
}

extension CrewDayFormModel {
    func keeps(_ cents: Int) -> Int? {
        list.map { CrewDayOfferPreview.keeps(cents, taxBp: taxRateBp ?? 0, feePct: $0.feePct) }
    }

    /// The prices as they are sent: a tax that was said here goes for all of them, and so do the trip's minutes.
    var sentPrices: [CrewDayPriceInput] {
        let trip = draft.trip
        return currentPrices.map { price in
            var price = price
            guard price.isCompared else { return price }
            if case let .said(cents, tax) = price.sameWork {
                price.sameWork = .said(priceCents: cents, tax: draft.isNotTaxed ? "none" : tax == "none" ? nil : tax)
            }
            if !trip.isEmpty { price.trip = .some(trip) } else if !original.trip.isEmpty { price.trip = .some(nil) }
            return price
        }
    }

    /// The crew said "the same work" of a price, and not yet whether tax is in it.
    var hasUnsaidCatalogTax: Bool {
        sentPrices.contains { price in
            guard price.isCompared, case let .said(_, tax) = price.sameWork else { return false }
            return tax == nil
        }
    }

    /// Only what counts for it: a changed street or note asks for nothing again. Nil without a price to compare.
    var worthAsked: CrewDayWorthItBody? {
        let prices = sentPrices.filter { $0.isCompared && $0.priceCents != nil }.map { price in
            var price = price
            // What stands from before counts as said: nothing is kept of this.
            if price.sameWork == .unsaid, let tax = price.usual?.tax {
                price.sameWork = .said(priceCents: price.priceCents ?? 0, tax: tax)
            }
            return price
        }
        guard !prices.isEmpty else { return nil }
        let all = fields
        var asked = CrewDayFormBody.Fields()
        asked.service = all.service
        asked.taxRateBp = all.taxRateBp
        asked.notTaxed = draft.isNotTaxed
        asked.commitment = all.commitment
        asked.minHomes = all.minHomes
        asked.capacity = all.capacity
        asked.minutesPerHome = all.minutesPerHome
        asked.priceOptions = prices
        return CrewDayWorthItBody(fields: asked, crewDayId: editing)
    }
}

/// The form as it stands, for `POST /business/:id/worth`.
struct CrewDayWorthItBody: Encodable, Hashable {
    let fields: CrewDayFormBody.Fields
    /// A day that exists, for who reserved already.
    let crewDayId: String?

    private enum CodingKeys: String, CodingKey {
        case crewDayId = "crew_day_id"
    }

    func encode(to encoder: any Encoder) throws {
        try fields.encode(to: encoder)
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(crewDayId, forKey: .crewDayId)
    }
}
