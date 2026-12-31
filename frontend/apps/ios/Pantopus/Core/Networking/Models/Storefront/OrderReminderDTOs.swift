//
//  OrderReminderDTOs.swift
//  Pantopus
//
//  "Remind me to order this again" (docs/product/order-again-reminder/api.md). Every request about one order answers with
//  the whole state, so a screen shows what came back and works nothing out. Dates are plain days (`YYYY-MM-DD`) where the
//  shop is.
//

import Foundation

public struct OrderReminderAnswer: Decodable, Sendable, Hashable {
    /// False: nothing of it is shown.
    public let can: Bool
    /// How the server stood when this was read; it goes back with a choice. Nil before the first one.
    public let version: String?
    /// "Pause all" is on.
    public let everythingPaused: Bool
    public let offer: Offer?
    public let reminder: OrderReminder?
    /// A skip or a resume left no date before the end.
    public let ended: Bool

    public struct Offer: Decodable, Sendable, Hashable {
        public let latestEnd: String
        /// The first date for each choice: `firstOn["14"]["5"]`, 1 being Monday.
        public let firstOn: [String: [String: String]]

        private enum CodingKeys: String, CodingKey {
            case latestEnd = "latest_end"
            case firstOn = "first_on"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case can, version, offer, reminder, ended
        case everythingPaused = "everything_paused"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        can = try c.decode(Bool.self, forKey: .can)
        version = c.lenient(String.self, forKey: .version)
        everythingPaused = c.lenient(Bool.self, forKey: .everythingPaused) ?? false
        offer = c.lenient(Offer.self, forKey: .offer)
        reminder = c.lenient(OrderReminder.self, forKey: .reminder)
        ended = c.lenient(Bool.self, forKey: .ended) ?? false
    }
}

public struct OrderReminder: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let orderId: String
    public let everyDays: Int
    /// 1 is Monday, 7 is Sunday.
    public let weekday: Int
    public let endsOn: String
    /// `on` or `paused` (this one alone).
    public let state: String
    /// Nil while it is paused.
    public let nextOn: String?
    /// The words to show.
    public let line: String
    public let nextLine: String
    /// In the person's own list only: the shop, and what that order was ("Country loaf and 2 more").
    public let shopName: String?
    public let what: String?

    public var isPaused: Bool {
        state == "paused"
    }

    private enum CodingKeys: String, CodingKey {
        case id, weekday, state, line, what
        case orderId = "order_id"
        case everyDays = "every_days"
        case endsOn = "ends_on"
        case nextOn = "next_on"
        case nextLine = "next_line"
        case shopName = "shop_name"
    }
}

/// `GET /api/orders/reorder-reminders`: the person's own, soonest first and paused ones last.
public struct OrderReminderList: Decodable, Sendable {
    public let reminders: [OrderReminder]
}

public struct OrderReminderChoice: Encodable, Sendable, Hashable {
    public let everyDays: Int
    public let weekday: Int
    public let endsOn: String
    public let version: String?

    public init(everyDays: Int, weekday: Int, endsOn: String, version: String?) {
        self.everyDays = everyDays
        self.weekday = weekday
        self.endsOn = endsOn
        self.version = version
    }

    private enum CodingKeys: String, CodingKey {
        case weekday, version
        case everyDays = "every_days"
        case endsOn = "ends_on"
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(everyDays, forKey: .everyDays)
        try c.encode(weekday, forKey: .weekday)
        try c.encode(endsOn, forKey: .endsOn)
        // `null` before the first one, and it has to be there.
        try c.encode(version, forKey: .version)
    }
}
