//
//  TasksMapViewModel+Projection.swift
//  Pantopus
//
//  A task from the server → a pin and its card, and what one question to
//  the server asks and answers.
//

import Foundation

extension TasksMapViewModel {
    /// `GigDTO` → pin↔card `TaskMapItem`. Drops gigs without coordinates —
    /// they can't be placed on the map. Distance is computed client-side
    /// from the anchor because `in-bounds` doesn't project `distance_miles`.
    ///
    /// Pin state semantic (A11.1): the design's "confirmed" treatment
    /// (white ring) marks a *verified poster* — `creator.verified` or the
    /// `verified_resident` badge. Everyone else renders the dashed
    /// "pending" outline.
    static func project(_ gig: GigDTO, anchor: MapAnchor) -> TaskMapItem? {
        let lat = gig.latitude ?? gig.approxLocation?.latitude
        let lon = gig.longitude ?? gig.approxLocation?.longitude
        guard let lat, let lon else { return nil }
        let miles = distanceMiles(fromLat: anchor.latitude, lon: anchor.longitude, toLat: lat, lon: lon)
        return TaskMapItem(
            id: gig.id,
            category: GigsCategory.from(backendKey: gig.category),
            state: gig.creator?.resolvedVerified == true ? .confirmed : .pending,
            latitude: lat,
            longitude: lon,
            title: gig.title,
            body: gig.description ?? "",
            price: priceLabel(price: gig.price, payType: gig.payType),
            distanceLabel: String(format: "%.1f mi", miles),
            bidCount: gig.bidCount ?? 0,
            priceValue: gig.price,
            scheduleType: gig.scheduleType,
            acceptedBy: gig.acceptedBy,
            createdAt: gig.createdAt
        )
    }

    private static func priceLabel(price: Double?, payType: String?) -> String {
        guard let price else { return "—" }
        let formatted = price.truncatingRemainder(dividingBy: 1) == 0
            ? "$\(Int(price))"
            : String(format: "$%.2f", price)
        switch payType {
        case "hourly": return "\(formatted)/hr"
        case "per_session": return "\(formatted)/session"
        case "per_walk": return "\(formatted)/walk"
        case "per_visit": return "\(formatted)/visit"
        default: return formatted
        }
    }

    /// Equirectangular-corrected great-circle distance in miles.
    private static func distanceMiles(fromLat: Double, lon fromLon: Double, toLat: Double, lon toLon: Double) -> Double {
        let earthRadiusMiles = 3958.8
        let dLat = (toLat - fromLat) * .pi / 180
        let dLon = (toLon - fromLon) * .pi / 180
        let a = sin(dLat / 2) * sin(dLat / 2)
            + cos(fromLat * .pi / 180) * cos(toLat * .pi / 180) * sin(dLon / 2) * sin(dLon / 2)
        return earthRadiusMiles * 2 * atan2(sqrt(a), sqrt(1 - a))
    }
}

/// One question to the server: an area and at most one category.
struct TasksMapQuestion {
    let id = UUID()
    let region: MapListHybridRegion
    let category: GigsCategory?
    /// The camera still goes to `region`.
    let movesCamera: Bool
}

/// What the loaded tasks answer.
struct TasksMapAnswer {
    /// The most tasks the server answers for one area, newest first.
    static let maxTasks = 100

    let category: GigsCategory?
    /// The server left out the older ones.
    let isFull: Bool

    func covers(_ chosen: GigsCategory?) -> Bool {
        !isFull && (category == nil || category == chosen)
    }
}
