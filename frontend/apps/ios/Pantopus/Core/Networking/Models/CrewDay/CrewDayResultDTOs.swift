//
//  CrewDayResultDTOs.swift
//  Pantopus
//
//  How a crew's finished days went, and every dollar of one of them (`backend/services/crewDay/results.js`, `statement.js`). For
//  whoever may see money there. Every sum comes from the server; nothing here adds up.
//

import Foundation

/// What a day cost the crew, by its own word.
struct CrewDayOwnCostsDTO: Decodable, Hashable {
    @KeptPart var workCents: Int?
    @KeptPart var tripCents: Int?
    @KeptPart var minutes: Int?
    @KeptPart var note: String?
    /// Who can read it.
    @KeptPart var text: String?

    var isEmpty: Bool {
        workCents == nil && tripCents == nil && minutes == nil && (note ?? "").isEmpty
    }

    private enum CodingKeys: String, CodingKey {
        case minutes, note, text
        case workCents = "work_cents"
        case tripCents = "trip_cents"
    }
}

/// `PUT /:id/own-costs`: all of it at once. With nothing in it what was there is taken away for good.
struct CrewDayOwnCostsBody: Encodable, Hashable {
    var workCents: Int?
    var tripCents: Int?
    var minutes: Int?
    var note: String?

    var isEmpty: Bool {
        workCents == nil && tripCents == nil && minutes == nil && note == nil
    }

    private enum CodingKeys: String, CodingKey {
        case minutes, note
        case workCents = "work_cents"
        case tripCents = "trip_cents"
    }
}

struct CrewDayResultDTO: Decodable, Hashable, Identifiable {
    @Kept var id: String
    @KeptPart var businessUserId: String?
    @Kept var streetText: String
    @Kept var dateText: String
    @Kept var homesText: String
    /// Nobody has paid yet.
    @Kept var estimate: Bool
    /// False while anything can still change.
    @Kept var settled: Bool
    @Kept var netCents: Int
    @Kept var taxCents: Int
    /// Who collected the sales tax, in the server's words; nil while that isn't known.
    @KeptPart var taxNote: String?
    let ownCosts: CrewDayOwnCostsDTO
    /// Nil without costs of its own.
    @KeptPart var leftCents: Int?
    @Kept var resultCents: Int
    @Kept var resultLine: String
    @KeptPart var crewMinutes: Int?
    /// Whether those are the hours the crew said, or the time at the homes.
    @KeptPart var minutesText: String?
    @KeptPart var perHourCents: Int?
    @Kept var notes: [String]
    @KeptPart var working: CrewDayWorkingDTO?
    // What the day was worth beside its sums (`CrewDayWorthDTOs.swift`); an older server sends none of it.
    @KeptPart var tries: Fact?
    @KeptPart var between: Fact?
    @KeptList var given: [Given]
    @KeptList var fees: [Fee]
    @KeptList var compare: [Way]
    /// Why there is nothing to compare yet.
    @KeptPart var compareText: String?
    @Kept var assumed: [String]

    private enum CodingKeys: String, CodingKey {
        case id, estimate, settled, notes, working, tries, between, given, fees, compare, assumed
        case compareText = "compare_text"
        case businessUserId = "business_user_id"
        case streetText = "street_text"
        case dateText = "date_text"
        case homesText = "homes_text"
        case netCents = "net_cents"
        case taxCents = "tax_cents"
        case taxNote = "tax_note"
        case ownCosts = "own_costs"
        case leftCents = "left_cents"
        case resultCents = "result_cents"
        case resultLine = "result_line"
        case crewMinutes = "crew_minutes"
        case minutesText = "minutes_text"
        case perHourCents = "per_hour_cents"
    }
}

/// `GET /business/:id/results`: the newest first; `nextBefore` goes back for more.
struct CrewDayResultsDTO: Decodable, Hashable {
    @KeptList var days: [CrewDayResultDTO]
    @KeptPart var nextBefore: String?
    @Kept var text: String

    private enum CodingKeys: String, CodingKey {
        case days, text
        case nextBefore = "next_before"
    }
}

struct CrewDayResultAnswer: Decodable {
    let result: CrewDayResultDTO
}

/// `GET /:id/statement`. The lines add up to `net` to the cent; what is taken off is negative.
struct CrewDayStatementDTO: Decodable, Hashable {
    struct State: Decodable, Hashable {
        /// `estimate`, `waiting`, `on_its_way`, `paid_out` or `delayed`.
        @Kept var key: String
        @Kept var title: String
        @Kept var amountCents: Int
        @Kept var text: String

        private enum CodingKeys: String, CodingKey {
            case key, title, text
            case amountCents = "amount_cents"
        }
    }

    struct Line: Decodable, Hashable {
        @Kept var key: String
        @Kept var label: String
        @Kept var amountCents: Int

        private enum CodingKeys: String, CodingKey {
            case key, label
            case amountCents = "amount_cents"
        }
    }

    /// Tax, or homes that haven't paid: one sentence.
    struct Words: Decodable, Hashable {
        @Kept var text: String
    }

    struct Delayed: Decodable, Hashable {
        @Kept var text: String
        @Kept var homes: [String]
    }

    struct Payout: Decodable, Hashable {
        /// `none`, `waiting`, `paused`, `disputed` or `sent`.
        @Kept var key: String
        @Kept var text: String
    }

    /// "Home A": never a name or an address.
    struct Home: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var label: String
        @KeptPart var state: String?
        @KeptPart var movedText: String?
        /// Which rate it was, and why.
        @KeptPart var basisText: String?
        @KeptPart var paidCents: Int?
        @Kept var refundedCents: Int
        @KeptPart var feeCents: Int?
        @KeptPart var cardFeeCents: Int?
        /// Sales tax that Pantopus collects itself.
        @Kept var taxWithheldCents: Int
        @KeptPart var netCents: Int?
        /// False: an estimate.
        @Kept var final: Bool
        /// Whether it is in the lines.
        @Kept var counted: Bool
        /// Its share isn't known yet, so none of its amounts is one. `state` says so.
        @Kept var working: Bool
        let payout: Payout

        private enum CodingKeys: String, CodingKey {
            case id, label, state, final, counted, working, payout
            case movedText = "moved_text"
            case basisText = "basis_text"
            case paidCents = "paid_cents"
            case refundedCents = "refunded_cents"
            case feeCents = "fee_cents"
            case cardFeeCents = "card_fee_cents"
            case taxWithheldCents = "tax_withheld_cents"
            case netCents = "net_cents"
        }
    }

    @Kept var title: String
    @Kept var visitText: String
    let state: State
    @KeptList var lines: [Line]
    @KeptPart var tax: Words?
    @KeptPart var delayed: Delayed?
    @KeptPart var open: Words?
    @KeptPart var working: CrewDayWorkingDTO?
    @KeptList var homes: [Home]
    /// False for whoever sees the money only: no home opens from here. Missing means yes, as before.
    @KeptPart var homesOpen: Bool?
    /// Why the crew's money takes longer than usual.
    @KeptPart var payoutNote: String?

    private enum CodingKeys: String, CodingKey {
        case title, state, lines, tax, delayed, open, working, homes
        case visitText = "visit_text"
        case homesOpen = "homes_open"
        case payoutNote = "payout_note"
    }
}

struct CrewDayStatementAnswer: Decodable {
    let statement: CrewDayStatementDTO
}
