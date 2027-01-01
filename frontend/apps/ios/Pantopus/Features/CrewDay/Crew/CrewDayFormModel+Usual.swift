//
//  CrewDayFormModel+Usual.swift
//  Pantopus
//
//  A crew's usual terms for one kind of work: a new day or an offer starts from them, and they are saved only when the crew
//  says so. Days and offers already made keep their own.
//

import Foundation

extension CrewDayFormModel {
    /// What a template fills in. While it is still as it was given, another kind of work brings its own.
    struct Terms: Hashable {
        var prices: [CrewDayPriceInput]
        var addOns: [CrewDayPriceInput]
        var included: [Line]
        var excluded: [Line]
        var isOutside: Bool
        var prepNote: String
        var tax: String
        var conditions: CrewDayTripDraft
    }

    var terms: Terms {
        Terms(
            prices: draft.prices,
            addOns: draft.addOns,
            included: draft.included,
            excluded: draft.excluded,
            isOutside: draft.isOutside,
            prepNote: draft.prepNote,
            tax: draft.tax,
            conditions: draft.conditions
        )
    }

    /// The saved terms for the work on the form; nil while there are none, or the server keeps none.
    var usual: CrewDayTemplateDTO? {
        list?.templates?.first { $0.service == draft.service }
    }

    static func fill(_ draft: inout Draft, from template: CrewDayTemplateDTO, most: Int) {
        draft.prices = template.priceOptions.map(price)
        draft.addOns = template.addOns.map(price)
        draft.included = template.included.map(Line.init(text:))
        draft.excluded = template.excluded.map(Line.init(text:))
        draft.isOutside = template.outsideOnly
        draft.prepNote = template.prepNote ?? ""
        draft.tax = template.taxRateBp > 0 ? (Double(template.taxRateBp) / 100).formatted(.number.grouping(.never)) : ""
        if let capacity = template.capacity { draft.capacity = min(capacity, most) }
        if let radius = template.radiusM { draft.radius = radius }
        if let minutes = template.minutesPerHome { draft.minutesPerHome = minutes }
    }

    private static func price(_ option: CrewDayOptionDTO) -> CrewDayPriceInput {
        CrewDayPriceInput(
            label: option.label,
            priceCents: option.needsLook ? nil : option.priceCents,
            needsLook: option.needsLook,
            usualItemId: option.usualItemId
        )
    }

    /// Only the terms: nothing of the street, the date or a home.
    var usualFields: CrewDayFormBody.Fields {
        let all = fields
        var kept = CrewDayFormBody.Fields()
        // Said about one day: the next one is asked anew.
        kept.priceOptions = all.priceOptions.map { prices in
            prices.map { price in
                var price = price
                price.askAgain()
                price.trip = nil
                return price
            }
        }
        kept.addOns = all.addOns
        kept.worth = all.worth
        kept.included = all.included
        kept.excluded = all.excluded
        kept.outsideOnly = all.outsideOnly
        kept.prepNote = all.prepNote
        kept.taxRateBp = all.taxRateBp
        kept.capacity = all.capacity
        kept.radiusM = all.radiusM
        kept.minutesPerHome = .some(minutes)
        return kept
    }
}
