//
//  AroundYouMagazineDTOs.swift
//  Pantopus
//
//  Around you as a local magazine (founder, 2026-12-02): the first page of
//  each Around you read carries `magazine` (the edition line, the topics, an
//  alert, the lead story, the ranked stories, what is coming up, the state's
//  stories and the edition's sources), every list page carries `stories`, and
//  a story opens in the Story Reader from `GET /api/around-you/stories/:key`
//  (`backend/routes/aroundYou.js`). Each story is a "Pantopus Brief" written
//  from one or more local sources and is also a post by the curator account
//  (`post_id`), so reactions, replies, saves and reposts are the post's.
//  Every type here decodes leniently: an unknown kind, topic or field, or a
//  row this build can't read, leaves out only that value or row.
//

import Foundation

// MARK: - Shared shapes

/// One of the server's reactions for a story: an emoji of the post's set and the word Around you shows beside it.
public struct AroundYouReactionDTO: Decodable, Sendable, Hashable, Identifiable {
    public let emoji: String
    public let label: String

    public var id: String {
        emoji
    }

    /// The post reaction this is, when this build knows the emoji.
    public var reaction: PostReactionEmoji? {
        PostReactionEmoji(rawValue: emoji)
    }
}

/// What a story asks of the reader, with a time: an event, a hearing, a deadline, a closure.
public struct AroundYouActionItemDTO: Decodable, Sendable, Hashable {
    public let kind: String
    public let title: String
    public let startsAt: String
    public let endsAt: String?
    public let allDay: Bool
    /// IANA time zone the times are in.
    public let timezone: String?
    public let placeLabel: String?
    public let detail: String?
    public let url: String?

    enum CodingKeys: String, CodingKey {
        case kind, title, timezone, detail, url
        case startsAt = "starts_at"
        case endsAt = "ends_at"
        case allDay = "all_day"
        case placeLabel = "place_label"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        title = try c.decode(String.self, forKey: .title)
        startsAt = try c.decode(String.self, forKey: .startsAt)
        kind = c.lenient(String.self, forKey: .kind) ?? "event"
        endsAt = c.lenient(String.self, forKey: .endsAt)
        allDay = c.lenient(Bool.self, forKey: .allDay) ?? false
        timezone = c.lenient(String.self, forKey: .timezone)
        placeLabel = c.lenient(String.self, forKey: .placeLabel)
        detail = c.lenient(String.self, forKey: .detail)
        url = c.lenient(String.self, forKey: .url)
    }
}

/// The top of a story: a map of where it is, a number that sums it up, licensed pictures, or a typographic masthead.
public enum AroundYouHeroDTO: Decodable, Sendable, Hashable {
    case map(Map)
    case stat(Stat)
    case media([AroundYouMediaDTO])
    case typography(Masthead)

    public struct Map: Sendable, Hashable {
        public let latitude: Double
        public let longitude: Double
        /// "Columbia Way & Grant St".
        public let label: String
        public let corridorLabel: String?
        public let radiusMeters: Double?
        /// primary, amber or red.
        public let tone: String
        public let distanceMiles: Double?
        /// "2.1 mi from your area".
        public let distanceLabel: String?
        /// Where the pin came from: "osm" (a landmark) or "mapbox" (an address, a crossing, a part of town).
        public let source: String?
        /// "© OpenStreetMap contributors" for an OpenStreetMap landmark: shown under the map, which doesn't credit it.
        public let attribution: String?

        /// The same map with the distance another read gave (the card the reader opened from keeps its own).
        func with(distanceMiles miles: Double?, label: String?) -> Map {
            Map(
                latitude: latitude,
                longitude: longitude,
                label: self.label,
                corridorLabel: corridorLabel,
                radiusMeters: radiusMeters,
                tone: tone,
                distanceMiles: miles,
                distanceLabel: label,
                source: source,
                attribution: attribution
            )
        }
    }

    public struct Stat: Sendable, Hashable {
        public let eyebrow: String
        public let value: String
        public let subValue: String?
        /// amber, emerald, primary or red.
        public let accent: String
        public let chips: [String]
        /// "SR-14" and "9P–5A": the 64 pt tile beside a row.
        public let tileValue: String?
        public let tileCaption: String?
    }

    public struct Masthead: Sendable, Hashable {
        public let eyebrow: String
        public let callout: String
        public let caption: String?
    }

