//
//  DispatchDTOs+Help.swift
//  Pantopus
//
//  Sub-Wave 2B ("Ways I Can Help", free favors and lending, paid individual help, Crew Days; addendum `ta-core` 2B):
//  what a person opts in to, asking people (only ever a count of them), the card hold, and Crew Days. Every field is
//  read as optional; with `real_world_dispatch` off none of it exists, and with paid help off (`paid.available: false`)
//  no paid key is drawn.
//

import Foundation

// MARK: - "Ways I Can Help"

/// One category a person can offer (`category_options`).
public struct HelperCategoryDTO: Decodable, Sendable, Hashable, Identifiable {
    public let key: String
    public let label: String

    public var id: String {
        key
    }

    private enum CodingKeys: String, CodingKey {
        case key, label
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let key = c.lenient(String.self, forKey: .key), !key.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .key, in: c, debugDescription: "A category without a key")
        }
        self.key = key
        label = c.lenient(String.self, forKey: .label) ?? key
    }
}

/// The least a person would take for a kind of help (private to them).
public struct HelperRateDTO: Codable, Sendable, Hashable {
    /// `hourly` or `flat`.
    public var kind: String
    public var cents: Int
    /// "$25.00 an hour" (read-only).
    public var text: String?

    public init(kind: String, cents: Int) {
        self.kind = kind
        self.cents = cents
    }

    private enum CodingKeys: String, CodingKey {
        case kind, cents, text
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = c.lenient(String.self, forKey: .kind) ?? "hourly"
        cents = c.lenient(Int.self, forKey: .cents) ?? 0
        text = c.lenient(String.self, forKey: .text)
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(kind, forKey: .kind)
        try c.encode(cents, forKey: .cents)
    }
}

/// A time of day, "21:00".
public struct HelperQuietHoursDTO: Codable, Sendable, Hashable {
    public var startLocal: String
    public var endLocal: String

    public init(startLocal: String, endLocal: String) {
        self.startLocal = startLocal
        self.endLocal = endLocal
    }

    private enum CodingKeys: String, CodingKey {
        case startLocal = "start_local"
        case endLocal = "end_local"
    }
}

/// A pool's settings (favors or paid help).
public struct HelperPoolDTO: Decodable, Sendable, Hashable {
    /// Paid help only: the paid gate is on for the person; false → no paid section at all.
    public let available: Bool
    public let enabled: Bool
    public let categories: [String]
    public let radiusMiles: Double?
    public let monthlyCap: Int?
    public let monthCount: Int?
    public let capReached: Bool
    public let rateGuidance: [String: HelperRateDTO]
    /// Paid help: a verified phone and payouts are ready.
    public let canEnable: Bool
    /// Paid help: what is missing (`phone`, `payouts`).
    public let needs: [String]

    private enum CodingKeys: String, CodingKey {
        case available, enabled, categories, needs
        case radiusMiles = "radius_miles"
        case monthlyCap = "monthly_cap"
        case monthCount = "month_count"
        case capReached = "cap_reached"
        case rateGuidance = "rate_guidance"
        case canEnable = "can_enable"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        available = c.lenient(Bool.self, forKey: .available) ?? true
        enabled = c.lenient(Bool.self, forKey: .enabled) ?? false
        categories = c.lenient([String].self, forKey: .categories) ?? []
        radiusMiles = c.lenient(Double.self, forKey: .radiusMiles)
        monthlyCap = c.lenient(Int.self, forKey: .monthlyCap)
        monthCount = c.lenient(Int.self, forKey: .monthCount)
        capReached = c.lenient(Bool.self, forKey: .capReached) ?? false
        rateGuidance = c.lenient([String: HelperRateDTO].self, forKey: .rateGuidance) ?? [:]
        canEnable = c.lenient(Bool.self, forKey: .canEnable) ?? true
        needs = c.lenient([String].self, forKey: .needs) ?? []
    }
}

/// When the person can be asked: days (0 = Sunday) and a time span; none means any time.
public struct HelperWindowDTO: Codable, Sendable, Hashable {
    public var days: [Int]
    public var startLocal: String
    public var endLocal: String

