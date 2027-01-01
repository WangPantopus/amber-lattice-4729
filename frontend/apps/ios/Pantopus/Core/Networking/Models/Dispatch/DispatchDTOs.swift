//
//  DispatchDTOs.swift
//  Pantopus
//
//  "What do you need?" (Track A, Real-World Dispatch Stage 2): one ask, sent privately to the right businesses.
//  `/api/dispatch/*` (`backend/routes/dispatch.js`): spec §5 plus the Wave 2 contract addendum, `ta-core` C and D.
//
//  - Off unless the server has it on for the person: every route then answers 404 and nothing of it is drawn.
//  - Every field is read as optional: production and the store apps run older servers than this app, and a later
//    server may send a state or a key this build doesn't know. What is absent is not drawn; an odd field never costs
//    the screen.
//  - Every amount, state and sentence is the server's (`*_text` beside every `*_cents`); the app never adds amounts up
//    or works a state out, and draws buttons from `actions`, never from the status.
//  - Before a business quotes it sees the area, an approximate distance, the facts the server allows and photos
//    without their location: never a name, a street or a home. A requester never learns who declined.
//

import Foundation

// MARK: - Small parts

/// A time someone wants, or one a business proposes (`WindowDTO`).
public struct DispatchWindowDTO: Codable, Sendable, Hashable {
    public let startAt: String?
    public let endAt: String?
    /// "This week", "Sat Dec 26, 9 to 11 AM": the server's words.
    public let label: String?

    public init(startAt: String? = nil, endAt: String? = nil, label: String? = nil) {
        self.startAt = startAt
        self.endAt = endAt
        self.label = label
    }

    private enum CodingKeys: String, CodingKey {
        case startAt = "start_at"
        case endAt = "end_at"
        case label
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        startAt = c.lenient(String.self, forKey: .startAt)
        endAt = c.lenient(String.self, forKey: .endAt)
        label = c.lenient(String.self, forKey: .label)
    }

    /// The words to show for it: the server's label, else its times ("Tue, Dec 22, 9:00 AM – 11:00 AM"), or nil.
    var shown: String? {
        if let label, !label.isEmpty { return label }
        guard let start = startAt.flatMap(Self.date) else { return nil }
        let day = start.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day().hour().minute())
        guard let end = endAt.flatMap(Self.date), end > start else { return day }
        let sameDay = Calendar.current.isDate(start, inSameDayAs: end)
        let until = sameDay ? end.formatted(.dateTime.hour().minute()) : end.formatted(.dateTime.month(.abbreviated).day().hour().minute())
        return "\(day) \u{2013} \(until)"
    }

    private static func date(_ iso: String) -> Date? {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return fractional.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }
}

/// A photo the server already stripped of its location: `{ id, url }`.
public struct DispatchPhotoDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let url: String

    private enum CodingKeys: String, CodingKey {
        case id, url
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let url = c.lenient(String.self, forKey: .url), !url.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .url, in: c, debugDescription: "A photo without a url")
        }
        self.url = url
        id = c.lenient(String.self, forKey: .id) ?? url
    }
}

/// The home's allowed facts (never an address).
/// The home's allowed facts (never an address). A business reads them banded (`built_decade`, `sqft_about`); the
/// requester reads their own exact values.
public struct DispatchHomeFactsDTO: Decodable, Sendable, Hashable {
    public let homeType: String?
    public let yearBuilt: Int?
    public let builtDecade: String?
    public let stories: Int?
    public let sqft: Int?
    public let sqftAbout: Int?

    private enum CodingKeys: String, CodingKey {
        case stories, sqft
        case homeType = "home_type"
        case yearBuilt = "year_built"
        case builtDecade = "built_decade"
        case sqftAbout = "sqft_about"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        homeType = c.lenient(String.self, forKey: .homeType)
        yearBuilt = c.lenient(Int.self, forKey: .yearBuilt)
        builtDecade = c.lenient(String.self, forKey: .builtDecade)
        stories = c.lenient(Int.self, forKey: .stories)
        sqft = c.lenient(Int.self, forKey: .sqft)
        sqftAbout = c.lenient(Int.self, forKey: .sqftAbout)
    }

    /// Label and value pairs, in a fixed order.
    var rows: [(String, String)] {
        var rows: [(String, String)] = []
        if let homeType, !homeType.isEmpty { rows.append(("Home", homeType.replacingOccurrences(of: "_", with: " ").capitalized)) }
        if let yearBuilt {
            rows.append(("Built", String(yearBuilt)))
        } else if let builtDecade, !builtDecade.isEmpty {
            rows.append(("Built", builtDecade))
        }
        if let stories { rows.append(("Stories", String(stories))) }
        if let sqft {
            rows.append(("Size", "\(sqft.formatted()) sq ft"))
        } else if let sqftAbout {
            rows.append(("Size", "about \(sqftAbout.formatted()) sq ft"))
        }
        return rows
    }
}

