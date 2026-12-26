//
//  MailCampaignResultsDTOs.swift
//  Pantopus
//
//  A mail campaign's results page as the server writes it (`page` of `GET …/metrics`, and
//  `backend/services/campaignMoney/resultsPage.js`): every number, sentence and "Kept private" is the server's, the
//  same on the web, iPhone and Android. Nothing here is added up, rounded or worded in the app.
//

import Foundation

public struct CampaignResultsPageDTO: Decodable, Sendable, Hashable {
    public let head: Head
    public let happened: Happened?
    public let worth: Worth?
    public let next: Next?
    public let sections: [Section]
    public let footer: Note

    public struct Head: Decodable, Sendable, Hashable {
        public let title: String
        public let sub: String
        public let status: Status
        /// What the state means, when it isn't simply running.
        public let state: Words?
        public let meter: Meter?
        /// What the button that ends it says ("End and refund", "End", "End note").
        public let endLabel: String?
        /// Asked before it is ended for good, with what really goes back to the card.
        public let endQuestion: Question?

        private enum CodingKeys: String, CodingKey {
            case title, sub, status, state, meter
            case endLabel = "end_label"
            case endQuestion = "end_question"
        }
    }

    public struct Question: Decodable, Sendable, Hashable {
        public let title: String
        public let body: String
        public let confirm: String
        public let keep: String
    }

    public struct Status: Decodable, Sendable, Hashable {
        public let text: String
        /// `neutral`, `info`, `success`, `warning` or `error`.
        public let tone: String
    }

    public struct Words: Decodable, Sendable, Hashable {
        public let title: String
        public let body: String
    }

    public struct Meter: Decodable, Sendable, Hashable {
        public let text: String
        public let readsText: String
        public let fraction: Double
        public let foot: String
        public let fee: String?

        private enum CodingKeys: String, CodingKey {
            case text, fraction, foot, fee
            case readsText = "reads_text"
        }
    }

    public struct Tile: Decodable, Sendable, Hashable {
        public let label: String
        public let value: String
        /// A line under it ("$2.70 of ads each").
        public let sub: String?
        public let tone: String?
        public let isPrivate: Bool

        private enum CodingKeys: String, CodingKey {
            case label, value, sub, tone
            case isPrivate = "private"
        }
    }

    public struct Happened: Decodable, Sendable, Hashable {
        public let text: String
        public let note: String?
        public let tiles: [Tile]
    }

    public struct Worth: Decodable, Sendable, Hashable {
        public let tiles: [Tile]
        public let note: String?
    }

    public struct Next: Decodable, Sendable, Hashable {
        public let title: String
        public let body: String
        public let action: Action?
    }

    public struct Action: Decodable, Sendable, Hashable {
        /// `draft`, `ordering_settings`, `scan_coupon`, `totals`, `remind`, `punch_card` or `new_draft`; no button is
        /// drawn for one this app doesn't know.
        public let kind: String
        public let label: String
        /// For `draft`: what the new draft changes; for `new_draft`: the kind of discount it starts with.
        public let change: String?
    }

    public struct Note: Decodable, Sendable, Hashable {
        public let icon: String
        public let text: String
    }

    /// `bar` and `line` carry a label and a value, `heading` a label, `rule` nothing.
    public struct Row: Decodable, Sendable, Hashable {
        public let kind: String
        public let label: String
        public let value: String
        public let sub: String?
        public let isPrivate: Bool
        public let isStrong: Bool
        /// A bar's length, 0 to 1.
        public let fraction: Double
        /// A bar's (`primary` or `accent`), or a line's (`success` or `error`).
        public let tone: String?

