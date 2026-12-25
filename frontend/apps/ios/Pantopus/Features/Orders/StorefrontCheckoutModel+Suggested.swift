//
//  StorefrontCheckoutModel+Suggested.swift
//  Pantopus
//
//  A bag Pantopus suggested, at its checkout (contract 14, section 5): the price it was shown with, what the server says
//  when that changed, and until when the order can be canceled. Any other bag has none of it.
//

import Foundation

extension StorefrontCheckoutModel {
    /// The price Pantopus showed for this bag; never beside only a part of it.
    var seenCents: Int? {
        bag?.wayIn == StorefrontWayIn.suggested && linesNotHere.isEmpty ? bag?.seenCents : nil
    }

    /// A bag Pantopus suggested costs something else than what it was shown with, and until when it can be canceled. Both
    /// only while the bag is that one.
    var changed: StorefrontPreviewDTO.Changed? {
        seenCents == nil ? nil : preview?.changed
    }

    var cancelLine: String? {
        bag?.wayIn == StorefrontWayIn.suggested ? preview?.cancelLine : nil
    }
}
