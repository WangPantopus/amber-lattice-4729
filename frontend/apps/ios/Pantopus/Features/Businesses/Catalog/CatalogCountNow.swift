//
//  CatalogCountNow.swift
//  Pantopus
//
//  The count the item's form opened with is sent beside a changed one, so that the server writes nothing over a count
//  that moved meanwhile (something was sold). What it answers then, and what the form does with it.
//

import Foundation

/// An item's count as the server has it now, after it refused to write over one the form never showed.
struct CatalogCountNow: Equatable {
    let itemId: String
    /// Nil: nobody counts it any more.
    let count: Int?

    /// Nil for any other failure.
    init?(itemId: String, refusedWith error: APIError) {
        guard case let .clientError(409, body) = error, APIError.code(in: body) == "COUNT_CHANGED",
              let refusal = try? JSONDecoder().decode(Refusal.self, from: Data((body ?? "").utf8)) else { return nil }
        self.itemId = itemId
        count = refusal.details.stockQuantity
    }

    private struct Refusal: Decodable {
        let details: Details

        struct Details: Decodable {
            let stockQuantity: Int?

            private enum CodingKeys: String, CodingKey {
                case stockQuantity = "stock_quantity"
            }
        }
    }
}

extension BusinessCatalogItemDraft {
    /// The form has been told the count as it is now: what is typed stays, and the next save is over this number.
    mutating func saw(count: Int?) {
        seededStock = count.map(String.init) ?? ""
    }
}
