//
//  TableRequestDTOs.swift
//  Pantopus
//
//  Asking a café on Pantopus for a table (`docs/product/autopilot-v2/15-friends-and-plans-contract.md`, section 6). The café
//  sees a first name, the group's size, the day and the time, and nothing else. No money moves.
//

import Foundation

public struct TableActionDTO: Decodable, Sendable, Hashable, Identifiable {
    public enum Kind: String, Sendable {
        case take = "table_take"
        case letGo = "table_let_go"
        case withdraw = "table_withdraw"
        /// "Ask for noon instead": the plan has moved. The old table goes back in the same step.
        case askAgain = "table_ask_again"
        case elsewhere = "table_elsewhere"
        case tell = "plan_tell_open"
        case change = "plan_change"
        case open
        // The café's own.
        case hold = "table_hold"
        case otherTime = "table_other_time"
        case no = "table_no"
        case takeBack = "table_take_back"
        case stop = "table_stop"
        /// "Keep it", to "Let the table go too?" right after a change.
        case keep
        /// "Keep it", for a table that doesn't fit its plan any more.
        case keepAll = "table_keep"
    }

    public let kind: String
    public let label: String
    public let style: String?
    public let requestId: String?
    public let link: String?
    public let planId: String?
    /// With `plan_change`: the time to fill in, or that it opens at its places.
    public let startsAt: String?
    public let place: Bool?
    public let about: String?
    /// With `table_elsewhere`: what to ask another café for. With `table_ask_again`: the plan's new time.
    public let at: String?
    public let people: Int?
    /// With `keep` and `table_keep`: which change of the plan was read, sent back as it came.
    public let change: JSONValue?

    public var id: String {
        kind
    }

    /// Nil for one this app doesn't know: it is left out.
    public var known: Kind? {
        Kind(rawValue: kind)
    }

    init(_ kind: Kind, _ label: String, requestId: String? = nil) {
        self.kind = kind.rawValue
        self.label = label
        self.requestId = requestId
        (style, link, planId, startsAt, place, about, at, people, change) = (nil, nil, nil, nil, nil, nil, nil, nil, nil)
    }

    private enum CodingKeys: String, CodingKey {
        case kind, label, style, link, place, about, at, people, change
        case requestId = "request_id"
        case planId = "plan_id"
        case startsAt = "starts_at"
    }
}

/// One request, as the person who asked reads it.
public struct TableRequestDTO: Decodable, Sendable, Hashable, Identifiable {
    public struct Named: Decodable, Sendable, Hashable {
        public let id: String
        public let name: String
    }

    /// The plan goes on at another time than the table's.
    public struct Moved: Decodable, Sendable, Hashable {
        /// "Your plan on Saturday is at noon now. This table is for 10:00 AM."
        public let line: String
        /// What asking again does to the old table, or why the café can't be asked.
        public let note: String?
    }

    public enum State: String, Sendable {
        case asked, held, taken, over, withdrawn
        case otherTime = "other_time"
        case saidNo = "said_no"
        case noAnswer = "no_answer"
        case letGo = "let_go"
        case fellThrough = "fell_through"

        /// Something ends by itself: the café's time to answer, or its hold.
        var waits: Bool {
            self == .asked || self == .held || self == .otherTime
        }
    }

    public let id: String
    public let state: String
    public let business: Named
    public let location: Named?
    public let title: String
    public let line: String?
    public let facts: [String]
    public let at: String
    public let people: Int
    public let planId: String?
    /// When what is waited for, or held, ends.
    public let endsAt: String?
    public let moved: Moved?
    public let actions: [TableActionDTO]

    public var known: State? {
        State(rawValue: state)
    }

    private enum CodingKeys: String, CodingKey {
        case id, state, business, location, title, line, facts, at, people, moved, actions
        case planId = "plan_id"
        case endsAt = "ends_at"
    }
}

public struct TableRequestResponse: Decodable, Sendable {
    public let request: TableRequestDTO
}

/// Where this person may ask a business for a table; none when it can't be asked at all.
public struct TablePlacesResponse: Decodable, Sendable {
    public struct Place: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let name: String
        public let timeZone: String

        private enum CodingKeys: String, CodingKey {
            case id, name
            case timeZone = "time_zone"
        }
    }

    public let places: [Place]
}

/// What the café would see and until when it could answer. It sends nothing.
public struct TablePreviewDTO: Decodable, Sendable, Hashable {
    public let title: String
    public let line: String
    public let seesLine: String
    public let answerLine: String
    public let thenLine: String?
    public let nothingLine: String?

    private enum CodingKeys: String, CodingKey {
        case title, line
        case seesLine = "sees_line"
        case answerLine = "answer_line"
        case thenLine = "then_line"
        case nothingLine = "nothing_line"
    }
}

public struct TableAskBody: Encodable, Sendable, Hashable {
    public let businessId: String
    public let locationId: String?
    public let at: String
    public let people: Int
    public let planId: String?
    /// The same one twice asks once.
    public var clientRequestId: String?

    private enum CodingKeys: String, CodingKey {
        case at, people
        case businessId = "business_id"
        case locationId = "location_id"
        case planId = "plan_id"
        case clientRequestId = "client_request_id"
    }
}

/// `POST /api/table-requests/:id/ask-again`.
public struct TableAgainBody: Encodable, Sendable, Hashable {
    public let at: String
    /// The same one twice asks once.
    public let clientRequestId: String

