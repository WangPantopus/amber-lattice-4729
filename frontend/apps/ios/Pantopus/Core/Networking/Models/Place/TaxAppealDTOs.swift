//
//  TaxAppealDTOs.swift
//  Pantopus
//
//  "Tax appeal": one page of cards in the server's own words
//  (`backend/services/taxAppeal.js`), drawn as they come and in their order.
//

import Foundation

struct TaxAppealPageDTO: Decodable, Hashable {
    let title: String
    /// Nil once the page has an answer of its own.
    let tagline: String?
    let home: TaxAppealHomeDTO?
    let homes: [TaxAppealHomeChoiceDTO]
    let cards: [TaxAppealCardDTO]
    let note: String
}

struct TaxAppealHomeDTO: Decodable, Hashable {
    let id: String
    let address: String
}

struct TaxAppealHomeChoiceDTO: Decodable, Hashable, Identifiable {
    let id: String
    let name: String
}

struct TaxAppealCardDTO: Decodable, Hashable, Identifiable {
    struct Chip: Decodable, Hashable {
        let tone: String
        let text: String
    }

    struct Row: Decodable, Hashable, Identifiable {
        let id: String
        let label: String
        let value: String
    }

    let id: String
    let title: String
    let chip: Chip?
    let lead: String?
    let rows: [Row]
    /// What is in it, a dot each.
    let points: [String]
    /// What to do, numbered.
    let steps: [String]
    let notes: [String]
    let source: String?
    let actions: [TaxAppealActionDTO]
}

/// What a card's button does. A kind this build doesn't know draws nothing.
struct TaxAppealActionDTO: Decodable, Hashable, Identifiable {
    enum Kind: String {
        case link
        case open
        case addHome = "add_home"
        case confirmOwner = "confirm_owner"
        case claimStatus = "claim_status"
        case remind
        case ownDate = "own_date"
        case buy
        case download
    }

    let actionId: String
    let kindName: String
    let label: String
    let style: String
    let url: String?
    /// `open`: money (Place's Money signals) or home_record.
    let screen: String?
    let homeId: String?
    /// `remind`: the day ("2027-05-01"), with what the calendar entry says.
    let date: String?
    let title: String?
    let detail: String?
    /// `own_date`: the first and last day it may be.
    let min: String?
    let max: String?
    /// `download`: which year's packet, and what to call the file.
    let valueYear: Int?
    let fileName: String?

    var id: String {
        "\(kindName):\(valueYear.map(String.init) ?? actionId)"
    }

    var kind: Kind? {
        Kind(rawValue: kindName)
    }

    var isPrimary: Bool {
        style == "primary"
    }

    enum CodingKeys: String, CodingKey {
        case label, style, url, screen, date, title, detail, min, max
        case actionId = "id"
        case kindName = "kind"
        case homeId = "home_id"
        case valueYear = "value_year"
        case fileName = "file_name"
    }
}

/// Stripe's page for the packet, and the payment to ask the server about on the way back.
struct TaxAppealCheckoutDTO: Decodable {
    let url: String
    let reference: String
}

struct TaxAppealPurchaseDTO: Decodable {
    /// They had this packet already, and this payment was given back.
    let duplicate: Bool?
}
