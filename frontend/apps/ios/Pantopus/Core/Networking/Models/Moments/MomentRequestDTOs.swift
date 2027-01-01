//
//  MomentRequestDTOs.swift
//  Pantopus
//
//  What the phone sends to post a Moment (`POST /api/moments`, contract in
//  `~/pantopus-moments/coord/CONTRACT.md`): where the pin goes, and the post
//  itself. Beside `MomentsDTOs.swift`, which has no room.
//

import Foundation

// MARK: - Requests

/// Where the pin goes: a GPS fix at most five minutes old, or where a library
/// photo or video was taken (in the last 24 hours).
public struct MomentLocationBody: Encodable, Sendable, Hashable {
    public enum Source: String, Encodable, Sendable {
        /// `none`: no location (contract v3.4): connections only, no point.
        case gps, capture, none
    }

    /// A Moment with no location.
    public static let noLocation = MomentLocationBody(source: .none, latitude: 0, longitude: 0, at: Date())

    public let source: Source
    public let latitude: Double
    public let longitude: Double
    /// When the fix was taken (`gps`) or the photo or video was (`capture`).
    public let at: Date

    public init(source: Source, latitude: Double, longitude: Double, at: Date) {
        self.source = source
        self.latitude = latitude
        self.longitude = longitude
        self.at = at
    }

    private enum CodingKeys: String, CodingKey {
        case source, latitude, longitude
        case fixAt = "fix_at"
        case takenAt = "taken_at"
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(source, forKey: .source)
        guard source != .none else { return }
        try c.encode(latitude, forKey: .latitude)
        try c.encode(longitude, forKey: .longitude)
        try c.encode(MomentTime.string(at), forKey: source == .gps ? .fixAt : .takenAt)
    }
}

/// `POST /api/moments`.
public struct MomentCreateBody: Encodable, Sendable, Hashable {
    public let kind: MomentKind
    public let hours: Int
    public let audience: MomentAudience
    public let showArea: Bool
    public let caption: String?
    public let text: String?
    public let background: String?
    public let location: MomentLocationBody?
    /// One id per Post tap (a uuid): sending it again answers with the Moment
    /// that tap made, so a retry after a lost answer never posts twice.
    public var clientRequestId: String?
    /// The place name the person picked (a key from place-preview's `places`); left out for the automatic one.
    public var placeKey: String?
    /// When an album photo or video pinned where you are (its file doesn't say where) was taken (contract v3.3).
    public var takenAt: String?
    /// A venue picked in the place picker around the pin (its `osm:` id, contract v3.3): the Moment pins there.
    public var venueId: String?
    /// "Show elevation" was on (contract v3.8, `MomentHeightDTOs.swift`); left out otherwise.
    public var altitude: MomentAltitudeBody?
    /// A part of a video longer than one Moment (contract v3.11); left out for any other Moment.
    public var series: MomentSeriesDTO?
    /// The Sky (v4.0): `"place"` pins the Moment at a public place (the `venue_id`, else the one that names the spot).
    public var pin: String?
    /// The Sky (v4.0): hold the Moment until then, `1h`, `3h` or `tonight`; left out to post now.
    public var shareLater: String?
    /// The app's own camera made this photo or video just now, here (v4.1, the Live mark); left out otherwise.
    public var takenHere: Bool?
    /// "Show the weather" was on (v4.1): the server reads the weather at the pin itself; left out otherwise.
    public var showWeather: Bool?
    /// `"pen_name"`: posted under the person's made-up name (`docs/product/made-up-names/README.md`, "Moments"); left
    /// out for the person's own name.
    public var postAs: String?
    /// The Studio's stamps ("Pulse, reinvented", CONTRACT 2b): where each sits; the server fills their values. Left out
    /// when none were placed.
    public var stamps: [MomentStampPlacement]?
    /// The phone's height for an elevation stamp (CONTRACT 2b), apart from `altitude` ("Show elevation").
    public var elevation: MomentAltitudeBody?
    /// The Studio's "Guess the spot" (CONTRACT 5a); left out otherwise.
    public var guess: Bool?
    /// The Studio's "Also show in Explore" (CONTRACT 6f); left out otherwise.
    public var explore: Bool?
    /// The Studio's playable items (CONTRACT 7b, 7g: a before and after, ...); left out when there are none.
    public var play: [MomentPlayItem]?
    /// The Studio's mentions in the caption (CONTRACT 7h): up to five connections' ids; left out when none.
    public var mentions: [String]?
    /// The Studio's dots on things in the photo (CONTRACT 7c); left out when there are none.
    public var dots: [MomentDotDTO]?
    /// The Studio's step deck (CONTRACT 7g): this step, the deck's id and how many; left out otherwise.
    public var deck: MomentDeckBody?
    /// The Studio's loop (CONTRACT 7j): the whole file is the loop, `bounce` says it plays back too; left out otherwise.
    public var loop: MomentLoopBody?
    /// The camera's heading at the shot (CONTRACT 9h, `MomentsStudioCompass`); left out otherwise.
    public var heading: MomentHeadingBody?
    /// The Studio's whole picture (CONTRACT 10c): shown as composed, never cut; left out otherwise.
    public var whole: Bool?
    /// A whole video's place on the 9:16 canvas (CONTRACT 10c); left out otherwise.
    public var placement: MomentWholePlacementDTO?
    /// The two backdrop colours around a whole picture (CONTRACT 10c); left out otherwise.
    public var backdrop: MomentBackdropDTO?
    /// Wave B: business user id when `post_as == "business"`.
    public var businessUserId: String?
    /// Wave B: verified storefront location id when posting a Business Moment.
    public var businessLocationId: String?
    /// Wave B: optional single action chip reference attached to a Business Moment.
    public var action: MomentBusinessActionRefBody?

