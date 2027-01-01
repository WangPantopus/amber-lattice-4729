//
//  MailIntelligenceDTOs.swift
//  Pantopus
//
//  A business's mail added up, and what the composer is told before and after its questions, in the server's words
//  (`backend/services/campaignMoney/totalsPage.js`, `backend/services/mailCampaigns/forecast.js`). Nothing here is
//  added up, rounded or worded in the app, so it reads the same on the web, iPhone and Android.
//

import Foundation

/// A campaign's line in the list; nil for a draft.
public struct MailCampaignLineDTO: Decodable, Sendable, Hashable {
    /// "$18.80 of $36.00"; nil before it arrives and for a free note.
    public let money: String?
    /// "62% opened · 14 used"; nil before it arrives.
    public let result: String?
}

/// `card` beside the campaigns: the last 90 days, on top of Mail & Offers.
public struct MailSummaryCardDTO: Decodable, Sendable, Hashable {
    public let label: String
    public let text: String
    public let tiles: [CampaignResultsPageDTO.Tile]
    public let note: String?
    public let button: String
}

/// `GET …/mail-campaigns/totals` → `{ page }`.
public struct MailTotalsResponse: Decodable, Sendable, Hashable {
    public let page: MailTotalsPageDTO
}

public struct MailTotalsPageDTO: Decodable, Sendable, Hashable {
    public let title: String
    public let happened: CampaignResultsPageDTO.Happened
    public let cards: [Card]
    public let footer: CampaignResultsPageDTO.Note?

    public struct Card: Decodable, Sendable, Hashable, Identifiable {
        /// `people`, `returned`, `pattern`, `when`; one a newer server adds is drawn the same way.
        public let key: String
        public let title: String
        public let text: String?
        /// A bar under the sentence, 0 to 1.
        public let fraction: Double?
        public let tiles: [CampaignResultsPageDTO.Tile]
        public let lines: [String]
        public let rows: [CampaignResultsPageDTO.Row]
        public let note: CampaignResultsPageDTO.Note?
        /// `new_draft`: a coupon of the kind `change` names.
        public let action: CampaignResultsPageDTO.Action?

        public var id: String {
            key
        }
    }
}

/// `PATCH …/mail-campaigns/margin` body: what the business keeps of a $100 full-price sale; nil forgets it.
public struct MailMarginRequest: Encodable, Sendable {
    public let marginPct: Int?

    private enum CodingKeys: String, CodingKey {
        case marginPct = "margin_pct"
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        // Null is an answer: the business took its number back.
        if let marginPct { try c.encode(marginPct, forKey: .marginPct) } else { try c.encodeNil(forKey: .marginPct) }
    }
}

/// `POST …/mail-campaigns/:campaignId/remind` answer.
public struct MailReminderDTO: Decodable, Sendable, Hashable {
    public let text: String
}

/// `GET …/mail-campaigns/:campaignId/forecast`: of a saved draft, as it stands.
public struct MailForecastDTO: Decodable, Sendable, Hashable {
    /// Nil for a free note, or an area too small to send to.
    public let expect: Expect?
    public let checks: [Check]

    public struct Expect: Decodable, Sendable, Hashable {
        public let rows: [CampaignResultsPageDTO.Row]
        public let cover: Cover?
        public let ask: CampaignResultsPageDTO.Ask?
    }

    /// "About 5 extra sales would cover it."
    public struct Cover: Decodable, Sendable, Hashable {
        public let text: String
        public let sub: String
        public let tone: String
    }

    /// Something to know before paying; it never stops anything.
    public struct Check: Decodable, Sendable, Hashable {
        public let ok: Bool
        public let title: String
        public let body: String?
        /// `ordering_settings`, or `change_day`.
        public let action: Action?

        public struct Action: Decodable, Sendable, Hashable {
            public let kind: String
            public let label: String
            /// For `change_day`: the morning it suggests ("2027-01-10").
            public let change: String?
        }
    }
}

/// `GET …/mail-campaigns/composer-help`.
public struct MailComposerHelpDTO: Decodable, Sendable, Hashable {
    public let goals: [Goal]
    public let notices: [Notice]
    public let links: [Link]
    /// What the shop has left to sell; nil when nothing with a count can be ordered, and from an older server.
    public let remaining: Remaining?

