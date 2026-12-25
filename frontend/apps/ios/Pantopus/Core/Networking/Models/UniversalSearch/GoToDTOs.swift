//
//  GoToDTOs.swift
//  Pantopus
//
//  The screens of Pantopus a search asks for ("my receipts", "when is garbage day?"), as `GET /api/go-to` answers.
//

import Foundation

struct GoToResponse: Decodable {
    let goTo: [GoToPlace]

    enum CodingKeys: String, CodingKey {
        case goTo = "go_to"
    }
}

/// One of them. The server names only what this person may open.
struct GoToPlace: Decodable, Hashable, Identifiable {
    /// The screen, the same on the three apps.
    let key: String
    let icon: String
    let title: String
    /// Where it is, or whose it is.
    let detail: String
    /// Its address on the web.
    let path: String
    let homeId: String?
    let businessId: String?

    var id: String {
        [key, homeId ?? "", businessId ?? ""].joined(separator: ":")
    }

    enum CodingKeys: String, CodingKey {
        case key, icon, title, detail, path
        case homeId = "home_id"
        case businessId = "business_id"
    }
}