    private enum CodingKeys: String, CodingKey {
        case kind, hours, audience, caption, text, background, location, altitude, series, pin
        case shareLater = "share_later"
        case takenHere = "taken_here"
        case showWeather = "show_weather"
        case postAs = "post_as"
        case stamps, elevation, guess, explore, play, mentions, dots, deck, loop, heading, whole, placement, backdrop
        case showArea = "show_area"
        case clientRequestId = "client_request_id"
        case placeKey = "place_key"
        case takenAt = "taken_at"
        case venueId = "venue_id"
        case businessUserId = "business_user_id"
        case businessLocationId = "business_location_id"
        case action
    }
}

// MARK: - Wave B: Business Moments DTOs

/// Reference sent when attaching a single action chip to a Business Moment (`{ type, id? }`).
public struct MomentBusinessActionRefBody: Encodable, Sendable, Hashable {
    public let type: String
    public let id: String?

    public init(type: String, id: String? = nil) {
        self.type = type
        self.id = id
    }
}

/// Verified business metadata hydrated onto a Business Moment (`moment.business`).
public struct MomentBusinessMetaDTO: Decodable, Sendable, Hashable {
    public let id: String
    public let locationId: String?
    public let placeRef: String?
    public let username: String?

    private enum CodingKeys: String, CodingKey {
        case id, username
        case locationId = "location_id"
        case placeRef = "place_ref"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        locationId = try? c.decodeIfPresent(String.self, forKey: .locationId)
        placeRef = try? c.decodeIfPresent(String.self, forKey: .placeRef)
        username = try? c.decodeIfPresent(String.self, forKey: .username)
    }
}

/// Hydrated single action chip returned on a Business Moment (`moment.action`).
public struct MomentBusinessActionDTO: Decodable, Sendable, Hashable {
    public let type: String
    public let id: String?
    public let label: String
    public let cta: String?
    public let status: String?
    public let href: String?
    /// What an `order_item` chip sells (Wave D).
    public let item: MomentOrderItemDTO?

    public var isInactive: Bool {
        status == "ended" || status == "sold_out"
    }
}

