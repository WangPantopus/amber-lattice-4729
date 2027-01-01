//
//  AITakenCareOfDTOs.swift
//  Pantopus
//
//  `GET /api/ai/taken-care-of` and what goes with it (`docs/product/autopilot-v2/10-first-part-contract.md`, sections 4
//  and 5): what Pantopus does for the person, with the page about each thing. The words are the server's.
//

import Foundation

public struct AITakenCareOfResponse: Decodable, Sendable, Hashable {
    public struct Paused: Decodable, Sendable, Hashable {
        public let line: String
    }

    /// "Going away?", for whoever has `home_while_away`.
    public struct AwayRow: Decodable, Sendable, Hashable {
        public let title: String
        public let line: String?
        public let link: String
    }

    /// Everything is paused: what has stopped, and what goes on.
    public let paused: Paused?
    /// The length of `comingUp`.
    public let count: Int
    /// Nothing in any section, now or earlier.
    public let empty: Bool
    public let comingUp: [AITakenCareRowDTO]
    public let doneToday: [AITakenCareReceiptDTO]
    /// What was done couldn't be read.
    public let doneProblem: String?
    public let hasEarlier: Bool
    public let off: [AITakenCareRowDTO]
    public let awayRow: AwayRow?
    /// The person has the deal agent: Pause all then says first what it stops.
    public let deals: Bool
    /// "Your December", in the month after, when something was completed in it.
    public let recap: DealRecapRow?
    /// One question, one suggestion and the week behind, for people with `deal_learning`.
    public let learning: LearningBlock?

    fileprivate enum CodingKeys: String, CodingKey {
        case paused, count, empty, off, deals, recap, learning
        case comingUp = "coming_up"
        case doneToday = "done_today"
        case doneProblem = "done_problem"
        case hasEarlier = "has_earlier"
        case awayRow = "away_row"
    }
}

public extension AITakenCareOfResponse {
    init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        paused = try container.decodeIfPresent(Paused.self, forKey: .paused)
        comingUp = try container.decodeIfPresent([AITakenCareRowDTO].self, forKey: .comingUp) ?? []
        count = try container.decodeIfPresent(Int.self, forKey: .count) ?? comingUp.count
        empty = try container.decodeIfPresent(Bool.self, forKey: .empty) ?? false
        doneToday = try container.decodeIfPresent([AITakenCareReceiptDTO].self, forKey: .doneToday) ?? []
        doneProblem = try container.decodeIfPresent(String.self, forKey: .doneProblem)
        hasEarlier = try container.decodeIfPresent(Bool.self, forKey: .hasEarlier) ?? false
        off = try container.decodeIfPresent([AITakenCareRowDTO].self, forKey: .off) ?? []
        awayRow = container.lenient(AwayRow.self, forKey: .awayRow)
        deals = (try? container.decodeIfPresent(Bool.self, forKey: .deals)) ?? false
        recap = container.lenient(DealRecapRow.self, forKey: .recap)
        learning = container.lenient(LearningBlock.self, forKey: .learning).flatMap { $0.isEmpty ? nil : $0 }
    }
}

/// One thing Pantopus does for the person, and the page about it.
public extension AITakenCareOfResponse {
    /// Something for "Done today", or before it.
    var hasDone: Bool {
        hasEarlier || !doneToday.isEmpty || doneProblem != nil || learning?.again != nil || learning?.week != nil
    }
}

public struct AITakenCareRowDTO: Decodable, Sendable, Hashable, Identifiable {
    public struct Detail: Decodable, Sendable, Hashable {
        public let sentence: String
        /// "Next: Saturday at 10:30 AM".
        public let next: String?
        public let note: String?
    }

    /// Something it did.
    public struct Time: Decodable, Sendable, Hashable {
        public let day: String
        public let line: String
        public let link: String?
    }

    /// Asked first, with these words.
    public struct Confirm: Decodable, Sendable, Hashable {
        public let title: String
        public let body: String
        public let yes: String
        public let no: String
    }

