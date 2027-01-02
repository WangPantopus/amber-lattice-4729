//
//  StorefrontCheckoutTarget.swift
//  Pantopus
//
//  What opens the bag of a business (`StorefrontCheckoutSheet`).
//

import Foundation

/// What opens the bag of a business.
struct StorefrontCheckoutTarget: Identifiable, Hashable {
    let businessId: String
    let businessName: String
    var places: [Storefront.Place] = []
    var openNow: [String: Bool] = [:]
    /// The locations of each item that isn't sold at all of them.
    var soldAt: [String: [String]] = [:]
    var takesCards = true
    var takesSchedule = false
    /// The items that are offered as a batch.
    var batches: [String: ItemBatchDTO] = [:]
    /// Where to park, while the shop brings orders out to the car.
    var parkAt: String?
    /// The pickup time a link asked for.
    var pickupAt: Date?
    /// What of a suggestion couldn't go in the bag.
    var missing: String?

    var id: String {
        businessId
    }
}

extension StorefrontCheckoutTarget {
    /// The bag at the business whose page this is; nil while it takes no orders.
    /// `menu`: the page's, with things from further down it.
    init?(_ page: BusinessProfileContent, menu: Storefront? = nil, pickupAt: Date? = nil) {
        guard let storefront = menu ?? page.storefront else { return nil }
        self.init(
            businessId: page.businessId,
            businessName: page.header.displayName,
            places: storefront.places,
            openNow: storefront.openNow,
            soldAt: Dictionary(storefront.items.compactMap { item in item.soldAt.map { (item.id, $0) } }) { first, _ in first },
            takesCards: storefront.commerce.prepaidAvailable,
            takesSchedule: storefront.takesSchedule,
            batches: Dictionary(storefront.items.compactMap { item in item.batch.map { (item.id, $0) } }) { first, _ in first },
            parkAt: storefront.commerce.carParkAt,
            pickupAt: pickupAt
        )
    }
}
