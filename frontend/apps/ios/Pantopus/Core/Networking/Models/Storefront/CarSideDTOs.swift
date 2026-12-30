//
//  CarSideDTOs.swift
//  Pantopus
//
//  Pickup at the car: the shop brings the order out. "I'm here" is a tap, never a place on a map; what to look for ("Blue Subaru, by the
//  door") is for the shop's team alone, and the server forgets it once the order is closed. Nothing of it is kept on the phone or logged.
//

import Foundation

/// `car_side` on the buyer's own open order, when they chose it.
public struct OrderCarSideDTO: Decodable, Sendable, Hashable {
    /// Where to park, in the shop's words.
    public let instructions: String?
    /// It is ready, and its day has come.
    public let canSayHere: Bool
    public let hereAt: String?
    public let word: String?

    public var isHere: Bool {
        hereAt != nil
    }

    /// Whether the shop has this word (the server keeps single spaces); nil: that they aren't there.
    public func says(_ word: String?) -> Bool {
        guard let word else { return !isHere }
        return isHere && self.word == word.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    private enum CodingKeys: String, CodingKey {
        case instructions, word
        case canSayHere = "can_say_here"
        case hereAt = "here_at"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        instructions = c.lenient(String.self, forKey: .instructions)
        canSayHere = c.lenient(Bool.self, forKey: .canSayHere) ?? false
        hereAt = c.lenient(String.self, forKey: .hereAt)
        word = c.lenient(String.self, forKey: .word)
    }
}

/// `car_side` on the shop's copy of an order that goes out to a car: who is there, and what to look for, until it is closed.
public struct TicketCarSideDTO: Decodable, Sendable, Hashable {
    public let hereAt: String?
    public let word: String?

    private enum CodingKeys: String, CodingKey {
        case word
        case hereAt = "here_at"
    }
}

/// What `POST /api/orders/:orderId/here` takes.
struct CarSideWordBody: Encodable {
    let word: String
    static let longest = 60
}

/// "Bring orders to the car" in the shop's settings, with where to park.
public struct CarSideSettings: Sendable, Hashable {
    public var isOn: Bool
    public var parkAt: String
}
