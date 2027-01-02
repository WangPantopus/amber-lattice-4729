//
//  OrderReturnDTOs.swift
//  Pantopus
//
//  Sending something back because the customer changed their mind (`docs/product/buying-journey/returns`): the shop's rule before
//  anybody buys, how a return stands for its customer and for the shop, and what each can do. Every sentence is the server's, and
//  every key is optional to this app: an order never fails to load over one of them.
//

import Foundation

/// The shop's rule in words, on an item, in the bag and on an order; nil until the shop has chosen.
public struct ReturnRuleDTO: Decodable, Sendable, Hashable {
    public let days: Int?
    /// "Send it back within 30 days".
    public let title: String
    public let line: String?
    /// "Can't be returned: Wildflower honey", where only some of it can go back.
    public let cantLine: String?

    private enum CodingKeys: String, CodingKey {
        case days, title, line
        case cantLine = "cant_line"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        title = try c.decode(String.self, forKey: .title)
        days = c.lenient(Int.self, forKey: .days)
        line = c.lenient(String.self, forKey: .line)
        cantLine = c.lenient(String.self, forKey: .cantLine)
    }
}

/// A button of a return, for either side.
public struct ReturnActionDTO: Decodable, Sendable, Hashable {
    public enum Kind: String, Sendable {
        case start = "start_return"
        case sent
        case keep = "keep_it"
        case write = "write_to_pantopus"
        case accept = "accept_return"
        case decline = "decline_return"
        case cameBack = "came_back"
    }

    public let kind: String
    public let label: String
    public let line: String?
    /// "Return of order P-324", for the letter to the team.
    public let about: String?
    public let style: String?

    public var known: Kind? {
        Kind(rawValue: kind)
    }

    private enum CodingKeys: String, CodingKey {
        case kind, label, line, about, style
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = try c.decode(String.self, forKey: .kind)
        label = try c.decode(String.self, forKey: .label)
        line = c.lenient(String.self, forKey: .line)
        about = c.lenient(String.self, forKey: .about)
        style = c.lenient(String.self, forKey: .style)
    }
}

/// With its carrier and number, where the customer gave them.
public struct ReturnSentDTO: Decodable, Sendable, Hashable {
    public let carrier: String?
    public let carrierName: String?
    public let number: String?
    public let trackingURL: String?
    public let at: String?

    private enum CodingKeys: String, CodingKey {
        case carrier, number, at
        case carrierName = "carrier_name"
        case trackingURL = "tracking_url"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        carrier = c.lenient(String.self, forKey: .carrier)
        carrierName = c.lenient(String.self, forKey: .carrierName)
        number = c.lenient(String.self, forKey: .number)
        trackingURL = c.lenient(String.self, forKey: .trackingURL)
        at = c.lenient(String.self, forKey: .at)
    }

    /// The carrier's own page for this parcel; only ever a web page.
    public var trackingLink: URL? {
        trackingURL.flatMap(URL.init(string:)).flatMap { $0.scheme?.lowercased() == "https" ? $0 : nil }
    }
}

/// `returns` on the customer's own order.
public struct OrderReturnsDTO: Decodable, Sendable, Hashable {
    public enum State: String, Sendable, Hashable {
        case rule
        case canAsk = "can_ask"
        case asked, accepted, sent, refunding, refunded, declined
        case timedOut = "timed_out"
        case expired, ended
        /// From a newer server: its words show, nothing more.
        case other
    }

    public struct Step: Decodable, Sendable, Hashable {
        public let label: String
        public let done: Bool
    }

    public struct Thing: Decodable, Sendable, Hashable {
        public let name: String
        public let quantity: Int
    }

    /// What can be chosen now.
    public struct Choose: Decodable, Sendable, Hashable {
        public struct Reason: Decodable, Sendable, Hashable, Identifiable {
            public let key: String
            public let label: String

            public var id: String {
                key
            }
        }

        public struct Way: Decodable, Sendable, Hashable, Identifiable {
            /// `mail` or `in_person`.
            public let key: String
            public let label: String
            public let line: String?