/// The job (`ScopePacket`, the whitelisted keys only), as the business reads it and the requester checks it.
public struct DispatchScopeDTO: Decodable, Sendable, Hashable {
    public let category: String?
    public let categoryLabel: String?
    /// What invited businesses read: server-scrubbed of emails, phone numbers, links and street lines.
    public let summary: String?
    /// `emergency`, `soon` or `flexible`.
    public let urgency: String?
    public let homeFacts: DispatchHomeFactsDTO?
    public let photos: [DispatchPhotoDTO]
    public let preferredWindow: DispatchWindowDTO?
    /// The requester's own words (only ever sent to them).
    public let prompt: String?

    private enum CodingKeys: String, CodingKey {
        case category, summary, urgency, photos, prompt
        case categoryLabel = "category_label"
        case homeFacts = "home_facts"
        case preferredWindow = "preferred_window"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        category = c.lenient(String.self, forKey: .category)
        categoryLabel = c.lenient(String.self, forKey: .categoryLabel)
        summary = c.lenient(String.self, forKey: .summary)
        urgency = c.lenient(String.self, forKey: .urgency)
        homeFacts = c.lenient(DispatchHomeFactsDTO.self, forKey: .homeFacts)
        photos = c.lossyList(DispatchPhotoDTO.self, forKey: .photos)
        preferredWindow = c.lenient(DispatchWindowDTO.self, forKey: .preferredWindow)
        prompt = c.lenient(String.self, forKey: .prompt)
    }

    var urgencyText: String? {
        switch urgency {
        case "emergency": "Urgent"
        case "soon": "Soon"
        case "flexible": "Flexible"
        default: nil
        }
    }
}

/// A business as the dispatch names it (`BusinessRef`).
public struct DispatchBusinessDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let username: String?
    public let avatarUrl: String?

    private enum CodingKeys: String, CodingKey {
        case id, name, username
        case avatarUrl = "avatar_url"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let id = c.lenient(String.self, forKey: .id), !id.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .id, in: c, debugDescription: "A business without an id")
        }
        self.id = id
        name = c.lenient(String.self, forKey: .name) ?? ""
        username = c.lenient(String.self, forKey: .username)
        avatarUrl = c.lenient(String.self, forKey: .avatarUrl)
    }

    var shownName: String {
        name.isEmpty ? "A local business" : name
    }
}

/// What the person paid a business before, for the 1-tap rebook.
public struct DispatchPaidBeforeDTO: Decodable, Sendable, Hashable {
    public let lastPaidText: String?
    public let lastPaidAt: String?
    public let jobTitle: String?

    private enum CodingKeys: String, CodingKey {
        case lastPaidText = "last_paid_text"
        case lastPaidAt = "last_paid_at"
        case jobTitle = "job_title"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        lastPaidText = c.lenient(String.self, forKey: .lastPaidText)
        lastPaidAt = c.lenient(String.self, forKey: .lastPaidAt)
        jobTitle = c.lenient(String.self, forKey: .jobTitle)
    }

    /// "You paid them $180.00 last October."
    var sentence: String? {
        guard let paid = lastPaidText, !paid.isEmpty else { return nil }
        let when = lastPaidAt.flatMap(Self.monthYear).map { " in \($0)" } ?? ""
        return "You paid them \(paid)\(when)."
    }

    private static func monthYear(_ iso: String) -> String? {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let date = fractional.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else { return nil }
        return date.formatted(.dateTime.month(.wide).year())
    }
}

/// One entry of `candidates_preview` (`CandidatePreviewDTO`): a business (Pool C), or for people (Pools A and B) only
/// a count, never anyone's name or profile (D2-INV-3).
public enum DispatchCandidateDTO: Decodable, Sendable, Hashable {
    public struct Business: Sendable, Hashable, Identifiable {
        public let business: DispatchBusinessDTO
        public let rating: Double?
        public let reviewCount: Int?
        public let licenseVerified: Bool
        /// "about 2.5 mi"
        public let distanceText: String?
        public let paidBefore: DispatchPaidBeforeDTO?
        /// `paid_before`, `licensed` or `nearby`: why it ranks where it does (never paid ranking).
        public let reason: String?
        /// One of the 2–3 the server suggests.
        public let preselected: Bool

        public var id: String {
            business.id
        }
    }

