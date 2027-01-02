//
//  FinishedJobSaveDTOs.swift
//  Pantopus
//
//  "Save to my home" for a finished task (`/api/gigs/:gigId/home-save`) and a finished request
//  (`/api/dispatch/:id/home-save`): the homes to choose from, every field that would be saved there, or where it is saved.
//

import Foundation

/// A home a finished task can be saved to, as its person calls it.
struct FinishedJobHomeDTO: Decodable, Hashable, Identifiable {
    let id: String
    let name: String
    let address: String?
}

struct FinishedJobSaveDTO: Decodable, Hashable {
    let saved: Bool
    /// A task, before one is chosen: where it can go. None: there is nothing to offer.
    let homes: [FinishedJobHomeDTO]
    /// A task: the home that was read, or the one it is saved in.
    let home: FinishedJobHomeDTO?
    /// A request: its own home.
    let homeId: String?
    /// Stands for everything that was shown; it goes back with the save.
    let review: String?
    let service: String?
    /// When the work was finished (a task) or confirmed (a request).
    let doneAt: String?
    let doneBy: String?
    let priceCents: Int?
    let otherReaders: Int?

    private enum CodingKeys: String, CodingKey {
        case saved, homes, home, review, service
        case homeId = "home_id"
        case doneAt = "done_at"
        case confirmedAt = "confirmed_at"
        case doneBy = "done_by"
        case priceCents = "price_cents"
        case otherReaders = "other_readers"
    }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        saved = try c.decode(Bool.self, forKey: .saved)
        homes = c.lossyList(FinishedJobHomeDTO.self, forKey: .homes)
        home = c.lenient(FinishedJobHomeDTO.self, forKey: .home)
        homeId = c.lenient(String.self, forKey: .homeId)
        review = c.lenient(String.self, forKey: .review)
        service = c.lenient(String.self, forKey: .service)
        doneAt = c.lenient(String.self, forKey: .doneAt) ?? c.lenient(String.self, forKey: .confirmedAt)
        doneBy = c.lenient(String.self, forKey: .doneBy)
        priceCents = c.lenient(Int.self, forKey: .priceCents)
        otherReaders = c.lenient(Int.self, forKey: .otherReaders)
    }
}

/// `POST …/home-save`: exactly what was read. A request has its own home and no price.
struct FinishedJobSaveBody: Encodable {
    let save = true
    let review: String
    var homeId: String?
    var showPrice: Bool?

    private enum CodingKeys: String, CodingKey {
        case save, review
        case homeId = "home_id"
        case showPrice = "show_price"
    }
}
