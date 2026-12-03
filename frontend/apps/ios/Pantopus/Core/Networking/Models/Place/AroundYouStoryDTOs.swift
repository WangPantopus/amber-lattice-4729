//
//  AroundYouStoryDTOs.swift
//  Pantopus
//
//  A story opened in the Story Reader (`GET /api/around-you/stories/:key`,
//  `backend/routes/aroundYou.js`): the story, its Pantopus Brief once
//  written, its living timeline and numbered sources; the muted topics
//  (`/api/around-you/preferences`), a source's feedback, and the briefing
//  card's "Top local briefs around you" rows. Every type decodes leniently,
//  as the magazine's do (`AroundYouMagazineDTOs.swift`).
//

import Foundation

// MARK: - A story opened

/// `GET /api/around-you/stories/:key`: the story, its brief once written, its timeline and sources.
public struct AroundYouStoryDetailDTO: Decodable, Sendable, Hashable {
    public let story: AroundYouStoryCardDTO
    public let brief: AroundYouBriefDTO?
    public let timeline: [AroundYouTimelineEntryDTO]
    public let sources: [AroundYouStorySourceDTO]
    public let prevStory: AroundYouStoryLinkDTO?
    public let nextStory: AroundYouStoryLinkDTO?

    enum CodingKeys: String, CodingKey {
        case story, brief, timeline, sources
        case prevStory = "prev_story"
        case nextStory = "next_story"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        story = try c.decode(AroundYouStoryCardDTO.self, forKey: .story)
        brief = c.lenient(AroundYouBriefDTO.self, forKey: .brief)
        timeline = c.lossyList(AroundYouTimelineEntryDTO.self, forKey: .timeline)
        sources = c.lossyList(AroundYouStorySourceDTO.self, forKey: .sources).sorted { $0.citationIndex < $1.citationIndex }
        prevStory = c.lenient(AroundYouStoryLinkDTO.self, forKey: .prevStory)
        nextStory = c.lenient(AroundYouStoryLinkDTO.self, forKey: .nextStory)
    }
}

/// The Pantopus Brief: three lines, sections whose paragraphs cite sources as `[n]`, key facts and an action.
public struct AroundYouBriefDTO: Decodable, Sendable, Hashable {
    public let inFifteenSeconds: [String]
    public let sections: [Section]
    public let keyFacts: [Fact]
    public let actionItem: AroundYouActionItemDTO?
    public let readMinutes: Int?

    public struct Section: Decodable, Sendable, Hashable {
        public let heading: String?
        public let paragraphs: [String]

        enum CodingKeys: String, CodingKey {
            case heading, paragraphs
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            heading = c.lenient(String.self, forKey: .heading)
            paragraphs = c.lossyList(String.self, forKey: .paragraphs)
        }
    }

    public struct Fact: Decodable, Sendable, Hashable {
        public let label: String
        public let value: String
    }

    enum CodingKeys: String, CodingKey {
        case sections
        case inFifteenSeconds = "in_15_seconds"
        case keyFacts = "key_facts"
        case actionItem = "action_item"
        case readMinutes = "read_minutes"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        inFifteenSeconds = c.lossyList(String.self, forKey: .inFifteenSeconds)
        sections = c.lossyList(Section.self, forKey: .sections).filter { !$0.paragraphs.isEmpty }
        keyFacts = c.lossyList(Fact.self, forKey: .keyFacts)
        actionItem = c.lenient(AroundYouActionItemDTO.self, forKey: .actionItem)
        readMinutes = c.lenient(Int.self, forKey: .readMinutes)
    }
}

/// One step of the living timeline.
public struct AroundYouTimelineEntryDTO: Decodable, Sendable, Hashable {
    public let at: String
    public let label: String
    public let summary: String?
    public let citationIndexes: [Int]

    enum CodingKeys: String, CodingKey {
        case at, label, summary
        case citationIndexes = "citation_indexes"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        at = c.lenient(String.self, forKey: .at) ?? ""
        label = try c.decode(String.self, forKey: .label)
        summary = c.lenient(String.self, forKey: .summary)
        citationIndexes = c.lossyList(Int.self, forKey: .citationIndexes)
    }
}