            public var id: String {
                key
            }
        }

        public struct Back: Decodable, Sendable, Hashable {
            public let goodsCents: Int
            public let taxCents: Int
            public let cents: Int

            private enum CodingKeys: String, CodingKey {
                case cents
                case goodsCents = "goods_cents"
                case taxCents = "tax_cents"
            }
        }

        public struct Item: Decodable, Sendable, Hashable, Identifiable {
            public let id: String
            public let name: String
            public let quantity: Int
            /// `back[n - 1]` is what comes back for a count of n.
            public let back: [Back]

            /// The most that can be chosen: only counts the server has worked out.
            public var most: Int {
                min(quantity, back.count)
            }

            private enum CodingKeys: String, CodingKey {
                case id, name, quantity, back
            }

            public init(from decoder: any Decoder) throws {
                let c = try decoder.container(keyedBy: CodingKeys.self)
                id = try c.decode(String.self, forKey: .id)
                name = try c.decode(String.self, forKey: .name)
                quantity = c.lenient(Int.self, forKey: .quantity) ?? 1
                // Read whole: a row left out would move the ones after it to another count.
                back = c.lenient([Back].self, forKey: .back) ?? []
            }
        }

        public let untilText: String?
        public let reasons: [Reason]
        public let ways: [Way]
        public let notRefunded: String?
        public let items: [Item]

        private enum CodingKeys: String, CodingKey {
            case reasons, ways, items
            case untilText = "until_text"
            case notRefunded = "not_refunded"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            untilText = c.lenient(String.self, forKey: .untilText)
            reasons = c.lossyList(Reason.self, forKey: .reasons)
            ways = c.lossyList(Way.self, forKey: .ways)
            notRefunded = c.lenient(String.self, forKey: .notRefunded)
            items = c.lossyList(Item.self, forKey: .items).filter { $0.most > 0 }
        }
    }

    /// Where it goes. `name` nil: only `words`.
    public struct SendTo: Decodable, Sendable, Hashable {
        public let name: String?
        public let line1: String?
        public let line2: String?
        /// The whole address, to copy.
        public let text: String?
        public let words: String?
    }

    public struct Carrier: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        public let name: String

        public var id: String {
            key
        }
    }

    public struct Refund: Decodable, Sendable, Hashable {
        public let ofText: String?
        /// The shop's own reason.
        public let words: String?

        private enum CodingKeys: String, CodingKey {
            case words
            case ofText = "of_text"
        }
    }

    public let state: State
    public let rule: ReturnRuleDTO?
    public let title: String?
    public let line: String?
    public let facts: [String]
    public let progress: [Step]
    public let items: [Thing]
    public let way: String?
    public let choose: Choose?
    public let buttonText: String?
    public let sendTo: SendTo?
    public let carriers: [Carrier]
    public let sent: ReturnSentDTO?
    public let refund: Refund?
    public let hasPhoto: Bool
    public let actions: [ReturnActionDTO]

    public func action(_ kind: ReturnActionDTO.Kind) -> ReturnActionDTO? {
        actions.first { $0.known == kind }
    }

    /// Only the rule so far; anything else is a return of its own, on a card.
    public var isRuleOnly: Bool {
        state == .rule || state == .canAsk
    }

    private enum CodingKeys: String, CodingKey {
        case state, rule, title, line, facts, progress, items, way, choose, carriers, sent, refund, actions
        case buttonText = "button_text"
        case sendTo = "send_to"
        case hasPhoto = "has_photo"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        state = c.lenient(String.self, forKey: .state).map { State(rawValue: $0) ?? .other } ?? .other
        rule = c.lenient(ReturnRuleDTO.self, forKey: .rule)
        title = c.lenient(String.self, forKey: .title)
        line = c.lenient(String.self, forKey: .line)
        facts = c.lossyList(String.self, forKey: .facts)
        progress = c.lossyList(Step.self, forKey: .progress)
        items = c.lossyList(Thing.self, forKey: .items)
        way = c.lenient(String.self, forKey: .way)
        choose = c.lenient(Choose.self, forKey: .choose)
        buttonText = c.lenient(String.self, forKey: .buttonText)
        sendTo = c.lenient(SendTo.self, forKey: .sendTo)
        carriers = c.lossyList(Carrier.self, forKey: .carriers)
        sent = c.lenient(ReturnSentDTO.self, forKey: .sent)
        refund = c.lenient(Refund.self, forKey: .refund)
        hasPhoto = c.lenient(Bool.self, forKey: .hasPhoto) ?? false
        actions = c.lossyList(ReturnActionDTO.self, forKey: .actions)
    }
}