    case business(Business)
    /// How many people could help (3 or more, capped at 10).
    case people(count: Int)

    private enum CodingKeys: String, CodingKey {
        case kind, business, rating, reason, preselected
        case reviewCount = "review_count"
        case licenseVerified = "license_verified"
        case distanceText = "distance_text"
        case paidBefore = "paid_before"
        case eligibleCount = "eligible_count"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let kind = c.lenient(String.self, forKey: .kind)
        if kind == "people" || (kind == nil && c.lenient(Int.self, forKey: .eligibleCount) != nil) {
            guard let count = c.lenient(Int.self, forKey: .eligibleCount) else {
                throw DecodingError.dataCorruptedError(forKey: .eligibleCount, in: c, debugDescription: "No count")
            }
            self = .people(count: count)
            return
        }
        guard kind == nil || kind == "business", let business = c.lenient(DispatchBusinessDTO.self, forKey: .business) else {
            throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "Not a candidate this build draws")
        }
        self = .business(Business(
            business: business,
            rating: c.lenient(Double.self, forKey: .rating),
            reviewCount: c.lenient(Int.self, forKey: .reviewCount),
            licenseVerified: c.lenient(Bool.self, forKey: .licenseVerified) ?? false,
            distanceText: c.lenient(String.self, forKey: .distanceText),
            paidBefore: c.lenient(DispatchPaidBeforeDTO.self, forKey: .paidBefore),
            reason: c.lenient(String.self, forKey: .reason),
            preselected: c.lenient(Bool.self, forKey: .preselected) ?? false
        ))
    }

    var business: Business? {
        if case let .business(business) = self { return business }
        return nil
    }
}

/// The street: the requester always; the business doing the job only while it is on (D2-INV-2).
public struct DispatchAddressDTO: Decodable, Sendable, Hashable {
    public let line1: String?
    public let line2: String?
    public let city: String?
    public let state: String?
    public let postalCode: String?

    private enum CodingKeys: String, CodingKey {
        case line1, line2, city, state
        case postalCode = "postal_code"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        line1 = c.lenient(String.self, forKey: .line1)
        line2 = c.lenient(String.self, forKey: .line2)
        city = c.lenient(String.self, forKey: .city)
        state = c.lenient(String.self, forKey: .state)
        postalCode = c.lenient(String.self, forKey: .postalCode)
    }

    /// Two lines to show, or nil.
    var shown: String? {
        let street = [line1, line2].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
        let place = [city, [state, postalCode].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ")]
            .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
        let lines = [street, place].filter { !$0.isEmpty }
        return lines.isEmpty ? nil : lines.joined(separator: "\n")
    }
}

/// How the business gets in (`AccessDTO`). The note itself only where the server unlocks it.
public struct DispatchAccessDTO: Decodable, Sendable, Hashable {
    public let kind: String?
    public let hasInstructions: Bool
    public let instructions: String?
    public let validFrom: String?
    public let expiresAt: String?

    private enum CodingKeys: String, CodingKey {
        case kind, instructions
        case hasInstructions = "has_instructions"
        case validFrom = "valid_from"
        case expiresAt = "expires_at"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = c.lenient(String.self, forKey: .kind)
        hasInstructions = c.lenient(Bool.self, forKey: .hasInstructions) ?? false
        instructions = c.lenient(String.self, forKey: .instructions)
        validFrom = c.lenient(String.self, forKey: .validFrom)
        expiresAt = c.lenient(String.self, forKey: .expiresAt)
    }
}

/// What the business left when it reported the job done.
public struct DispatchProofDTO: Decodable, Sendable, Hashable {
    public let notes: String?
    public let media: [DispatchPhotoDTO]
    public let reportedAt: String?

    private enum CodingKeys: String, CodingKey {
        case notes, media
        case reportedAt = "reported_at"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        notes = c.lenient(String.self, forKey: .notes)
        media = c.lossyList(DispatchPhotoDTO.self, forKey: .media)
        reportedAt = c.lenient(String.self, forKey: .reportedAt)
    }

    var isEmpty: Bool {
        media.isEmpty && (notes ?? "").isEmpty
    }
}

/// "Something's wrong" was opened: the support link both sides get.
public struct DispatchAttentionDTO: Decodable, Sendable, Hashable {
    public let openedAt: String?
    public let supportUrl: String?

    private enum CodingKeys: String, CodingKey {
        case openedAt = "opened_at"
        case supportUrl = "support_url"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        openedAt = c.lenient(String.self, forKey: .openedAt)
        supportUrl = c.lenient(String.self, forKey: .supportUrl)
    }
}
