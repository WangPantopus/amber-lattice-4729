//
//  OrderHelpDTOs.swift
//  Pantopus
//
//  "Something was wrong" with an order (`docs/product/autopilot-v2/14-ordering-contract.md`, sections 7 and 8): what the
//  customer can do and how it stands, and what the shop reads and can answer. Every word and button is the server's.
//

import Foundation

/// `help` on the customer's own order; missing while there is nothing to do, and with the switch off.
public struct OrderHelpDTO: Decodable, Sendable, Hashable {
    public enum State: String, Sendable, Hashable {
        /// Stripe has confirmed it: all of it, a part, or back on the gift card.
        case comingBack = "coming_back"
        case partBack = "part_back"
        case onGiftCard = "on_gift_card"
        /// The bank returned it later.
        case sentBack = "sent_back"
        case agreed, asked
        case saidNo = "said_no"
        case noAnswer = "no_answer"
        /// It was asked for, and then the shop was paid out or the bank got the payment.
        case cantRefund = "cant_refund"
        /// What the bank sent back was made good another way.
        case settled
        /// Something can be sent: asking for the money, or only telling the shop.
        case canAsk = "can_ask"
        case support
        case tellOnly = "tell_only"
        /// From a newer server: its words show, nothing more.
        case other
    }

    public struct Reason: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        public let label: String
        /// What the shop reads; nil for the person's own words.
        public let words: String?
        /// "What should it have been?": a field under it, which may stay empty.
        public let question: String?
        /// What the shop reads before the answer: "It should have been:".
        public let answerStarts: String?
        /// What was missing is chosen from the order's items (a sealed delivery, for a day).
        public let choosesItems: Bool

        public var id: String {
            key
        }

        private enum CodingKeys: String, CodingKey {
            case key, label, words, question
            case answerStarts = "answer_starts"
            case choosesItems = "choose_items"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            key = try c.decode(String.self, forKey: .key)
            label = try c.decode(String.self, forKey: .label)
            words = c.lenient(String.self, forKey: .words)
            question = c.lenient(String.self, forKey: .question)
            answerStarts = c.lenient(String.self, forKey: .answerStarts)
            choosesItems = c.lenient(Bool.self, forKey: .choosesItems) ?? false
        }
    }

    public struct Ask: Decodable, Sendable, Hashable {
        public let title: String
        public let line: String?
        public let seenBy: String?
        public let after: String?

        private enum CodingKeys: String, CodingKey {
            case title, line, after
            case seenBy = "seen_by"
        }
    }

    public struct Action: Decodable, Sendable, Hashable {
        public enum Kind: String, Sendable {
            case ask = "ask_refund"
            /// Gone once a note was sent.
            case tell = "tell_shop"
            case takeBack = "take_back_refund"
            case write = "write_to_pantopus"
        }

        public let kind: String
        public let label: String
        /// "Order P-1042", for the letter to the team.
        public let about: String?

        public var known: Kind? {
            Kind(rawValue: kind)
        }
    }

    public let state: State
    public let title: String?
    public let line: String?
    public let facts: [String]
    public let reasons: [Reason]
    public let ask: Ask?
    /// "Mill Café has your note", once one was sent.
    public let toldLine: String?
    public let actions: [Action]

    public func action(_ kind: Action.Kind) -> Action? {
        actions.first { $0.known == kind }
    }

    /// The person picks what was wrong; everything else is a card that says how it stands.
    public var isChoosing: Bool {
        state == .canAsk || state == .support || state == .tellOnly
    }

    private enum CodingKeys: String, CodingKey {
        case state, title, line, facts, reasons, ask, actions
        case toldLine = "told_line"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        state = try State(rawValue: c.decode(String.self, forKey: .state)) ?? .other
        title = c.lenient(String.self, forKey: .title)
        line = c.lenient(String.self, forKey: .line)
        facts = c.lenient([String].self, forKey: .facts) ?? []
        reasons = c.lossyList(Reason.self, forKey: .reasons)
        ask = c.lenient(Ask.self, forKey: .ask)
        toldLine = c.lenient(String.self, forKey: .toldLine)
        actions = c.lossyList(Action.self, forKey: .actions)
    }
}