/// `order_return` on the shop's order, for a member who may refund.
public struct ShopOrderReturnDTO: Decodable, Sendable, Hashable {
    public struct Item: Decodable, Sendable, Hashable {
        public let name: String
        public let quantity: Int
        public let goodsText: String?

        private enum CodingKeys: String, CodingKey {
            case name, quantity
            case goodsText = "goods_text"
        }
    }

    public struct Condition: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        public let label: String

        public var id: String {
            key
        }
    }

    /// Goes back with every answer, so that it answers exactly this asking.
    public let id: String
    public let state: String
    public let title: String?
    public let line: String?
    /// The customer's.
    public let words: String?
    public let facts: [String]
    public let items: [Item]
    public let taxText: String?
    public let refundCents: Int?
    public let refundText: String?
    /// The shop's own reason.
    public let refundWords: String?
    public let sent: ReturnSentDTO?
    public let hasPhoto: Bool
    public let conditions: [Condition]
    public let canRestock: Bool
    public let restockText: String?
    public let maxRefundCents: Int?
    public let maxRefundText: String?
    public let refundNote: String?
    public let actions: [ReturnActionDTO]

    public func action(_ kind: ReturnActionDTO.Kind) -> ReturnActionDTO? {
        actions.first { $0.known == kind }
    }

    private enum CodingKeys: String, CodingKey {
        case id, state, title, line, words, facts, items, sent, conditions, actions
        case taxText = "tax_text"
        case refundCents = "refund_cents"
        case refundText = "refund_text"
        case refundWords = "refund_words"
        case hasPhoto = "has_photo"
        case canRestock = "can_restock"
        case restockText = "restock_text"
        case maxRefundCents = "max_refund_cents"
        case maxRefundText = "max_refund_text"
        case refundNote = "refund_note"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        state = c.lenient(String.self, forKey: .state) ?? ""
        title = c.lenient(String.self, forKey: .title)
        line = c.lenient(String.self, forKey: .line)
        words = c.lenient(String.self, forKey: .words)
        facts = c.lossyList(String.self, forKey: .facts)
        items = c.lossyList(Item.self, forKey: .items)
        taxText = c.lenient(String.self, forKey: .taxText)
        refundCents = c.lenient(Int.self, forKey: .refundCents)
        refundText = c.lenient(String.self, forKey: .refundText)
        refundWords = c.lenient(String.self, forKey: .refundWords)
        sent = c.lenient(ReturnSentDTO.self, forKey: .sent)
        hasPhoto = c.lenient(Bool.self, forKey: .hasPhoto) ?? false
        conditions = c.lossyList(Condition.self, forKey: .conditions)
        canRestock = c.lenient(Bool.self, forKey: .canRestock) ?? false
        restockText = c.lenient(String.self, forKey: .restockText)
        maxRefundCents = c.lenient(Int.self, forKey: .maxRefundCents)
        maxRefundText = c.lenient(String.self, forKey: .maxRefundText)
        refundNote = c.lenient(String.self, forKey: .refundNote)
        actions = c.lossyList(ReturnActionDTO.self, forKey: .actions)
    }
}

/// `GET …/return/photo`: a link that ends after ten minutes.
public struct ReturnPhotoDTO: Decodable, Sendable, Hashable {
    public let url: URL

    private enum CodingKeys: String, CodingKey {
        case url = "photo_url"
    }
}