/// The catalog item an `order_item` chip puts in the bag (Wave D, addendum S6).
public struct MomentOrderItemDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let priceCents: Int?
    public let priceText: String?
    public let imageURL: String?
    /// It is made with choices: its options open first.
    public let hasModifiers: Bool
    public let businessId: String

    private enum CodingKeys: String, CodingKey {
        case id, name
        case priceCents = "price_cents"
        case priceText = "price_text"
        case imageURL = "image_url"
        case hasModifiers = "has_modifiers"
        case businessId = "business_id"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        businessId = try c.decode(String.self, forKey: .businessId)
        priceCents = c.lenient(Int.self, forKey: .priceCents)
        priceText = c.lenient(String.self, forKey: .priceText)
        imageURL = c.lenient(String.self, forKey: .imageURL)
        hasModifiers = c.lenient(Bool.self, forKey: .hasModifiers) ?? false
    }
}

public struct BusinessMomentDailyCapDTO: Decodable, Sendable, Hashable {
    public let used: Int
    public let limit: Int
    public let remaining: Int
    public let resetsAt: String?

    private enum CodingKeys: String, CodingKey {
        case used, limit, remaining
        case resetsAt = "resets_at"
    }
}

public struct BusinessMomentLocationDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let label: String
    public let isPrimary: Bool
    public let address: String?
    public let locationType: String?
    public let latitude: Double
    public let longitude: Double
    public let placeRef: String?
    public let dailyCap: BusinessMomentDailyCapDTO

    private enum CodingKeys: String, CodingKey {
        case id, label, address, latitude, longitude
        case isPrimary = "is_primary"
        case locationType = "location_type"
        case placeRef = "place_ref"
        case dailyCap = "daily_cap"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        label = (try? c.decodeIfPresent(String.self, forKey: .label)) ?? "Main"
        isPrimary = (try? c.decodeIfPresent(Bool.self, forKey: .isPrimary)) ?? false
        address = try? c.decodeIfPresent(String.self, forKey: .address)
        locationType = try? c.decodeIfPresent(String.self, forKey: .locationType)
        latitude = try c.decode(Double.self, forKey: .latitude)
        longitude = try c.decode(Double.self, forKey: .longitude)
        placeRef = try? c.decodeIfPresent(String.self, forKey: .placeRef)
        dailyCap = try c.decode(BusinessMomentDailyCapDTO.self, forKey: .dailyCap)
    }
}

public struct BusinessMomentActionChoiceItemDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let label: String
}

public struct BusinessMomentActionChoicesDTO: Decodable, Sendable, Hashable {
    public let catalogItems: [BusinessMomentActionChoiceItemDTO]
    public let plans: [BusinessMomentActionChoiceItemDTO]
    public let payLinks: [BusinessMomentActionChoiceItemDTO]
    public let bookings: [BusinessMomentActionChoiceItemDTO]
    /// The mail coupons running now that anyone may be shown.
    public let coupons: [BusinessMomentActionChoiceItemDTO]
    /// What the storefront sells for pickup (Wave D).
    public let orderItems: [BusinessMomentActionChoiceItemDTO]

    private enum CodingKeys: String, CodingKey {
        case plans, bookings, coupons
        case orderItems = "order_items"
        case catalogItems = "catalog_items"
        case payLinks = "pay_links"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        catalogItems = (try? c.decodeIfPresent([BusinessMomentActionChoiceItemDTO].self, forKey: .catalogItems)) ?? []
        plans = (try? c.decodeIfPresent([BusinessMomentActionChoiceItemDTO].self, forKey: .plans)) ?? []
        payLinks = (try? c.decodeIfPresent([BusinessMomentActionChoiceItemDTO].self, forKey: .payLinks)) ?? []
        bookings = (try? c.decodeIfPresent([BusinessMomentActionChoiceItemDTO].self, forKey: .bookings)) ?? []
        coupons = (try? c.decodeIfPresent([BusinessMomentActionChoiceItemDTO].self, forKey: .coupons)) ?? []
        orderItems = c.lossyList(BusinessMomentActionChoiceItemDTO.self, forKey: .orderItems)
    }

    public init(
        catalogItems: [BusinessMomentActionChoiceItemDTO] = [],
        plans: [BusinessMomentActionChoiceItemDTO] = [],
        payLinks: [BusinessMomentActionChoiceItemDTO] = [],
        bookings: [BusinessMomentActionChoiceItemDTO] = [],
        coupons: [BusinessMomentActionChoiceItemDTO] = []
    ) {
        self.catalogItems = catalogItems
        self.plans = plans
        self.payLinks = payLinks
        self.bookings = bookings
        self.coupons = coupons
        orderItems = []
    }
}

