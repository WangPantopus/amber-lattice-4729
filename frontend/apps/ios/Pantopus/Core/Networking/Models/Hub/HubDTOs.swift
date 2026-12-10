//
//  HubDTOs.swift
//  Pantopus
//
//  DTOs for the hub endpoints in `backend/routes/hub.js`. All field names
//  are preserved from the route responses (snake_case and camelCase both
//  appear verbatim; the decoder uses per-field coding keys, not
//  convertFromSnakeCase, so surprising case changes never happen).
//

import Foundation

// MARK: - Hub Today (GET /api/hub/today — backend/routes/hub.js:596)

/// Typed payload for `GET /api/hub/today`; it backs the Today briefing.
///
/// IMPORTANT: the route serializes this object at the TOP LEVEL on success
/// (`res.json(result)` in `routes/hub.js`, where `result` is the
/// orchestrator payload — see `getHubToday` in `providerOrchestrator.js`).
/// There is no `today` wrapper key. The only wrapped shape is the failure
/// path `{ today: null, error: "CONTEXT_UNAVAILABLE" }`, and the no-location
/// path sets `display_mode: "hidden"` — both are surfaced here so the
/// view-model can show the error chrome.
public struct HubTodayPayload: Decodable, Sendable, Hashable {
    public let location: TodayLocation?
    public let summary: String?
    /// `hidden` when no usable location is configured; `standard` /
    /// `prominent` otherwise.
    public let displayMode: String?
    public let weather: TodayWeather?
    public let aqi: TodayAQI?
    public let alerts: [TodayAlert]?
    public let signals: [TodaySignalDTO]?
    public let seasonal: TodaySeasonal?
    /// Present only on the failure path (`CONTEXT_UNAVAILABLE`).
    public let error: String?
    /// "Top local briefs around you" (Around you Magazine, 2026-12-02): up to two of the place's briefs, muted topics
    /// left out; nil from a server before them. A `var`, so a payload made in code needn’t name it.
    public var localBriefs: AroundYouLocalBriefs?

    /// True when the payload carries a renderable briefing (not the error
    /// or hidden-location path).
    public var isRenderable: Bool {
        error == nil && displayMode != "hidden"
    }

    private enum CodingKeys: String, CodingKey {
        case location, summary
        case displayMode = "display_mode"
        case weather, aqi, alerts, signals, seasonal, error
        case localBriefs = "local_briefs"
    }

    public struct TodayLocation: Decodable, Sendable, Hashable {
        public var source: String?
        public let label: String?
        public let timezone: String?
        public let latitude: Double?
        public let longitude: Double?
    }

    public struct TodayWeather: Decodable, Sendable, Hashable {
        public let currentTempF: Double?
        public let conditionCode: String?
        public let conditionLabel: String?
        public let highF: Double?
        public let lowF: Double?
        public let precipitationNext6h: Bool?
        /// Today's sunrise and sunset (UTC ISO 8601) from the daily forecast.
        public let sunriseUtc: String?
        public let sunsetUtc: String?

        private enum CodingKeys: String, CodingKey {
            case currentTempF = "current_temp_f"
            case conditionCode = "condition_code"
            case conditionLabel = "condition_label"
            case highF = "high_f"
            case lowF = "low_f"
            case precipitationNext6h = "precipitation_next_6h"
            case sunriseUtc = "sunrise_utc"
            case sunsetUtc = "sunset_utc"
        }
    }

    public struct TodayAQI: Decodable, Sendable, Hashable {
        public let index: Int?
        public let category: String?
        public let isNoteworthy: Bool?

        private enum CodingKeys: String, CodingKey {
            case index, category
            case isNoteworthy = "is_noteworthy"
        }
    }

    public struct TodayAlert: Decodable, Sendable, Hashable {
        public let id: String?
        public let severity: String?
        public let title: String?
        public let startsAt: String?
        public let endsAt: String?

        private enum CodingKeys: String, CodingKey {
            case id, severity, title
            case startsAt = "starts_at"
            case endsAt = "ends_at"
        }
    }

    /// `data` is provider-specific (untyped on the wire) and unused by the
    /// briefing, so the decoder simply ignores it. `action` is a `{label,
    /// route}` object on bill, task, calendar, pickup, mail, gig and
    /// local-update signals (declared as a String, it failed the whole
    /// payload); it's read leniently, for the mail line's route to the Mail tab.
    public struct TodaySignalDTO: Decodable, Sendable, Hashable {
        public let kind: String?
        public let label: String?
        public let detail: String?
        public let urgency: String?
        /// The signal's button: `{ label, route }` (the mail line's is `/app/mailbox`).
        public let action: SignalAction?

