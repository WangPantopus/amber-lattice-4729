//
//  AINeedsYouTodayDTOs.swift
//  Pantopus
//
//  `GET /api/ai/needs-you?view=today` (`docs/product/autopilot-v2/10-first-part-contract.md`, section 3): what needs the
//  person today, one thing first, in the server's order and words. Only while `taken_care_of` is on for them; with it off
//  the server gives the old answer, which has no `view`.
//

import Foundation

public struct AINeedsYouTodayResponse: Decodable, Sendable, Hashable {
    public struct Words: Decodable, Sendable, Hashable {
        public let title: String
        public let line: String?
    }

    /// Things that wait but that this app can't open.
    public struct Elsewhere: Decodable, Sendable, Hashable {
        public let count: Int
        public let line: String
    }

    public struct Group: Decodable, Sendable, Hashable {
        public let key: String
        public let title: String
    }

    /// "Pantopus is taking care of 3 things".
    public struct TakingCare: Decodable, Sendable, Hashable {
        public let count: Int
        public let paused: Bool
        public let line: String?
    }

    /// Today while they are away (`home_while_away`): "2 things on the list have nobody yet". Theirs alone.
    public struct Away: Decodable, Sendable, Hashable {
        public let title: String
        public let line: String?
        /// The trip it is about, for somebody away from two homes.
        public let link: String?
    }

    /// The time at home, where the phone tells another one.
    public struct HomeClock: Decodable, Sendable, Hashable {
        public let timeZone: String
        public let label: String
        /// Whose times this answer tells.
        public let timesLine: String?

        private enum CodingKeys: String, CodingKey {
            case label
            case timeZone = "time_zone"
            case timesLine = "times_line"
        }
    }

    /// `today`; nil means the switch is off for this person.
    public let view: String?
    public let asOf: String?
    /// `items`, `quiet` or `partial`.
    public let state: String?
    public let lead: AINeedsYouTodayItemDTO?
    public let more: [AINeedsYouTodayItemDTO]
    public let moreLine: String?
    /// The same line for an app that keeps another thing first than this answer's.
    public let moreLineKept: String?
    public let pageLine: String?
    public let groups: [Group]
    public let quiet: Words?
    public let problem: Words?
    public let elsewhere: Elsewhere?
    public let takingCare: TakingCare?
    /// One plan or event soon, while nothing needs the person (`finding_things`).
    public let idea: IdeaDTO?
    public let away: Away?
    public let homeClock: HomeClock?

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        view = try container.decodeIfPresent(String.self, forKey: .view)
        asOf = try container.decodeIfPresent(String.self, forKey: .asOf)
        state = try container.decodeIfPresent(String.self, forKey: .state)
        lead = try container.decodeIfPresent(AINeedsYouTodayItemDTO.self, forKey: .lead)
        more = try container.decodeIfPresent([AINeedsYouTodayItemDTO].self, forKey: .more) ?? []
        moreLine = try container.decodeIfPresent(String.self, forKey: .moreLine)
        moreLineKept = try container.decodeIfPresent(String.self, forKey: .moreLineKept)
        pageLine = try container.decodeIfPresent(String.self, forKey: .pageLine)
        groups = try container.decodeIfPresent([Group].self, forKey: .groups) ?? []
        quiet = try container.decodeIfPresent(Words.self, forKey: .quiet)
        problem = try container.decodeIfPresent(Words.self, forKey: .problem)
        elsewhere = try container.decodeIfPresent(Elsewhere.self, forKey: .elsewhere)
        takingCare = try container.decodeIfPresent(TakingCare.self, forKey: .takingCare)
        // Never the reason the day can't be read.
        idea = try? container.decodeIfPresent(IdeaDTO.self, forKey: .idea)
        away = try? container.decodeIfPresent(Away.self, forKey: .away)
        homeClock = try? container.decodeIfPresent(HomeClock.self, forKey: .homeClock)
    }

    private enum CodingKeys: String, CodingKey {
        case view, state, lead, more, groups, quiet, problem, elsewhere, idea, away
        case homeClock = "home_clock"
        case asOf = "as_of"
        case moreLine = "more_line"
        case moreLineKept = "more_line_kept"
        case pageLine = "page_line"
        case takingCare = "taking_care"
    }
}

/// One thing waiting (section 3.1).
public struct AINeedsYouTodayItemDTO: Decodable, Sendable, Hashable, Identifiable {
    /// One of the buttons (section 3.3). One this app doesn't know is left out.
    public struct Action: Decodable, Sendable, Hashable {
        /// `open`, `task_done`, `still_coming`, `pickup_days`, `week_not_now`,
        /// `booking_new_time_yes`, `booking_new_time_no`, `plan_tell_open`, `plan_change`,
        /// `table_take`, `table_let_go`, `table_withdraw`, `table_keep` or `table_elsewhere`.
        public let kind: String
        public let label: String
        /// `filled` or `plain`.
        public let style: String?
        public let link: String?
        public let homeId: String?
        public let taskId: String?
        public let planId: String?
        public let coming: Bool?
        public let weekId: String?
        public let bookingId: String?
        /// The suggested time that was on the screen.
        public let startAt: String?
        /// With `plan_tell_open`: `weather`, or `table` with the request that fell through.
        public let about: String?
        public let requestId: String?
        /// With `plan_change`: the time to fill in, or that it opens at its places.
        public let startsAt: String?
        public let place: Bool?
        /// With `table_elsewhere`: what to ask another café for.
        public let at: String?
        public let people: Int?
        /// With `table_keep`: which change of the plan was read, sent back as it came.
        public let change: JSONValue?

        private enum CodingKeys: String, CodingKey {
            case kind, label, style, link, coming, about, place, at, people, change
            case startsAt = "starts_at"
            case requestId = "request_id"
            case homeId = "home_id"
            case taskId = "task_id"
            case planId = "plan_id"
            case weekId = "week_id"
            case bookingId = "booking_id"
            case startAt = "start_at"
        }
    }

    public let id: String
    public let type: String
    /// A `key` of the answer's `groups`.
    public let group: String?
    public let title: String
    public let subtitle: String?
    /// "By 7:40".
    public let line: String?
    /// From this moment on the item isn't shown, even from a saved copy.
    public let hideAfter: String?
    public let link: String?
    public let subject: AINeedsYouItemDTO.Subject?
    public let actions: [Action]?

    private enum CodingKeys: String, CodingKey {
        case id, type, group, title, subtitle, line, link, subject, actions
        case hideAfter = "hide_after"
    }
}
