//
//  StorefrontCheckoutModel+Suggested.swift
//  Pantopus
//
//  A bag Pantopus suggested, at its checkout (contract 14, section 5): the price it was shown with, what the server says
//  when that changed, and until when the order can be canceled. An earlier order's bag says its own changed prices there.
//

import Foundation

extension StorefrontCheckoutModel {
    /// The price Pantopus showed for this bag; never beside only a part of it.
    var seenCents: Int? {
        bag?.wayIn == StorefrontWayIn.suggested && linesNotHere.isEmpty ? bag?.seenCents : nil
    }

    /// A bag Pantopus suggested costs something else than what it was shown with, or an earlier order than it did then, and until
    /// when a suggested one can be canceled. All only while the bag is that one.
    var changed: StorefrontBag.PriceMove? {
        seenCents == nil ? bag?.priceMove : preview?.changed.map { .init(title: $0.title, line: $0.line) }
    }

    /// Until when a suggested bag can be canceled, where the server doesn't say it beside the button for every bag.
    var cancelLine: String? {
        bag?.wayIn == StorefrontWayIn.suggested && preview?.beforeYouPay == nil ? preview?.cancelLine : nil
    }
}