public struct BusinessMomentOptionDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let username: String?
    public let avatarURL: String?
    public let verified: Bool
    public let locations: [BusinessMomentLocationDTO]

    private enum CodingKeys: String, CodingKey {
        case id, name, username, verified, locations
        case avatarURL = "avatar_url"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decodeIfPresent(String.self, forKey: .name) ?? ""
        username = try c.decodeIfPresent(String.self, forKey: .username)
        avatarURL = try c.decodeIfPresent(String.self, forKey: .avatarURL)
        verified = (try? c.decodeIfPresent(Bool.self, forKey: .verified)) ?? false
        locations = (try? c.decodeIfPresent([BusinessMomentLocationDTO].self, forKey: .locations)) ?? []
    }
}

public struct BusinessMomentsOptionsResponse: Decodable, Sendable {
    public let enabled: Bool
    public let businesses: [BusinessMomentOptionDTO]

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        enabled = (try? c.decodeIfPresent(Bool.self, forKey: .enabled)) ?? false
        businesses = (try? c.decodeIfPresent([BusinessMomentOptionDTO].self, forKey: .businesses)) ?? []
    }

    private enum CodingKeys: String, CodingKey {
        case enabled, businesses
    }
}

public struct BusinessMomentPreviewInfoDTO: Decodable, Sendable, Hashable {
    public let id: String
    public let name: String
    public let username: String?
    public let locationId: String
    public let locationLabel: String?
    public let latitude: Double
    public let longitude: Double
    public let withinLiveRadius: Bool
    public let dailyCap: BusinessMomentDailyCapDTO?

    private enum CodingKeys: String, CodingKey {
        case id, name, username, latitude, longitude
        case locationId = "location_id"
        case locationLabel = "location_label"
        case withinLiveRadius = "within_live_radius"
        case dailyCap = "daily_cap"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? ""
        username = try? c.decodeIfPresent(String.self, forKey: .username)
        locationId = try c.decode(String.self, forKey: .locationId)
        locationLabel = try? c.decodeIfPresent(String.self, forKey: .locationLabel)
        latitude = try c.decode(Double.self, forKey: .latitude)
        longitude = try c.decode(Double.self, forKey: .longitude)
        withinLiveRadius = (try? c.decodeIfPresent(Bool.self, forKey: .withinLiveRadius)) ?? false
        dailyCap = try? c.decodeIfPresent(BusinessMomentDailyCapDTO.self, forKey: .dailyCap)
    }
}

public struct BusinessMomentPlacePreviewDTO: Decodable, Sendable, Hashable {
    public let placeLabel: String
    public let business: BusinessMomentPreviewInfoDTO
    public let allowedHours: [Int]
    public let availableActionTypes: [String]
    public let actionChoices: BusinessMomentActionChoicesDTO
    public let adultConfirmed: Bool?

    private enum CodingKeys: String, CodingKey {
        case business
        case placeLabel = "place_label"
        case allowedHours = "allowed_hours"
        case availableActionTypes = "available_action_types"
        case actionChoices = "action_choices"
        case adultConfirmed = "adult_confirmed"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        placeLabel = (try? c.decodeIfPresent(String.self, forKey: .placeLabel)) ?? ""
        business = try c.decode(BusinessMomentPreviewInfoDTO.self, forKey: .business)
        allowedHours = (try? c.decodeIfPresent([Int].self, forKey: .allowedHours)) ?? [6, 24]
        availableActionTypes = (try? c.decodeIfPresent([String].self, forKey: .availableActionTypes)) ?? ["message"]
        actionChoices = (try? c.decode(BusinessMomentActionChoicesDTO.self, forKey: .actionChoices))
            ?? BusinessMomentActionChoicesDTO()
        adultConfirmed = try? c.decodeIfPresent(Bool.self, forKey: .adultConfirmed)
    }
}