    /// A button on its page (section 4.1). One this app doesn't know is left out.
    public struct Control: Decodable, Sendable, Hashable, Identifiable {
        public enum Kind: String, Sendable {
            case pause
            case turnOn = "turn_on"
            case extend
            case deleteRule = "delete_rule"
            case cancelCheckBack = "cancel_check_back"
            case deleteAlert = "delete_alert"
            /// What was asked of someone at home, before they answer: `targetId` is the message.
            case takeBackAsk = "take_back_ask"
            /// A refund asked of a shop, before it answers: `targetId` is the order.
            case takeBackRefund = "take_back_refund"
            /// The message to a plan's group: `targetId` is the plan.
            case tellGroup = "plan_tell_open"
            /// A table asked for at a café: `targetId` is the request.
            case tableWithdraw = "table_withdraw"
            case tableLetGo = "table_let_go"
            case open
            /// A deal's own (`docs/product/deal-agent/02-pilot-contract.md`, section 11): `targetId` is the deal.
            case dealOpen = "deal_open"
            case dealEdit = "deal_edit"
            case dealPause = "deal_pause"
            case dealResume = "deal_resume"
            case dealEnd = "deal_end"
            /// "See the settled terms": opens the discussion, or the list of them.
            case dealTalk = "deal_talk"
            /// Something that repeats: each opens the sheet with what is saved.
            case repeatEdit = "repeat_edit"
            case repeatResume = "repeat_resume"
            case repeatAgain = "repeat_again"
            /// A search of the home this person joined (`docs/product/deal-agent/11-household-search-contract.md`): `targetId` is it.
            case homeOpen = "home_open"
            case homeLeave = "home_leave"
        }

        public let kind: String
        public let label: String
        /// `plain`, `filled` or `destructive`.
        public let style: String?
        /// What it is sent about.
        public let targetId: String?
        public let link: String?
        /// Also on the row itself, in Off.
        public let onRow: Bool?
        public let confirm: Confirm?
        /// With `plan_tell_open`: what the group is told about.
        public let about: String?
        public let requestId: String?

        public var id: String {
            kind
        }

        /// Nil for one this app doesn't know, or that lacks what it is sent with.
        public var known: Kind? {
            guard let kind = Kind(rawValue: kind) else { return nil }
            return ([.open, .dealOpen, .dealTalk, .homeOpen].contains(kind) ? link : targetId) == nil ? nil : kind
        }

        private enum CodingKeys: String, CodingKey {
            case kind, label, style, link, confirm, about
            case requestId = "request_id"
            case targetId = "id"
            case onRow = "on_row"
        }
    }

    public let id: String
    /// `weekly_plan`, `pickup_reminder`, `repeating_plan`, `check_back`, `plan_alert`, `home_ask`, `refund_ask`,
    /// `plan_weather`, `table`, `deal_work`, `deal_bids`, `deal_buy`, `deal_sell`, `deal_repeat` or `deal_home`.
    public let kind: String
    public let title: String
    /// What happens next, or why it is off.
    public let line: String
    /// `on`, `paused` or `off`.
    public let state: String?
    public let detail: Detail
    /// At most five, newest first.
    public let lately: [Time]?
    public let controls: [Control]?
    /// A deal has a page of its own: this is its id.
    public let dealId: String?
    /// Counts up with each change of a deal's terms or state.
    public let revision: Int?
    /// On a plan's row: `dry`, `likely` (rain or snow), or nil.
    public let weather: String?
    /// What a deal did so far, from what is on record.
    public let progress: DealProgress?
    /// "Shared with your home", on its owner's own row.
    public let homeLine: String?
    /// Only while this person's decision is what is missing.
    public let badge: DealBadge?

    private enum CodingKeys: String, CodingKey {
        case id, kind, title, line, state, detail, lately, controls, weather, revision, progress, badge
        case homeLine = "home_line"
        case dealId = "deal_id"
    }

    /// A table asked for at a café has a page of its own: the request's id.
    public var tableId: String? {
        guard kind == "table" else { return nil }
        let link = controls?.first { $0.known == .open }?.link.flatMap(URL.init(string:))?.lastPathComponent
        let target = controls?.first { $0.known == .tableWithdraw || $0.known == .tableLetGo }?.targetId
        return [link, target].compactMap { $0.flatMap(UUID.init(uuidString:))?.uuidString.lowercased() }.first
    }

    /// A search of the home that this person joined has a page of its own too.
    public var homeSearchId: String? {
        guard kind == "deal_home" else { return nil }
        return controls?.first { $0.known == .homeOpen || $0.known == .homeLeave }?.targetId
    }

    /// The buttons this app has, in the server's order.
    public var buttons: [Control] {
        (controls ?? []).filter { $0.known != nil }
    }
}

/// Something done: today's on the page, the rest under "Earlier".
public struct AITakenCareReceiptDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    /// A row's kind, or `card` for something the person approved in Ask Pantopus.
    public let kind: String
    public let title: String
    public let line: String
    /// "Today", "Yesterday", "Monday, December 21".
    public let day: String
    public let link: String?
}

/// `GET /api/ai/taken-care-of/earlier`: everything done before today, newest first.
public struct AITakenCareEarlierResponse: Decodable, Sendable, Hashable {
    public let items: [AITakenCareReceiptDTO]
    /// Passed back as it is; nil at the end.
    public let nextBefore: String?

    private enum CodingKeys: String, CodingKey {
        case items
        case nextBefore = "next_before"
    }
}
