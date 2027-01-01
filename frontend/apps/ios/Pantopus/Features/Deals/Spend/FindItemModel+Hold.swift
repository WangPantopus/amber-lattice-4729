//
//  FindItemModel+Hold.swift
//  Pantopus
//
//  A buyer's third level, "Handle everything" (`docs/product/deal-agent/09-commitment-contract.md`, section 10): the search is saved as
//  one that negotiates, and what it may agree to and hold is asked for on a page of its own. Nothing is allowed by this sheet.
//

import Foundation

extension FindItemModel {
    private var handle: DealLevelDTO? {
        reader.seen?.levels?.first { $0.id == DealLevel.handle.rawValue && $0.asksForHold }
    }

    /// Such a yes is for one search, never for one that repeats.
    var canAskForHold: Bool {
        handle != nil && !repeating.isOn
    }

    var asksForHold: Bool {
        level == .handle && canAskForHold
    }

    /// "Handle everything" negotiates as well: it needs a first offer, as "Negotiate for me" does.
    var negotiates: Bool {
        level != .assist
    }

    var needsFirstOffer: Bool {
        asksForHold && terms.targetCents == nil
    }

    /// Before the button: "Next you choose how much, and which card. Nothing is held before you allow it there."
    var nextLine: String? {
        let next = asksForHold ? handle?.then?.line : nil
        guard start.isAllowed else { return next }
        return ["A change ends what you allowed.", next].compactMap(\.self).joined(separator: " ")
    }
}
