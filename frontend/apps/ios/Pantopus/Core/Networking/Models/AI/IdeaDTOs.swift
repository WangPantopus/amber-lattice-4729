//
//  IdeaDTOs.swift
//  Pantopus
//
//  One idea at a time (`docs/product/autopilot-v2/11-finding-things-contract.md`, section 4). The server picks it and
//  writes every word; the app shows them. `POST /api/ideas`; route `backend/routes/ideas.js`.
//

import Foundation

/// The four choices, and the card on Around you.
public enum IdeaWant: String, Codable, Sendable, Hashable, CaseIterable {
    case eat
    case `do`
    case done
    case friends
    case around
    /// One order to look at (contract 14); never one of the four.
    case order
}

/// Where the person is, for this answer only: held in memory, sent in the body and never in an address, never kept.
/// It has no description of its own words, so no log line or crash report can carry it.
public enum IdeaPlace: Encodable, Sendable, Hashable, CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {
    case point(latitude: Double, longitude: Double)
    case typed(String)
    case picked(String)

    /// Rounded to three decimals, about 100 meters, before anything else sees it.
    public static func rounded(latitude: Double, longitude: Double) -> IdeaPlace {
        .point(latitude: (latitude * 1000).rounded() / 1000, longitude: (longitude * 1000).rounded() / 1000)
    }

    public var description: String {
        "a place"
    }

    public var debugDescription: String {
        description
    }

    public var customMirror: Mirror {
        Mirror(self, children: [])
    }

    private enum CodingKeys: String, CodingKey {
        case kind, latitude, longitude, text, id
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case let .point(latitude, longitude):
            try container.encode("point", forKey: .kind)
            try container.encode(latitude, forKey: .latitude)
            try container.encode(longitude, forKey: .longitude)
        case let .typed(text):
            try container.encode("typed", forKey: .kind)
            try container.encode(text, forKey: .text)
        case let .picked(id):
            try container.encode("picked", forKey: .kind)
            try container.encode(id, forKey: .id)
        }
    }
}

public struct IdeaRequest: Encodable, Sendable {
    public let want: IdeaWant
    public let place: IdeaPlace?
    /// The ideas shown already, at most 20: "Another idea" is the same question with one more.
    public let shown: [String]
    public let opens: [String]
    /// For an order only.
    public var asked: IdeaOrderAskDTO?

    private enum CodingKeys: String, CodingKey {
        case want, shown, opens
        case place = "where"
        case deviceTimeZone = "device_time_zone"
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(want, forKey: .want)
        try container.encodeIfPresent(place, forKey: .place)
        try container.encode(Array(shown.suffix(20)), forKey: .shown)
        try container.encode(opens, forKey: .opens)
        try container.encode(TimeZone.current.identifier, forKey: .deviceTimeZone)
        try asked?.encode(to: encoder)
    }
}

/// A button. One whose `kind` this build doesn't know is left out.
public struct IdeaActionDTO: Decodable, Sendable, Hashable {
    public enum Kind: String, Sendable {
        case directions, open, web, ask, change
        /// The shop's checkout with the bag filled, or the dish that needs a choice first.
        case checkout, choose
        /// "Order from them": the shop's own order page, at the place the card is about.
        case orderFrom = "order_from"
        case orderInstead = "order_instead"
        case useLocation = "use_location"
        case typePlace = "type_place"
        case startPlan = "start_plan"
        case signIn = "sign_in"
        case tryAgain = "try_again"
    }

    public let kind: String
    public let label: String
    public let style: String?
    /// The destination, and only that.
    public let name: String?
    public let address: String?
    public let latitude: Double?
    public let longitude: Double?
    public let link: String?
    public let url: String?
    /// The words to put in Ask Pantopus's box, not sent.
    public let text: String?

    public var known: Kind? {
        Kind(rawValue: kind)
    }

    /// One of the app's own: a button of "Where are you?".
    init(kind: Kind, label: String, style: String?, name: String? = nil, latitude: Double? = nil, longitude: Double? = nil) {
        self.kind = kind.rawValue
        self.label = label
        self.style = style
        self.name = name
        self.latitude = latitude
        self.longitude = longitude
        address = nil
        link = nil
        url = nil
        text = nil
    }
}

public struct IdeaDTO: Decodable, Sendable, Hashable, Identifiable {
    /// Where its facts come from: always shown, `credit` too.
    public struct Source: Decodable, Sendable, Hashable {
        public let line: String?
        public let credit: String?
        public let url: String?
    }

    public let id: String
    public let kind: String
    public let look: String
    public let title: String
    public let line: String?
    public let facts: [String]?
    public let source: Source?
    public let startsAt: String?
    /// From then on it isn't true any more.
    public let hideAfter: String?
    public let link: String?
    public let actions: [IdeaActionDTO]?
    /// For `kind: "order"`.
    public let order: IdeaOrderDTO?

    private enum CodingKeys: String, CodingKey {
        case id, kind, look, title, line, facts, source, link, actions, order
        case startsAt = "starts_at"
        case hideAfter = "hide_after"
    }
}

public struct IdeaAnswerDTO: Decodable, Sendable, Hashable {
    public struct Near: Decodable, Sendable, Hashable {
        public let label: String
        public let basis: String?
    }

    public struct Message: Decodable, Sendable, Hashable {
        public let title: String
        public let line: String?
        public let note: String?
    }

    public struct Town: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let label: String
    }

    public let asOf: String?
    public let want: String?
    public let state: String
    public let heading: String?
    public let near: Near?
    public let idea: IdeaDTO?
    public let another: Bool?
    public let message: Message?
    public let nearest: IdeaDTO?
    public let places: [Town]?
    /// Under them: "Not here? Type the state too, or a ZIP code."
    public let placesLine: String?
    public let actions: [IdeaActionDTO]?
    public let asked: IdeaOrderAskDTO?
    /// With `ask`: no page, Ask Pantopus opens at once with `message` above its empty box.
    public let atOnce: Bool?

    private enum CodingKeys: String, CodingKey {
        case want, state, heading, near, idea, another, message, nearest, places, actions, asked
        case asOf = "as_of"
        case atOnce = "at_once"
        case placesLine = "places_line"
    }

    /// The app's own question, and an answer with nothing more to offer.
    init(
        state: String,
        want: String?,
        heading: String?,
        near: Near? = nil,
        idea: IdeaDTO? = nil,
        message: Message? = nil,
        actions: [IdeaActionDTO]? = nil,
        asked: IdeaOrderAskDTO? = nil
    ) {
        self.state = state
        self.want = want
        self.heading = heading
        self.near = near
        self.idea = idea
        self.message = message
        self.actions = actions
        self.asked = asked
        asOf = nil
        another = false
        nearest = nil
        places = nil
        placesLine = nil
        atOnce = nil
    }
}