        private enum CodingKeys: String, CodingKey {
            case kind, label, value, sub, fraction, tone
            case isPrivate = "private"
            case isStrong = "strong"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            kind = try c.decode(String.self, forKey: .kind)
            label = try (c.decodeIfPresent(String.self, forKey: .label)) ?? ""
            value = try (c.decodeIfPresent(String.self, forKey: .value)) ?? ""
            sub = try c.decodeIfPresent(String.self, forKey: .sub)
            isPrivate = try (c.decodeIfPresent(Bool.self, forKey: .isPrivate)) ?? false
            isStrong = try (c.decodeIfPresent(Bool.self, forKey: .isStrong)) ?? false
            fraction = try (c.decodeIfPresent(Double.self, forKey: .fraction)) ?? 0
            tone = try c.decodeIfPresent(String.self, forKey: .tone)
        }
    }

    /// Compare: this campaign beside the chosen ones.
    public struct Table: Decodable, Sendable, Hashable {
        public let heading: String
        public let columns: [String]
        public let rows: [Line]

        public struct Line: Decodable, Sendable, Hashable {
            public let label: String
            public let values: [Value]
        }

        public struct Value: Decodable, Sendable, Hashable {
            public let value: String
            public let isPrivate: Bool

            private enum CodingKeys: String, CodingKey {
                case value
                case isPrivate = "private"
            }
        }
    }

    /// An earlier campaign this one can be put beside.
    public struct Choice: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let name: String
        public let line: String
        public let chosen: Bool
    }

    /// Something the page asks once: what the business keeps of a full-price sale. `value` is nil until answered.
    public struct Ask: Decodable, Sendable, Hashable {
        public let kind: String
        public let value: Int?
        public let label: String
        public let sub: String?
    }

    public struct Section: Decodable, Sendable, Hashable, Identifiable {
        /// `mailbox`, `interest`, `sales`, `paid`, `profit`, `compare`, `people`, `when`, `expect`; any other is drawn the
        /// same way.
        public let key: String
        public let icon: String
        public let title: String
        /// The one line that stands for it while it is closed.
        public let summary: String
        public let intro: String?
        public let rows: [Row]
        public let callout: Words?
        public let note: Note?
        /// Starts open where a section is a row that opens in place.
        public let startsOpen: Bool
        public let table: Table?
        public let choices: [Choice]
        /// How many of `choices` can be chosen.
        public let most: Int
        public let ask: Ask?
        public let action: Action?

        public var id: String {
            key
        }

        private enum CodingKeys: String, CodingKey {
            case key, icon, title, summary, intro, rows, callout, note, table, choices, most, ask, action
            case startsOpen = "open"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            key = try c.decode(String.self, forKey: .key)
            icon = try (c.decodeIfPresent(String.self, forKey: .icon)) ?? ""
            title = try c.decode(String.self, forKey: .title)
            summary = try (c.decodeIfPresent(String.self, forKey: .summary)) ?? ""
            intro = try c.decodeIfPresent(String.self, forKey: .intro)
            rows = try (c.decodeIfPresent([Row].self, forKey: .rows)) ?? []
            callout = try c.decodeIfPresent(Words.self, forKey: .callout)
            note = try c.decodeIfPresent(Note.self, forKey: .note)
            startsOpen = try (c.decodeIfPresent(Bool.self, forKey: .startsOpen)) ?? false
            table = try c.decodeIfPresent(Table.self, forKey: .table)
            choices = try (c.decodeIfPresent([Choice].self, forKey: .choices)) ?? []
            most = try (c.decodeIfPresent(Int.self, forKey: .most)) ?? 2
            ask = try c.decodeIfPresent(Ask.self, forKey: .ask)
            action = try c.decodeIfPresent(Action.self, forKey: .action)
        }
    }
}

/// `POST …/mail-campaigns/:campaignId/draft-again` body: the change a results page's button names.
public struct MailCampaignDraftAgainRequest: Encodable, Sendable {
    public let change: String

    public init(change: String) {
        self.change = change
    }
}

/// `POST …/draft-again` answer: the new draft, and the composer's step to open it on (`offer` or `audience`).
public struct MailCampaignDraftAgainResponse: Decodable, Sendable, Hashable {
    public let campaign: MailCampaignDTO
    public let step: String
    /// What is different from the campaign it was made from, or what to change in it.
    public let said: String?
}
