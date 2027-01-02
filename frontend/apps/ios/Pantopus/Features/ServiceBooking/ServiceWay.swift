//
//  ServiceWay.swift
//  Pantopus
//
//  What a customer can do with one service, as this app opens it: book it, walk in, ask for an estimate, call, or the
//  business's own website. The words are the server's.
//

import Foundation

/// One of a service's ways.
public struct ServiceWay: Sendable, Hashable, Identifiable {
    public enum Action: Sendable, Hashable {
        case book(BusinessServiceBooking)
        /// Shows the address and hours of these places; nothing is sent.
        case walkIn(places: [String])
        case estimate
        case call(URL)
        case website(URL)
    }

    public let key: String
    public let label: String
    public let detail: String?
    public let action: Action

    public var id: String {
        key
    }

    /// Booking it, at once or once the business says yes: the main button.
    var isBooking: Bool {
        if case .book = action { return true }
        return false
    }

    /// It opens outside Pantopus.
    var leavesPantopus: Bool {
        if case .website = action { return true }
        return false
    }

    /// Nil for a way this build doesn't know or can't open. `booking`: where this app books the service, if it can.
    /// `places`: the locations whose address is at hand.
    init?(_ way: ServiceWayDTO, booking: BusinessServiceBooking?, places: Set<String>) {
        guard let action = Self.action(way, booking: booking, places: places) else { return nil }
        self.action = action
        key = way.key
        label = way.label
        detail = way.detail.flatMap { $0.isEmpty ? nil : $0 }
    }

    private static func action(_ way: ServiceWayDTO, booking: BusinessServiceBooking?, places: Set<String>) -> Action? {
        switch way.key {
        case "book", "request_time":
            return booking.map(Action.book)
        case "walk_in":
            let open = way.locationIds.filter(places.contains)
            return open.isEmpty ? nil : .walkIn(places: open)
        case "estimate":
            return .estimate
        case "call":
            return way.phone.flatMap(BusinessMapOpen.call).map(Action.call)
        case "provider_page":
            return ExternalLink.webURL(way.url).map(Action.website)
        default:
            return nil
        }
    }

    static func list(_ ways: [ServiceWayDTO], booking: BusinessServiceBooking?, places: Set<String>) -> [ServiceWay] {
        ways.compactMap { ServiceWay($0, booking: booking, places: places) }
    }
}

/// A booking link that can't be used now, and what else its business offers for the service.
struct OtherWays: Hashable {
    let service: String
    let itemId: String?
    let businessId: String?
    let businessName: String
    let username: String
    let ways: [ServiceWay]
    let places: [BusinessOtherLocation]

    /// Nil when this build can open none of them: the link then reads as it always has.
    @MainActor
    init?(_ answer: OtherWaysDTO) {
        let shown = Set(answer.places.locations.map(\.id))
        ways = ServiceWay.list(answer.ways, booking: nil, places: shown)
        guard !ways.isEmpty else { return nil }
        service = answer.service
        itemId = answer.itemId
        businessId = answer.business.id
        username = answer.business.username
        businessName = answer.business.name.flatMap { $0.isEmpty ? nil : $0 } ?? "@\(answer.business.username)"
        // The page's own words for a place and its hours.
        places = BusinessProfileViewModel(businessId: answer.business.username, countsView: false).places(answer.places, now: Date())
    }
}

/// Where somebody can walk in, for its sheet.
struct WalkInVisit: Hashable, Identifiable {
    let service: String
    let business: String
    let places: [BusinessOtherLocation]

    var id: String {
        service + places.map(\.id).joined()
    }

    init(service: String, business: String, ids: [String], among places: [BusinessOtherLocation]) {
        self.service = service
        self.business = business
        self.places = places.filter { ids.contains($0.id) }
    }
}
