//
//  StorefrontCheckoutModel+Where.swift
//  Pantopus
//
//  Where the order is picked up: the location the buyer chose, else the first that has everything in the bag. What the
//  chosen one doesn't have is said on its line, and is left out of the price until it goes or another is chosen.
//

import Foundation

extension StorefrontCheckoutModel {
    var pickupPlace: Storefront.Place? {
        guard let bag else { return places.first }
        return places.first { $0.id == bag.locationId }
            ?? places.first { place in bag.lines.allSatisfy { isSold($0.itemId, at: place) } }
            ?? places.first
    }

    /// Where to come there, as the server just said it. While it hasn't answered for a location that was just chosen, the page's words
    /// for it.
    var comeTo: String? {
        let isUnanswered = isPricing || pricingFailed != nil
        let words = isUnanswered ? pickupPlace?.words.map(\.pickup) ?? preview?.pickupInstructions : preview?.pickupInstructions
        return words?.isEmpty == false ? words : nil
    }

    /// Who is closed: the location, where the business has others that may be open.
    var pickupPlaceName: String {
        places.count > 1 ? pickupPlace?.name ?? businessName : businessName
    }

    /// Sent only by a business with several; otherwise the server uses its one. A single one that isn't the main location is named too: the
    /// server would take that, somebody's home for one, and the bag shows the other.
    var pickupPlaceId: String? {
        places.count > 1 || pickupPlace?.isMain == false ? pickupPlace?.id : bag?.locationId
    }

    /// What is in the bag and isn't sold where it would be picked up.
    var linesNotHere: [StorefrontBagLine] {
        bag?.lines.filter { !isSold($0.itemId, at: pickupPlace) } ?? []
    }

    /// "Not sold here. Only at Bakery, Camas."
    func notHereWords(_ line: StorefrontBagLine) -> String? {
        guard !isSold(line.itemId, at: pickupPlace) else { return nil }
        return "Not sold here. \(SoldAt.words(soldAt[line.itemId], of: places) ?? "Another location has it")."
    }

    func isSold(_ itemId: String, at place: Storefront.Place?) -> Bool {
        guard let place, let at = soldAt[itemId] else { return true }
        return at.contains(place.id)
    }
}