/// A source of the story, numbered as the brief cites it.
public struct AroundYouStorySourceDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let citationIndex: Int
    public let outletName: String
    public let outletDomain: String?
    /// official, free or subscription.
    public let access: String
    public let originalTitle: String?
    public let originalURL: String
    public let thumbnailURL: String?
    public let publishedAt: String?

    enum CodingKeys: String, CodingKey {
        case id, access
        case citationIndex = "citation_index"
        case outletName = "outlet_name"
        case outletDomain = "outlet_domain"
        case originalTitle = "original_title"
        case originalURL = "original_url"
        case thumbnailURL = "thumbnail_url"
        case publishedAt = "published_at"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        outletName = try c.decode(String.self, forKey: .outletName)
        originalURL = try c.decode(String.self, forKey: .originalURL)
        citationIndex = c.lenient(Int.self, forKey: .citationIndex) ?? 0
        outletDomain = c.lenient(String.self, forKey: .outletDomain)
        access = c.lenient(String.self, forKey: .access) ?? "free"
        originalTitle = c.lenient(String.self, forKey: .originalTitle)
        thumbnailURL = c.lenient(String.self, forKey: .thumbnailURL)
        publishedAt = c.lenient(String.self, forKey: .publishedAt)
    }
}

/// The story before or after this one, for a reader opened from a link.
public struct AroundYouStoryLinkDTO: Decodable, Sendable, Hashable {
    public let id: String
    public let headline: String
}

// MARK: - Preferences and feedback

/// `GET`/`PUT /api/around-you/preferences`: the muted topics and which topics can be muted.
public struct AroundYouPreferencesDTO: Decodable, Sendable, Hashable {
    public let mutedTopics: [String]
    public let topics: [AroundYouTopicDTO]

    enum CodingKeys: String, CodingKey {
        case topics
        case mutedTopics = "muted_topics"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        mutedTopics = c.lossyList(String.self, forKey: .mutedTopics)
        topics = c.lossyList(AroundYouTopicDTO.self, forKey: .topics)
    }
}

public struct AroundYouPreferencesBody: Encodable, Sendable, Hashable {
    public let mutedTopics: [String]

    enum CodingKeys: String, CodingKey {
        case mutedTopics = "muted_topics"
    }
}

/// Why a source doesn't belong: not_local, low_quality or broken_link.
public struct AroundYouSourceFeedbackBody: Encodable, Sendable, Hashable {
    public let reason: String
}

/// `{ ok: true }`.
public struct AroundYouOkDTO: Decodable, Sendable, Hashable {
    public let ok: Bool?
}

// MARK: - Today's briefing rows

/// "Top local briefs around you" in the At home briefing card (`GET /api/hub/today`, `local_briefs`).
public struct AroundYouLocalBriefDTO: Decodable, Sendable, Hashable, Identifiable {
    public let storyId: String
    public let postId: String?
    public let headline: String
    public let topicLabel: String?
    public let sourceCount: Int
    public let link: String?

    public var id: String {
        storyId
    }

    enum CodingKeys: String, CodingKey {
        case headline, link
        case storyId = "story_id"
        case postId = "post_id"
        case topicLabel = "topic_label"
        case sourceCount = "source_count"
    }

    /// The same row from one of the magazine's cards (At home's briefs for the place Today shows).
    public init(card: AroundYouStoryCardDTO) {
        storyId = card.id
        postId = card.postId
        headline = card.headline
        topicLabel = card.topicLabel.isEmpty ? nil : card.topicLabel
        sourceCount = card.sourceCount
        link = nil
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        storyId = try c.decode(String.self, forKey: .storyId)
        headline = try c.decode(String.self, forKey: .headline)
        postId = c.lenient(String.self, forKey: .postId)
        topicLabel = c.lenient(String.self, forKey: .topicLabel)
        sourceCount = c.lenient(Int.self, forKey: .sourceCount) ?? 0
        link = c.lenient(String.self, forKey: .link)
    }
}

/// The briefing's local briefs, row by row: a row this build can't read is left out, and a list that isn't one reads
/// as empty, so the briefing itself always decodes.
public struct AroundYouLocalBriefs: Decodable, Sendable, Hashable {
    public let items: [AroundYouLocalBriefDTO]

    public init(from decoder: any Decoder) throws {
        items = (try? LossyList<AroundYouLocalBriefDTO>(from: decoder).items) ?? []
    }
}