    public init(days: [Int], startLocal: String, endLocal: String) {
        self.days = days
        self.startLocal = startLocal
        self.endLocal = endLocal
    }

    private enum CodingKeys: String, CodingKey {
        case days
        case startLocal = "start_local"
        case endLocal = "end_local"
    }
}

/// `GET /api/dispatch/helper-preferences` (`HelperPreferenceDTO`): only ever the person's own.
public struct HelperPreferenceDTO: Decodable, Sendable, Hashable {
    public let paused: Bool
    /// A verified resident and an adult; false → both sections read-only with `needs`.
    public let canHelp: Bool
    /// `verified_home`, `adult`.
    public let needs: [String]
    public let favors: HelperPoolDTO?
    public let paid: HelperPoolDTO?
    public let quietHours: HelperQuietHoursDTO?
    public let availabilityWindows: [HelperWindowDTO]
    public let favorOptions: [HelperCategoryDTO]
    public let paidOptions: [HelperCategoryDTO]

    private enum CodingKeys: String, CodingKey {
        case paused, needs, favors, paid
        case canHelp = "can_help"
        case quietHours = "quiet_hours"
        case availabilityWindows = "availability_windows"
        case categoryOptions = "category_options"
    }

    private enum OptionKeys: String, CodingKey {
        case favors, paid
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        paused = c.lenient(Bool.self, forKey: .paused) ?? false
        canHelp = c.lenient(Bool.self, forKey: .canHelp) ?? false
        needs = c.lenient([String].self, forKey: .needs) ?? []
        favors = c.lenient(HelperPoolDTO.self, forKey: .favors)
        paid = c.lenient(HelperPoolDTO.self, forKey: .paid)
        quietHours = c.lenient(HelperQuietHoursDTO.self, forKey: .quietHours)
        availabilityWindows = c.lossyList(HelperWindowDTO.self, forKey: .availabilityWindows)
        let options = try? c.nestedContainer(keyedBy: OptionKeys.self, forKey: .categoryOptions)
        favorOptions = options?.lossyList(HelperCategoryDTO.self, forKey: .favors) ?? []
        paidOptions = options?.lossyList(HelperCategoryDTO.self, forKey: .paid) ?? []
    }

    /// The paid section is drawn only while the paid gate is on for the person.
    var showsPaid: Bool {
        paid?.available == true
    }
}

/// `{ preferences }`.
public struct HelperPreferencesEnvelope: Decodable, Sendable {
    public let preferences: HelperPreferenceDTO?

    private enum CodingKeys: String, CodingKey {
        case preferences
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        preferences = c.lenient(HelperPreferenceDTO.self, forKey: .preferences)
    }
}

/// `PUT /api/dispatch/helper-preferences`: any subset; `quiet_hours: null` turns quiet hours off.
public struct HelperPreferencesUpdate: Encodable, Sendable, Hashable {
    public struct Pool: Encodable, Sendable, Hashable {
        public var enabled: Bool?
        public var categories: [String]?
        public var radiusMiles: Double?
        public var monthlyCap: Int?
        public var rateGuidance: [String: HelperRateDTO]?

        private enum CodingKeys: String, CodingKey {
            case enabled, categories
            case radiusMiles = "radius_miles"
            case monthlyCap = "monthly_cap"
            case rateGuidance = "rate_guidance"
        }
    }

    public var paused: Bool?
    public var favors: Pool?
    public var paid: Pool?
    /// Set (to a value or to off) only when the person changed it.
    public var quietHours: HelperQuietHoursDTO??
    public var availabilityWindows: [HelperWindowDTO]?

    private enum CodingKeys: String, CodingKey {
        case paused, favors, paid
        case quietHours = "quiet_hours"
        case availabilityWindows = "availability_windows"
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(paused, forKey: .paused)
        try c.encodeIfPresent(favors, forKey: .favors)
        try c.encodeIfPresent(paid, forKey: .paid)
        if let quietHours {
            if let hours = quietHours { try c.encode(hours, forKey: .quietHours) } else { try c.encodeNil(forKey: .quietHours) }
        }
        try c.encodeIfPresent(availabilityWindows, forKey: .availabilityWindows)
    }
}