    enum CodingKeys: String, CodingKey {
        case kind, lat, lng, label, tone, eyebrow, value, accent, chips, items, callout, caption, source, attribution
        case corridorLabel = "corridor_label"
        case radiusM = "radius_m"
        case distanceMiles = "distance_miles"
        case distanceLabel = "distance_label"
        case subValue = "sub_value"
        case tileValue = "tile_value"
        case tileCaption = "tile_caption"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let kind = c.lenient(String.self, forKey: .kind) ?? ""
        switch kind {
        case "map":
            self = try .map(Map(
                latitude: c.decode(Double.self, forKey: .lat),
                longitude: c.decode(Double.self, forKey: .lng),
                label: c.lenient(String.self, forKey: .label) ?? "",
                corridorLabel: c.lenient(String.self, forKey: .corridorLabel),
                radiusMeters: c.lenient(Double.self, forKey: .radiusM),
                tone: c.lenient(String.self, forKey: .tone) ?? "primary",
                distanceMiles: c.lenient(Double.self, forKey: .distanceMiles),
                distanceLabel: c.lenient(String.self, forKey: .distanceLabel),
                source: c.lenient(String.self, forKey: .source),
                attribution: c.lenient(String.self, forKey: .attribution).flatMap { $0.isEmpty ? nil : $0 }
            ))
        case "stat":
            self = try .stat(Stat(
                eyebrow: c.lenient(String.self, forKey: .eyebrow) ?? "",
                value: c.decode(String.self, forKey: .value),
                subValue: c.lenient(String.self, forKey: .subValue),
                accent: c.lenient(String.self, forKey: .accent) ?? "primary",
                chips: c.lossyList(String.self, forKey: .chips),
                tileValue: c.lenient(String.self, forKey: .tileValue),
                tileCaption: c.lenient(String.self, forKey: .tileCaption)
            ))
        case "licensed_media":
            let items = c.lossyList(AroundYouMediaDTO.self, forKey: .items)
            guard !items.isEmpty else { throw DecodingError.dataCorruptedError(forKey: .items, in: c, debugDescription: "no media") }
            self = .media(items)
        default:
            // A masthead, and the fallback for a kind this build doesn't know: the story still opens.
            self = .typography(Masthead(
                eyebrow: c.lenient(String.self, forKey: .eyebrow) ?? "",
                callout: c.lenient(String.self, forKey: .callout) ?? "",
                caption: c.lenient(String.self, forKey: .caption)
            ))
        }
    }
}

/// One of a story's sources as a card shows it before it opens.
public struct AroundYouSourcePreviewDTO: Decodable, Sendable, Hashable {
    public let outletName: String
    /// official, free or subscription.
    public let access: String

    enum CodingKeys: String, CodingKey {
        case access
        case outletName = "outlet_name"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        outletName = try c.decode(String.self, forKey: .outletName)
        access = c.lenient(String.self, forKey: .access) ?? "free"
    }
}

