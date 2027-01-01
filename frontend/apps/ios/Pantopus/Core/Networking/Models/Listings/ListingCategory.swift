//
//  ListingCategory.swift
//  Pantopus
//
//  What a listing is filed under: the backend's LISTING_CATEGORIES
//  (`backend/constants/marketplace.js`), in the order and with the names of the
//  marketplace contract (`frontend/packages/ui-utils/src/marketplace-contract.ts`).
//

import Foundation

public enum ListingCategory: String, CaseIterable, Sendable, Hashable {
    case furniture
    case electronics
    case clothing
    case kidsBaby = "kids_baby"
    case tools
    case homeGarden = "home_garden"
    case sportsOutdoors = "sports_outdoors"
    case vehicles
    case booksMedia = "books_media"
    case collectibles
    case appliances
    case freeStuff = "free_stuff"
    case foodBakedGoods = "food_baked_goods"
    case plantsGarden = "plants_garden"
    case petSupplies = "pet_supplies"
    case artsCrafts = "arts_crafts"
    case ticketsEvents = "tickets_events"
    case other

    public var label: String {
        Self.labels[self] ?? rawValue
    }

    private static let labels: [ListingCategory: String] = [
        .furniture: "Furniture",
        .electronics: "Electronics",
        .clothing: "Clothing",
        .kidsBaby: "Kids & Baby",
        .tools: "Tools",
        .homeGarden: "Home & Garden",
        .sportsOutdoors: "Sports & Outdoors",
        .vehicles: "Vehicles",
        .booksMedia: "Books & Media",
        .collectibles: "Collectibles",
        .appliances: "Appliances",
        .freeStuff: "Free Stuff",
        .foodBakedGoods: "Food & Baked Goods",
        .plantsGarden: "Plants & Garden",
        .petSupplies: "Pet Supplies",
        .artsCrafts: "Arts & Crafts",
        .ticketsEvents: "Tickets & Events",
        .other: "Other"
    ]
}

/// The day food is best by: the server's `best_by_date`, a calendar day ("2026-12-27") with no time or zone, so it is
/// read and written in the phone's own calendar.
public enum ListingBestByDay {
    private static var formatter: DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }

    public static func day(from date: Date) -> String {
        formatter.string(from: date)
    }

    public static func date(from day: String?) -> Date? {
        day.flatMap { formatter.date(from: String($0.prefix(10))) }
    }

    /// "Dec 27, 2026"
    public static func label(_ day: String?) -> String? {
        date(from: day)?.formatted(date: .abbreviated, time: .omitted)
    }
}
