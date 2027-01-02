//
//  CrewDayProblemDTOs.swift
//  Pantopus
//
//  A household's report and what comes of it (`backend/services/crewDay/problems.js`): what the crew offers, the
//  household's answer, Pantopus support's decision and an appeal. Only that visit's money waits. No answer is never a yes.
//

import Foundation

/// A report as either side reads it; amounts come only to those who may see them.
struct CrewDayProblemDTO: Decodable, Hashable {
    struct Offer: Decodable, Hashable {
        @Kept var id: String
        /// `finish`, `lower_price` or `explain`.
        @Kept var kind: String
        /// `open`, `accepted`, `declined` or `replaced`; for the crew also `checking` and `no_cover`, before the household is asked.
        @Kept var status: String
        /// The whole visit's new total; zero is a real answer.
        @KeptPart var totalCents: Int?
        @KeptPart var taxCents: Int?
        /// What is taken off, or comes back where it was paid already.
        @KeptPart var backCents: Int?
        @KeptPart var youKeepCents: Int?
        @KeptPart var visitText: String?
        @KeptPart var note: String?
        @KeptList var photos: [CrewDayPhotoDTO]
        @KeptPart var answerByText: String?
        /// Beside accepting a lower price that asks the card anew.
        @KeptPart var pay: CrewDayPayDTO?
        /// What the home may answer to an open offer now, also while its bank is silent about a payment. Nil from an older server.
        @KeptPart var canAccept: Bool?
        @KeptPart var canDecline: Bool?

        private enum CodingKeys: String, CodingKey {
            case id, kind, status, note, photos, pay
            case canAccept = "can_accept"
            case canDecline = "can_decline"
            case totalCents = "total_cents"
            case taxCents = "tax_cents"
            case backCents = "back_cents"
            case youKeepCents = "you_keep_cents"
            case visitText = "visit_text"
            case answerByText = "answer_by_text"
        }
    }

    /// When a crew may come back, and the hours it begins with. `text`: which times the household is asked about at once.
    struct ReturnDays: Decodable, Hashable {
        /// One day it can be, with the hours that day takes.
        struct Day: Decodable, Hashable {
            @Kept var date: String
            @Kept var windowStart: String
            @Kept var windowEnd: String
            @Kept var hoursText: String
            /// False: Pantopus is asked first, and then the household.
            @Kept var atOnce: Bool

            private enum CodingKeys: String, CodingKey {
                case date
                case windowStart = "window_start"
                case windowEnd = "window_end"
                case hoursText = "hours_text"
                case atOnce = "at_once"
            }
        }

        @Kept var first: String
        /// The last day there is.
        @Kept var until: String
        @KeptPart var windowStart: String?
        @KeptPart var windowEnd: String?
        @KeptPart var text: String?
        /// Empty from a server whose hours are the same every day.
        @KeptList var dates: [Day]

        private enum CodingKeys: String, CodingKey {
            case first, until, text, dates
            case windowStart = "window_start"
            case windowEnd = "window_end"
        }
    }

    /// The crew coming back to finish it.
    struct Return: Decodable, Hashable {
        /// `booked` or `reported`.
        @Kept var status: String
        @KeptPart var visitText: String?
        @KeptPart var note: String?
        @KeptList var photos: [CrewDayPhotoDTO]
        /// While nobody at Pantopus is on duty for that Saturday yet.
        @KeptPart var unsureText: String?

        private enum CodingKeys: String, CodingKey {
            case status, note, photos
            case visitText = "visit_text"
            case unsureText = "unsure_text"
        }
    }

    /// Whose turn it is: "Your answer", "by Sun, Jan 17 at 5 PM".
    struct Next: Decodable, Hashable {
        @Kept var text: String
        @KeptPart var byText: String?

        private enum CodingKeys: String, CodingKey {
            case text
            case byText = "by_text"
        }
    }

    struct Entry: Decodable, Hashable {
        @Kept var at: String
        @Kept var atText: String
        @Kept var text: String

        private enum CodingKeys: String, CodingKey {
            case at, text
            case atText = "at_text"
        }
    }

    /// What this reader may do about it now.
    struct Can: Decodable, Hashable {
        @Kept var answer: Bool
        @Kept var help: Bool
        @Kept var appeal: Bool
        @Kept var propose: Bool
        @Kept var lowerPrice: Bool
        /// Offering to come back and finish; nil from a server that doesn't say, and then whoever may propose may.
        @KeptPart var finish: Bool?
        @Kept var finishDone: Bool
        /// Nobody has added a word yet: a report made by mistake can be taken back.
        @Kept var withdraw: Bool

        private enum CodingKeys: String, CodingKey {
            case answer, help, appeal, propose, withdraw, finish
            case lowerPrice = "lower_price"
            case finishDone = "finish_done"
        }
    }

    @Kept var status: String
    @Kept var kind: String
    @Kept var kindLabel: String
    @KeptPart var note: String?
    @KeptList var photos: [CrewDayPhotoDTO]
    /// What came of it; none while it is open.
    @KeptPart var outcomeText: String?
    @KeptPart var offer: Offer?
    @KeptPart var returning: Return?
    @KeptPart var returnDays: ReturnDays?
    @KeptList var history: [Entry]
    @KeptPart var can: Can?
    /// The reader's own side asked for another look. Nil from a server that doesn't say whose appeal it was.
    @KeptPart var myAppeal: Bool?
    /// Where the money stands, in one line.
    @KeptPart var moneyText: String?
    /// "CD-1F2E-3D4C", to name when somebody calls or writes. The server's, never built here.
    @KeptPart var caseNo: String?
    /// None once it is closed.
    @KeptPart var next: Next?
    /// "Pantopus support" once it has the case; never a person's name.
    @KeptPart var ownerText: String?
    /// The agreement before anything was taken off.
    @KeptPart var originalTotalCents: Int?

    /// No words and no photos: one press, or a report that came late.
    var saysNothing: Bool {
        (note ?? "").isEmpty && photos.isEmpty
    }

    /// Opened by one press, with nothing said yet.
    var needsWords: Bool {
        status == "open" && (note ?? "").isEmpty
    }

    private enum CodingKeys: String, CodingKey {
        case status, kind, note, photos, offer, history, can, next
        case caseNo = "case_no"
        case ownerText = "owner_text"
        case originalTotalCents = "original_total_cents"
        case kindLabel = "kind_label"
        case outcomeText = "outcome_text"
        case returning = "return"
        case myAppeal = "my_appeal"
        case returnDays = "return_days"
        case moneyText = "money_text"
    }
}

/// What the crew offers about a report.
struct CrewDayProblemAnswerBody: Encodable, Hashable {
    let kind: String
    var date: String?
    var windowStart: String?
    var windowEnd: String?
    var totalCents: Int?
    let note: String
    let photoPaths: [String]

    private enum CodingKeys: String, CodingKey {
        case kind, date, note
        case windowStart = "window_start"
        case windowEnd = "window_end"
        case totalCents = "total_cents"
        case photoPaths = "photo_paths"
    }
}