/// A story as the magazine lists it.
public struct AroundYouStoryCardDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let postId: String?
    public let slug: String?
    public let shareURL: String?
    public let headline: String
    public let dek: String?
    public let topic: String
    /// Every topic the story is about, its primary one first (a muted one hides the story, as the server does).
    public let topics: [String]
    /// "Politics & gov".
    public let topicLabel: String
    public let geoTier: String
    /// "Vancouver, WA".
    public let placeLabel: String?
    public let rightsTier: String
    /// "Pantopus Local Brief · 3 sources".
    public let rightsBadge: String?
    /// pending, generating, ready or failed.
    public let briefStatus: String
    public let isSensitive: Bool
    public let sourceCount: Int
    public let sourcesPreview: [AroundYouSourcePreviewDTO]
    public let hasOfficial: Bool
    public let readMinutes: Int?
    public let timelineCount: Int
    public let publishedAt: String
    public let updatedAt: String?
    public let hero: AroundYouHeroDTO?
    /// The story's first picture, for its tile and its card (nil without one, or from a server before §7b).
    public let thumbnail: AroundYouThumbnailDTO?
    public let actionItem: AroundYouActionItemDTO?
    public let reactionPalette: [AroundYouReactionDTO]
    /// The story's post in the feed's shape: its reactions, the viewer's own, replies, reposts and Saved.
    public let post: FeedPostDTO?

    enum CodingKeys: String, CodingKey {
        case id, slug, headline, dek, topic, topics, hero, post, thumbnail
        case postId = "post_id"
        case shareURL = "share_url"
        case topicLabel = "topic_label"
        case geoTier = "geo_tier"
        case placeLabel = "place_label"
        case rightsTier = "rights_tier"
        case rightsBadge = "rights_badge"
        case briefStatus = "brief_status"
        case isSensitive = "is_sensitive"
        case sourceCount = "source_count"
        case sourcesPreview = "sources_preview"
        case hasOfficial = "has_official"
        case readMinutes = "read_minutes"
        case timelineCount = "timeline_count"
        case publishedAt = "published_at"
        case updatedAt = "updated_at"
        case actionItem = "action_item"
        case reactionPalette = "reaction_palette"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        headline = try c.decode(String.self, forKey: .headline)
        postId = c.lenient(String.self, forKey: .postId)
        slug = c.lenient(String.self, forKey: .slug)
        shareURL = c.lenient(String.self, forKey: .shareURL)
        dek = c.lenient(String.self, forKey: .dek)
        topic = c.lenient(String.self, forKey: .topic) ?? "all"
        // Open strings: a topic id this build doesn't know is kept as it is.
        topics = c.lenient([String].self, forKey: .topics) ?? [topic]
        topicLabel = c.lenient(String.self, forKey: .topicLabel) ?? ""
        geoTier = c.lenient(String.self, forKey: .geoTier) ?? "place"
        placeLabel = c.lenient(String.self, forKey: .placeLabel)
        rightsTier = c.lenient(String.self, forKey: .rightsTier) ?? "commercial_brief"
        rightsBadge = c.lenient(String.self, forKey: .rightsBadge)
        briefStatus = c.lenient(String.self, forKey: .briefStatus) ?? "ready"
        isSensitive = c.lenient(Bool.self, forKey: .isSensitive) ?? false
        sourcesPreview = c.lossyList(AroundYouSourcePreviewDTO.self, forKey: .sourcesPreview)
        sourceCount = c.lenient(Int.self, forKey: .sourceCount) ?? sourcesPreview.count
        hasOfficial = c.lenient(Bool.self, forKey: .hasOfficial) ?? false
        readMinutes = c.lenient(Int.self, forKey: .readMinutes)
        timelineCount = c.lenient(Int.self, forKey: .timelineCount) ?? 0
        publishedAt = c.lenient(String.self, forKey: .publishedAt) ?? ""
        updatedAt = c.lenient(String.self, forKey: .updatedAt)
        hero = c.lenient(AroundYouHeroDTO.self, forKey: .hero)
        thumbnail = c.lenient(AroundYouThumbnailDTO.self, forKey: .thumbnail)
        actionItem = c.lenient(AroundYouActionItemDTO.self, forKey: .actionItem)
        reactionPalette = c.lossyList(AroundYouReactionDTO.self, forKey: .reactionPalette)
        post = c.lenient(FeedPostDTO.self, forKey: .post)
    }

    /// The story's picture for a tile or a card: its thumbnail, else its hero's first picture (a server before
    /// `thumbnail` sent pictures only in the hero).
    public var picture: AroundYouThumbnailDTO? {
        if let thumbnail { return thumbnail }
        guard case let .media(items)? = hero, let first = items.first else { return nil }
        return AroundYouThumbnailDTO(url: first.url, credit: first.creditText)
    }

    /// The pictures the lead card shows: the hero's, else the thumbnail alone (a picture wins the hero, §7b).
    public var pictures: [AroundYouMediaDTO]? {
        if case let .media(items)? = hero { return items }
        guard let thumbnail else { return nil }
        return [AroundYouMediaDTO(url: thumbnail.url, alt: headline, credit: thumbnail.credit, license: nil, link: nil)]
    }

    /// A civic brief (written from official sources in full).
    public var isOfficial: Bool {
        rightsTier == "civic_full"
    }

    /// The brief can't be written: the reader shows the sources alone.
    public var briefFailed: Bool {
        briefStatus == "failed"
    }

    /// The brief is still being written: the reader waits for it (`wait=1`).
    public var briefPending: Bool {
        briefStatus == "pending" || briefStatus == "generating"
    }
}

// MARK: - The magazine

/// The magazine on an Around you read's first page (nil from a server before it).
public struct AroundYouMagazineDTO: Decodable, Sendable, Hashable {
    /// "Vancouver, WA Edition".
    public let editionLabel: String?
    public let placeLabel: String?
    /// "Tue, Dec 2", in the place's time zone.
    public let dateLabel: String?
    public let stateCode: String?
    /// "Washington".
    public let stateLabel: String?
    public let topics: [AroundYouTopicDTO]
    public let mutedTopics: [String]
    public let alert: AroundYouAlertDTO?
    public let lead: AroundYouStoryCardDTO?
    public let stories: [AroundYouStoryCardDTO]
    public let upcoming: [AroundYouUpcomingDTO]
    public let acrossState: [AroundYouStoryCardDTO]
    public let coverage: [AroundYouCoverageDTO]
    /// Where Earlier (the stories behind the first page, `list=all`) continues; nil when there are none.
    public let next: String?