    private enum CodingKeys: String, CodingKey {
        case at
        case clientRequestId = "client_request_id"
    }
}

/// `table_row` on a plan, for its host alone: how the table at its café stands, or that one can be asked for.
public struct PlanTableRowDTO: Decodable, Sendable, Hashable {
    /// With `can_ask`: what the sheet is opened with.
    public struct Ask: Decodable, Sendable, Hashable, Identifiable {
        public let businessId: String
        public let businessName: String
        public let locationId: String
        public let timeZone: String
        public let planId: String?
        public let at: String
        public let people: Int

        public var id: String {
            "\(businessId)|\(at)"
        }

        private enum CodingKeys: String, CodingKey {
            case at, people
            case businessId = "business_id"
            case businessName = "business_name"
            case locationId = "location_id"
            case timeZone = "time_zone"
            case planId = "plan_id"
        }
    }

    public let state: String
    public let title: String
    public let line: String?
    public let link: String?
    public let ask: Ask?
}

/// "Let the table go too?", after the host moved or canceled a plan that a café has a table for.
public struct TableQuestionDTO: Decodable, Sendable, Hashable {
    public let title: String
    public let line: String
    public let actions: [TableActionDTO]
    /// A list only so that a question can hold another one.
    private let following: [TableQuestionDTO]

    /// The same about the next café's table: asked once this one is answered.
    public var next: TableQuestionDTO? {
        following.first
    }

    /// The button that lets it go, with the request it is about.
    var letsGo: TableActionDTO? {
        actions.first { ($0.known == .letGo || $0.known == .withdraw) && $0.requestId != nil }
    }

    private enum CodingKeys: String, CodingKey {
        case title, line, actions, next
    }

    /// "Alder Cup just said yes. It is holding the table. Let it go?", with what was still to be asked after it.
    init(_ confirm: StorefrontFailure.Confirm, requestId: String, next: TableQuestionDTO?) {
        title = confirm.title
        line = confirm.line ?? ""
        actions = [TableActionDTO(.letGo, confirm.yes, requestId: requestId), TableActionDTO(.keep, confirm.no)]
        following = [next].compactMap(\.self)
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        title = try c.decode(String.self, forKey: .title)
        line = try c.decode(String.self, forKey: .line)
        actions = c.lossyList(TableActionDTO.self, forKey: .actions)
        following = [c.lenient(TableQuestionDTO.self, forKey: .next)].compactMap(\.self)
    }
}

// MARK: - The café's side

/// The same request, as the café reads it.
public struct CafeTableDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let state: String
    public let title: String
    public let line: String
    /// "Maya, group of 7".
    public let from: String
    /// Which of the business's places it is for.
    public let place: String?
    /// Where it stands: "Held for Maya until Friday at noon".
    public let note: String?
    public let answerLine: String?
    public let nothingLine: String?
    public let at: String
    public let timeZone: String
    /// The proposed end of the hold, which the café can change.
    public let holdUntil: String?
    public let holdUntilLine: String?
    /// For someone who may not turn requests off.
    public let stopLine: String?
    public let actions: [TableActionDTO]

    public var isAsked: Bool {
        state == TableRequestDTO.State.asked.rawValue
    }

    /// "Saturday at 9:00 AM", and under it which place.
    var whenAndWhere: String {
        [line, place].compactMap(\.self).joined(separator: "\n")
    }

    /// "Maya, 2 people, Saturday at 9:00 AM" says who by itself.
    var noteNamesThem: Bool {
        note?.hasPrefix("\(firstName),") == true
    }

    /// "Maya".
    var firstName: String {
        String(from.prefix { $0 != "," && $0 != " " })
    }

    func action(_ kind: TableActionDTO.Kind) -> TableActionDTO? {
        actions.first { $0.known == kind }
    }

    private enum CodingKeys: String, CodingKey {
        case id, state, title, line, from, note, at, actions, place
        case answerLine = "answer_line"
        case nothingLine = "nothing_line"
        case timeZone = "time_zone"
        case holdUntil = "hold_until"
        case holdUntilLine = "hold_until_line"
        case stopLine = "stop_line"
    }
}

extension CafeTableDTO {
    /// After "We can't" it is gone from the café's list; its page still says what was said, in the server's words where it
    /// has some.
    func saidNo(_ words: String?) -> CafeTableDTO {
        CafeTableDTO(
            id: id,
            state: TableRequestDTO.State.saidNo.rawValue,
            title: title.replacingOccurrences(of: "?", with: ""),
            line: line,
            from: from,
            place: place,
            note: words ?? "\(firstName) was told that you can\u{2019}t",
            answerLine: nil,
            nothingLine: nil,
            at: at,
            timeZone: timeZone,
            holdUntil: nil,
            holdUntilLine: nil,
            stopLine: nil,
            actions: []
        )
    }
}

public struct CafeTablesResponse: Decodable, Sendable {
    public let requests: [CafeTableDTO]
}

/// An answer that ends a request for the café gives none back.
public struct CafeTableResponse: Decodable, Sendable {
    public let request: CafeTableDTO?
    /// After its no: "Maya was told that you can't".
    public let note: String?
}

public struct CafeTableAnswerBody: Encodable, Sendable, Hashable {
    public enum Answer: String, Encodable, Sendable {
        case hold, no, stop
        case otherTime = "other_time"
        case takeBack = "take_back"
    }

    public let answer: Answer
    public var at: String?
    public var until: String?
}
