//
//  BusinessMapListingRef.swift
//  Pantopus
//
//  Whose card the business map's sheet shows: a Pantopus business, or a listing however it was reached (a pin, a row, a
//  suggestion, a search elsewhere in the app, or a link that knows only its id).
//

import CoreLocation

/// The listing a card is for: from a pin (with its point) or from a list row (a home-based one has none).
struct BusinessMapListingRef: Equatable {
    let id: String
    let name: String
    let category: String?
    let group: String?
    let coordinate: CLLocationCoordinate2D?
    let openNow: Bool?

    init(_ listing: BusinessMapListing) {
        id = listing.id
        name = listing.name
        category = listing.category
        group = listing.group
        coordinate = CLLocationCoordinate2D(latitude: listing.lat, longitude: listing.lng)
        openNow = listing.openNow
    }

    init(_ found: BusinessMapSearchListing) {
        id = found.id
        name = found.name
        category = found.category
        group = found.group
        coordinate = found.servesArea ? nil : zip(found.lat, found.lng).map { CLLocationCoordinate2D(latitude: $0, longitude: $1) }
        openNow = found.openNow
    }

    init(suggestion: BusinessSuggestion, listingId: String) {
        id = listingId
        name = suggestion.title
        category = suggestion.category
        group = suggestion.group
        coordinate = suggestion.servesArea
            ? nil
            : zip(suggestion.lat, suggestion.lng).map { CLLocationCoordinate2D(latitude: $0, longitude: $1) }
        openNow = suggestion.openNow
    }

    /// From a link, which knows no name, and maybe not where it is; its card reads both.
    init(id: String, lat: Double?, lng: Double?) {
        self.id = id
        name = ""
        category = nil
        group = nil
        coordinate = zip(lat, lng).map { CLLocationCoordinate2D(latitude: $0, longitude: $1) }
        openNow = nil
    }

    /// As its own card has it.
    init(_ detail: BusinessListingDetail) {
        id = detail.id
        name = detail.name
        category = detail.category
        group = detail.group
        coordinate = detail.servesArea ? nil : zip(detail.lat, detail.lng).map { CLLocationCoordinate2D(latitude: $0, longitude: $1) }
        openNow = detail.openNow
    }

    /// Its pin on the map; one that serves an area has none.
    var pin: BusinessMapItem? {
        coordinate.map { point in
            .listing(BusinessMapListing(
                id: id, name: name, group: group, category: category, lat: point.latitude, lng: point.longitude, openNow: openNow
            ))
        }
    }

    /// Where it is, for the server.
    var point: BusinessMapEndpoints.ListingPoint? {
        coordinate.map { BusinessMapEndpoints.ListingPoint(lat: $0.latitude, lng: $0.longitude) }
    }

    static func == (one: Self, other: Self) -> Bool {
        one.id == other.id
    }
}

private func zip<A, B>(_ one: A?, _ other: B?) -> (A, B)? {
    guard let one, let other else { return nil }
    return (one, other)
}

extension BusinessMapOpening {
    /// The place it opens on: the map is at its pin, with its card up, from the first frame.
    var listing: BusinessMapListingRef? {
        switch self {
        case let .place(found, _): BusinessMapListingRef(found)
        case let .link(id, lat, lng): BusinessMapListingRef(id: id, lat: lat, lng: lng)
        case .nearby: nil
        }
    }
}

/// Whose card the sheet shows.
enum BusinessMapCardTarget: Equatable, Identifiable {
    case business(BusinessMapMarker)
    case listing(BusinessMapListingRef)

    init(_ item: BusinessMapItem) {
        switch item {
        case let .business(marker): self = .business(marker)
        case let .listing(listing): self = .listing(BusinessMapListingRef(listing))
        }
    }

    var id: String {
        switch self {
        case let .business(marker): "business-\(marker.businessUserId)"
        case let .listing(ref): "listing-\(ref.id)"
        }
    }
}