    public struct Remaining: Decodable, Sendable, Hashable {
        public let label: String
        public let question: String
        public let items: [Item]

        public struct Item: Decodable, Sendable, Hashable, Identifiable {
            public let id: String
            public let name: String
            public let priceText: String
            /// "30 left · none sold in the last 28 days".
            public let line: String
            /// Said when the count is old.
            public let note: String?
            public let headline: String
            /// Where a postcard's button leads.
            public let url: String

            private enum CodingKeys: String, CodingKey {
                case id, name, line, note, headline, url
                case priceText = "price_text"
            }
        }
    }

    /// What the business wants from a mailing: it chooses the format and the homes offered first.
    public struct Goal: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        public let label: String
        public let format: String
        public let segment: String?

        public var id: String {
            key
        }
    }

    /// Words to start a postcard or a note from; what is in [brackets] is for the business to fill in.
    public struct Notice: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        public let label: String
        public let headline: String
        public let body: String
        public let cta: MailCampaignInput.Creative.CallToAction?

        public var id: String {
            key
        }
    }

    /// Where a button can lead: only what is open now.
    public struct Link: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        public let label: String
        /// The button's words, when the business has none of its own yet.
        public let words: String
        public let url: String

        public var id: String {
            key
        }
    }
}

// MARK: - The resident's side

/// `GET /api/mailbox/v2/offers/savings` → `{ page }`: the person's own savings, never the household's or a business's.
public struct SavingsResponse: Decodable, Sendable, Hashable {
    public let page: SavingsPageDTO
}

public struct SavingsPageDTO: Decodable, Sendable, Hashable {
    /// The one row on the shelf that leads here ("You saved $86.40 this year"); nil until something was saved.
    public let line: String?
    public let year: Year?
    public let empty: Empty?
    public let ready: [Ready]
    public let sources: [Row]
    public let places: [Row]
    public let get: Household?
    public let off: Off?

    public struct Year: Decodable, Sendable, Hashable {
        public let label: String
        public let text: String
        public let good: Bool
        public let tiles: [CampaignResultsPageDTO.Tile]
    }

    public struct Empty: Decodable, Sendable, Hashable {
        public let title: String
        public let body: String
        public let button: String?
    }

    public struct Ready: Decodable, Sendable, Hashable, Identifiable {
        public let deliveryId: String
        public let title: String
        public let business: String
        /// "Ends Tuesday", "9 days left".
        public let endsText: String
        public let soon: Bool

        public var id: String {
            deliveryId
        }

        private enum CodingKeys: String, CodingKey {
            case title, business, soon
            case deliveryId = "delivery_id"
            case endsText = "ends_text"
        }
    }

    public struct Row: Decodable, Sendable, Hashable {
        public let label: String
        public let value: String
    }

    /// What this home gets, with the way to its settings.
    public struct Household: Decodable, Sendable, Hashable {
        public let homeId: String
        public let rows: [Row]
        public let button: String

        private enum CodingKeys: String, CodingKey {
            case rows, button
            case homeId = "home_id"
        }
    }

    /// The household turned local offers off.
    public struct Off: Decodable, Sendable, Hashable {
        public let homeId: String
        public let title: String
        public let body: String
        public let button: String

        private enum CodingKeys: String, CodingKey {
            case title, body, button
            case homeId = "home_id"
        }
    }
}

/// "Why am I seeing this?" on an opened offer.
public struct OfferWhyDTO: Decodable, Sendable, Hashable {
    public let text: String
    public let privacy: String
}

/// What a home may say about an offer ("Useful", "Not for me"); the business never sees it.
public struct OfferSayDTO: Decodable, Sendable, Hashable, Identifiable {
    public let key: String
    public let label: String

    public var id: String {
        key
    }
}

/// `POST …/offers/:deliveryId/feedback` body and answer.
public struct OfferFeedbackRequest: Encodable, Sendable {
    public let what: String
}

public struct OfferFeedbackResponse: Decodable, Sendable, Hashable {
    public let feedback: String
    public let text: String
    /// It left the shelf.
    public let removed: Bool
}