        init(kind: String?, label: String?, detail: String?, urgency: String?, action: SignalAction? = nil) {
            self.kind = kind
            self.label = label
            self.detail = detail
            self.urgency = urgency
            self.action = action
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            kind = try c.decodeIfPresent(String.self, forKey: .kind)
            label = try c.decodeIfPresent(String.self, forKey: .label)
            detail = try c.decodeIfPresent(String.self, forKey: .detail)
            urgency = try c.decodeIfPresent(String.self, forKey: .urgency)
            action = try? c.decodeIfPresent(SignalAction.self, forKey: .action)
        }

        private enum CodingKeys: String, CodingKey {
            case kind, label, detail, urgency, action
        }
    }

    public struct SignalAction: Decodable, Sendable, Hashable {
        public let label: String?
        public let route: String?
    }

    public struct TodaySeasonal: Decodable, Sendable, Hashable {
        public let season: String?
        public let tip: String?
    }
}

// MARK: - Today's long brief (GET /api/hub/today/brief, 2026-12-04)

/// `GET /api/hub/today/brief`: the brief alone, for the Today tab (which never reads all of `GET /api/hub/today`), and
/// the Around you stories it lists, which "Top local briefs around you" under it leaves out.
public struct HubTodayBriefResponse: Decodable, Sendable, Hashable {
    /// Nil where there is no place, or the brief couldn't be read in time.
    public let morningBrief: HubMorningBrief?
    /// Story ids, lowercased.
    public let listedStoryIds: Set<String>

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        morningBrief = c.lenient(HubMorningBrief.self, forKey: .morningBrief)
        listedStoryIds = Set(c.lossyList(String.self, forKey: .listedStoryIds).map { $0.lowercased() })
    }

    private enum CodingKeys: String, CodingKey {
        case morningBrief = "morning_brief"
        case listedStoryIds = "listed_story_ids"
    }
}

/// "Your day" in At home's top card: groups of one-fact lines, each with its source, and the once-only question of what
/// the brief watches for. Read leniently: a part this build can't read is left out, and a brief that isn't an object
/// reads as empty, so Today's payload always decodes.
public struct HubMorningBrief: Decodable, Sendable, Hashable {
    public let title: String
    /// The brief's day in the place's zone, `YYYY-MM-DD`.
    public let date: String?
    public let groups: [Group]
    /// Nil where the server doesn't ask (no home, say).
    public let question: Question?

    public struct Group: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let title: String
        public let lines: [Line]

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            title = c.lenient(String.self, forKey: .title) ?? ""
            lines = c.lossyList(Line.self, forKey: .lines)
        }

        private enum CodingKeys: String, CodingKey { case id, title, lines }
    }

    public struct Line: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let text: String
        public let source: Source?

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            text = try c.decode(String.self, forKey: .text)
            source = c.lenient(Source.self, forKey: .source)
        }

        private enum CodingKeys: String, CodingKey { case id, text, source }
    }

    /// Where a line comes from: `feed` | `around_you` | `home`; `url` is the page an Around you line links to.
    public struct Source: Decodable, Sendable, Hashable {
        public let kind: String?
        public let label: String?
        public let url: String?
    }

    public struct Question: Decodable, Sendable, Hashable {
        /// True until the person answers (or says "Not now").
        public let ask: Bool
        public let choices: [Choice]

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            ask = c.lenient(Bool.self, forKey: .ask) ?? false
            choices = c.lossyList(Choice.self, forKey: .choices)
        }

        private enum CodingKeys: String, CodingKey { case ask, choices }
    }

    /// `kids:under_5` | `kids:school_age` | `kids:teens` | `roads:<road>` | `outdoors` | `pets` | `government`.
    public struct Choice: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let label: String
        public let selected: Bool

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            label = try c.decode(String.self, forKey: .label)
            selected = c.lenient(Bool.self, forKey: .selected) ?? false
        }

        private enum CodingKeys: String, CodingKey { case id, label, selected }
    }

    public init(from decoder: any Decoder) throws {
        guard let c = try? decoder.container(keyedBy: CodingKeys.self) else {
            title = ""
            date = nil
            groups = []
            question = nil
            return
        }
        title = c.lenient(String.self, forKey: .title) ?? ""
        date = c.lenient(String.self, forKey: .date)
        groups = c.lossyList(Group.self, forKey: .groups).filter { !$0.lines.isEmpty }
        question = c.lenient(Question.self, forKey: .question)
    }

    private enum CodingKeys: String, CodingKey { case title, date, groups, question }
}