    enum CodingKeys: String, CodingKey {
        case topics, alert, lead, stories, upcoming, coverage, next
        case editionLabel = "edition_label"
        case placeLabel = "place_label"
        case dateLabel = "date_label"
        case stateCode = "state_code"
        case stateLabel = "state_label"
        case mutedTopics = "muted_topics"
        case acrossState = "across_state"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        editionLabel = c.lenient(String.self, forKey: .editionLabel)
        placeLabel = c.lenient(String.self, forKey: .placeLabel)
        dateLabel = c.lenient(String.self, forKey: .dateLabel)
        stateCode = c.lenient(String.self, forKey: .stateCode)
        stateLabel = c.lenient(String.self, forKey: .stateLabel)
        topics = c.lossyList(AroundYouTopicDTO.self, forKey: .topics)
        mutedTopics = c.lossyList(String.self, forKey: .mutedTopics)
        alert = c.lenient(AroundYouAlertDTO.self, forKey: .alert)
        lead = c.lenient(AroundYouStoryCardDTO.self, forKey: .lead)
        stories = c.lossyList(AroundYouStoryCardDTO.self, forKey: .stories)
        upcoming = c.lossyList(AroundYouUpcomingDTO.self, forKey: .upcoming)
        acrossState = c.lossyList(AroundYouStoryCardDTO.self, forKey: .acrossState)
        coverage = c.lossyList(AroundYouCoverageDTO.self, forKey: .coverage)
        next = c.lenient(String.self, forKey: .next)
    }

    /// Every story on the page, in its order (lead, the rows, the state's).
    public var cards: [AroundYouStoryCardDTO] {
        (lead.map { [$0] } ?? []) + stories + acrossState
    }
}

/// A topic chip and, for a topic that can be muted, whether it is.
public struct AroundYouTopicDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let label: String
    public let mutable: Bool
    public let muted: Bool

    enum CodingKeys: String, CodingKey {
        case id, label, mutable, muted
    }

    public init(id: String, label: String, mutable: Bool, muted: Bool) {
        self.id = id
        self.label = label
        self.mutable = mutable
        self.muted = muted
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        label = c.lenient(String.self, forKey: .label) ?? id
        mutable = c.lenient(Bool.self, forKey: .mutable) ?? false
        muted = c.lenient(Bool.self, forKey: .muted) ?? false
    }
}

/// The strip over the magazine for something happening now (roadwork tonight, a wildfire, a recall).
public struct AroundYouAlertDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let kind: String
    /// amber, red or primary.
    public let tone: String
    public let eyebrow: String
    public let title: String
    public let storyId: String?
    public let url: String?

    enum CodingKeys: String, CodingKey {
        case id, kind, tone, eyebrow, title, url
        case storyId = "story_id"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        title = try c.decode(String.self, forKey: .title)
        kind = c.lenient(String.self, forKey: .kind) ?? ""
        tone = c.lenient(String.self, forKey: .tone) ?? "amber"
        eyebrow = c.lenient(String.self, forKey: .eyebrow) ?? ""
        storyId = c.lenient(String.self, forKey: .storyId)
        url = c.lenient(String.self, forKey: .url)
    }
}

/// Something on a local calendar, for "Coming up around <Town>".
public struct AroundYouUpcomingDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let storyId: String?
    public let postId: String?
    public let title: String
    /// The venue, short ("Overlook Park, Ridgefield").
    public let placeLabel: String?
    /// The whole location, for the calendar event (AYM contract §3.2, 2026-12-03); nil from a server before it.
    public let location: String?
    public let startsAt: String
    public let endsAt: String?
    public let allDay: Bool
    public let timezone: String?
    public let sourceName: String?
    public let url: String?
    /// Its story's first picture (AYM contract §7b); nil without one, or from a server before it.
    public let thumbnail: AroundYouThumbnailDTO?

    enum CodingKeys: String, CodingKey {
        case id, title, timezone, url, location, thumbnail
        case storyId = "story_id"
        case postId = "post_id"
        case placeLabel = "place_label"
        case startsAt = "starts_at"
        case endsAt = "ends_at"
        case allDay = "all_day"
        case sourceName = "source_name"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        title = try c.decode(String.self, forKey: .title)
        startsAt = try c.decode(String.self, forKey: .startsAt)
        storyId = c.lenient(String.self, forKey: .storyId)
        postId = c.lenient(String.self, forKey: .postId)
        placeLabel = c.lenient(String.self, forKey: .placeLabel)
        location = c.lenient(String.self, forKey: .location)
        endsAt = c.lenient(String.self, forKey: .endsAt)
        allDay = c.lenient(Bool.self, forKey: .allDay) ?? false
        timezone = c.lenient(String.self, forKey: .timezone)
        sourceName = c.lenient(String.self, forKey: .sourceName)
        url = c.lenient(String.self, forKey: .url)
        thumbnail = c.lenient(AroundYouThumbnailDTO.self, forKey: .thumbnail)
    }
}

/// One of the edition's active source tiers, for the footer.
public struct AroundYouCoverageDTO: Decodable, Sendable, Hashable {
    public let tier: String
    public let label: String
}