/// `refund` on the customer's order, once their bank has sent a refund back, and only then (section 6.1): what is true of
/// each amount, in the server's words. The app works out none of it.
public struct ReturnedRefundDTO: Decodable, Sendable, Hashable {
    public struct Line: Decodable, Sendable, Hashable, Identifiable {
        /// `refunded`, `again`, `sent_back` or `settled`.
        public let key: String
        public let label: String
        public let text: String

        public var id: String {
            key
        }
    }

    public let lines: [Line]
    /// "Your bank sent $3.00 back, and Pantopus has to look at it."
    public let note: String?

    private enum CodingKeys: String, CodingKey {
        case lines, note
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        lines = c.lossyList(Line.self, forKey: .lines)
        note = c.lenient(String.self, forKey: .note)
    }

    /// Where there is no receipt with the lines: the note, else the lines themselves.
    public var sentence: String {
        note ?? lines.map { "\($0.label) \($0.text)." }.joined(separator: " ")
    }
}

/// `POST /api/orders/:orderId/help`. `ask: false` only tells the shop.
public struct OrderHelpBody: Encodable, Sendable {
    public let reason: String
    /// May stay out where `items` says it.
    public let words: String?
    /// What was missing, chosen from what was brought.
    public let items: [Item]?
    public let ask: Bool

    public struct Item: Encodable, Sendable, Hashable {
        public let id: String
        public let quantity: Int
    }

    public init(reason: String, words: String?, items: [Item]? = nil, ask: Bool) {
        self.reason = reason
        self.words = words
        self.items = items
        self.ask = ask
    }
}

/// `refund_ask` on the shop's order, for a member who may refund; missing while nobody asked.
public struct OrderRefundAskDTO: Decodable, Sendable, Hashable {
    public let state: String
    public let title: String?
    /// The customer's.
    public let words: String?
    public let line: String?
    /// Told, not asked: nothing to answer.
    public let noteOnly: Bool
    /// "A full refund cancels this order."
    public let refundNote: String?
    public let actions: [Action]

    public struct Action: Decodable, Sendable, Hashable {
        public let kind: String
        public let label: String
        public let amountCents: Int?
        /// Sent back with the refund: it goes through only while exactly this request is open.
        public let askId: String?

        private enum CodingKeys: String, CodingKey {
            case kind, label
            case askId = "ask_id"
            case amountCents = "amount_cents"
        }
    }

    public var refund: Action? {
        actions.first { $0.kind == "refund" }
    }

    public var decline: Action? {
        actions.first { $0.kind == "decline_refund" }
    }

    /// It waits for this shop.
    public var isOpen: Bool {
        refund != nil || decline != nil
    }

    private enum CodingKeys: String, CodingKey {
        case state, title, words, line, actions
        case noteOnly = "note_only"
        case refundNote = "refund_note"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        state = try c.decode(String.self, forKey: .state)
        title = c.lenient(String.self, forKey: .title)
        words = c.lenient(String.self, forKey: .words)
        line = c.lenient(String.self, forKey: .line)
        noteOnly = c.lenient(Bool.self, forKey: .noteOnly) ?? false
        refundNote = c.lenient(String.self, forKey: .refundNote)
        actions = c.lossyList(Action.self, forKey: .actions)
    }
}

/// `POST /api/businesses/:businessId/orders/:orderId/refund-ask/decline`. The customer reads the note.
public struct OrderRefundDeclineBody: Encodable, Sendable {
    public let note: String?

    public init(note: String?) {
        self.note = note
    }
}

/// `POST /api/support/feedback`: an email to the Pantopus team.
public struct SupportLetterBody: Encodable, Sendable {
    public let category: String
    public let message: String
    public let platform: String
    public let appVersion: String?

    public init(message: String, appVersion: String?) {
        category = "problem"
        self.message = message
        platform = "ios"
        self.appVersion = appVersion
    }

    private enum CodingKeys: String, CodingKey {
        case category, message, platform
        case appVersion = "app_version"
    }
}
