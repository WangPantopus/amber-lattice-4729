//
//  OrderSealDTOs.swift
//  Pantopus
//
//  At a shop that seals what it brings: the photo of what was packed, the number of its seal, how that was at the door, and what the
//  customer
//  reported missing. The words are the server's, and it draws no conclusion from them; nor does the app.
//

import Foundation

/// `delivery.seal`: the shop's own while it is on, the buyer's once it is delivered.
public struct OrderSealDTO: Decodable, Sendable, Hashable {
    public let number: String
    public let at: String?
    /// False once something was left out since: it is sealed again before it leaves.
    public let stands: Bool
    public let hasPhoto: Bool
    /// Whoever brings it has to say how the seal is.
    public let isToCheck: Bool
    /// "The seal was unbroken".
    public let saidText: String?

    private enum CodingKeys: String, CodingKey {
        case number, at, stands
        case hasPhoto = "has_photo"
        case isToCheck = "check"
        case saidText = "said_text"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        number = try c.decode(String.self, forKey: .number)
        at = c.lenient(String.self, forKey: .at)
        stands = c.lenient(Bool.self, forKey: .stands) ?? true
        hasPhoto = c.lenient(Bool.self, forKey: .hasPhoto) ?? false
        isToCheck = c.lenient(Bool.self, forKey: .isToCheck) ?? false
        saidText = c.lenient(String.self, forKey: .saidText)
    }
}

/// `GET …/delivery-seal`: with the photo, by a link that ends after ten minutes, and for the shop what was reported missing.
public struct OrderSealPhotoDTO: Decodable, Sendable, Hashable, CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {
    public let seal: OrderSealDTO
    public let url: URL?
    public let sealedBy: String?
    public let report: Report?
    /// How often, for whoever may manage the shop's money: sentences, as they are.
    public let counts: [String]

    /// What the customer reported missing.
    public struct Report: Decodable, Sendable, Hashable {
        public let items: [OrderDeliveryDTO.LeftOut.Item]
        public let words: String?
        public let at: String?
        /// They ask for the money back; else they only told the shop.
        public let asksMoney: Bool

        private enum CodingKeys: String, CodingKey {
            case items, words, at
            case asksMoney = "asks_money"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            items = c.lossyList(OrderDeliveryDTO.LeftOut.Item.self, forKey: .items)
            words = c.lenient(String.self, forKey: .words)
            at = c.lenient(String.self, forKey: .at)
            asksMoney = c.lenient(Bool.self, forKey: .asksMoney) ?? false
        }
    }

    private struct Counts: Decodable {
        let by: Count?
        let customer: Count?
        let note: String?

        struct Count: Decodable {
            let text: String
        }
    }

    private enum CodingKeys: String, CodingKey {
        case report, counts
        case url = "photo_url"
        case sealedBy = "sealed_by"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        seal = try OrderSealDTO(from: decoder)
        url = c.lenient(URL.self, forKey: .url)
        sealedBy = c.lenient(String.self, forKey: .sealedBy)
        report = c.lenient(Report.self, forKey: .report)
        let often = c.lenient(Counts.self, forKey: .counts)
        counts = [often?.by?.text, often?.customer?.text, often?.note].compactMap(\.self)
    }

    public var description: String {
        "A sealed order"
    }

    public var debugDescription: String {
        description
    }

    public var customMirror: Mirror {
        Mirror(self, children: [])
    }
}