// MARK: - Briefing delivery (GET /api/hub/briefings/:id — backend/routes/hub.js:612)

/// `GET /api/hub/briefings/:id` envelope — `{ briefing: … }`.
public struct BriefingDeliveryResponse: Decodable, Sendable, Hashable {
    public let briefing: BriefingDeliveryDTO
    /// The briefing's "Top local briefs around you" (Around you Magazine); nil from a server before them.
    public var localBriefs: AroundYouLocalBriefs?

    private enum CodingKeys: String, CodingKey {
        case briefing
        case localBriefs = "local_briefs"
    }
}

/// One stored Morning/Evening Briefing delivery. Selected columns are listed
/// verbatim at `backend/routes/hub.js:622`; `signals_snapshot` is a jsonb
/// array whose element shape matches `HubTodayPayload.TodaySignalDTO`.
public struct BriefingDeliveryDTO: Decodable, Sendable, Hashable {
    public let id: String
    public let briefingDateLocal: String?
    /// `morning` | `evening`.
    public let briefingKind: String?
    public let summaryText: String?
    public let signalsSnapshot: [HubTodayPayload.TodaySignalDTO]?
    public let locationGeohash: String?
    public let compositionMode: String?
    public let status: String?
    public let deliveredAt: String?
    public let createdAt: String?

    private enum CodingKeys: String, CodingKey {
        case id
        case briefingDateLocal = "briefing_date_local"
        case briefingKind = "briefing_kind"
        case summaryText = "summary_text"
        case signalsSnapshot = "signals_snapshot"
        case locationGeohash = "location_geohash"
        case compositionMode = "composition_mode"
        case status
        case deliveredAt = "delivered_at"
        case createdAt = "created_at"
    }

    /// `signals_snapshot` is untyped jsonb written by the briefing composer,
    /// so a shape drift there must not take the whole briefing down —
    /// it decodes leniently and degrades to `nil`.
    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        briefingDateLocal = try container.decodeIfPresent(String.self, forKey: .briefingDateLocal)
        briefingKind = try container.decodeIfPresent(String.self, forKey: .briefingKind)
        summaryText = try container.decodeIfPresent(String.self, forKey: .summaryText)
        signalsSnapshot = try? container.decodeIfPresent(
            [HubTodayPayload.TodaySignalDTO].self,
            forKey: .signalsSnapshot
        )
        locationGeohash = try container.decodeIfPresent(String.self, forKey: .locationGeohash)
        compositionMode = try container.decodeIfPresent(String.self, forKey: .compositionMode)
        status = try container.decodeIfPresent(String.self, forKey: .status)
        deliveredAt = try container.decodeIfPresent(String.self, forKey: .deliveredAt)
        createdAt = try container.decodeIfPresent(String.self, forKey: .createdAt)
    }
}

// MARK: - Hub Discovery (GET /api/hub/discovery — backend/routes/hub.js:757)

/// `GET /api/hub/discovery` response envelope.
///
/// T5.4.1 — extended additively for the Discover hub screen: next to the
/// original `meta` line, the optional fields (`subtitle`, `price`, `rating`,
/// `verified`, `isFree`, `isWanted`, `createdAt`) carry the structured
/// payload the typed Discover hub rows render. Backend default for filters
/// and shape lives at `backend/routes/hub.js:757`.
public struct HubDiscoveryResponse: Decodable, Sendable, Hashable {
    public let items: [Item]

    public struct Item: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let type: String
        public let title: String
        public let meta: String
        public let category: String?
        public let avatarUrl: String?
        public let route: String

        // MARK: T5.4.1 additive fields

        /// Pre-rendered single-line subtitle for the typed-row layout.
        /// Falls back to `meta` at the call site if absent.
        public let subtitle: String?
        /// Display string for the price column (e.g. `$45`, `Free`,
        /// `Wanted`). Listings + gigs only.
        public let price: String?
        /// Numeric rating for the per-row star render (people +
        /// businesses).
        public let rating: Double?
        /// True for the chip-strip "Verified" filter — the backend
        /// derives this per-type (people: rating present; businesses:
        /// published profile).
        public let verified: Bool?
        /// True for `price == 0` listings/gigs — chip-strip "Free /
        /// wanted" filter on the client side.
        public let isFree: Bool?
        /// True for `is_wanted` listings — same chip-strip filter.
        public let isWanted: Bool?
        /// ISO-8601 created timestamp; the chip-strip "New today"
        /// filter uses this to keep items within 24h.
        public let createdAt: String?
    }
}
