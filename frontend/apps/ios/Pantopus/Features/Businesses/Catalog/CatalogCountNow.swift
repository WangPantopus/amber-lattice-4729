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
    /// Where each size is counted: the ones that moved, as they are now.
    var sizes: [Size] = []
    /// The item as it is now, where the form didn't know that each size is counted.
    var row: BusinessCatalogItemRow?

    struct Size: Decodable, Equatable {
        let optionId: String
        let left: Int

        private enum CodingKeys: String, CodingKey {
            case left
            case optionId = "option_id"
        }
    }

    init(row: BusinessCatalogItemRow) {
        itemId = row.id
        count = row.stockQuantity
        self.row = row
    }

    /// Nil for any other failure.
    init?(itemId: String, refusedWith error: APIError) {
        guard case let .clientError(409, body) = error, APIError.code(in: body) == "COUNT_CHANGED",
              let refusal = try? JSONDecoder().decode(Refusal.self, from: Data((body ?? "").utf8)) else { return nil }
        self.itemId = itemId
        count = refusal.details.stockQuantity
        sizes = refusal.details.options ?? []
    }

    /// One whole count was sent for an item that has one for each size.
    static func saysCountedBySize(_ error: APIError) -> Bool {
        guard case let .clientError(409, body) = error else { return false }
        return APIError.code(in: body) == "COUNTED_BY_OPTION"
    }

    private struct Refusal: Decodable {
        let details: Details

        struct Details: Decodable {
            let stockQuantity: Int?
            let options: [Size]?

            private enum CodingKeys: String, CodingKey {
                case options
                case stockQuantity = "stock_quantity"
            }
        }
    }
}

extension BusinessCatalogItemDraft {
    /// The form has been told the counts as they are now: what else is typed stays, and the next save is over these numbers.
    mutating func saw(_ now: CatalogCountNow) {
        if let row = now.row {
            let fresh = BusinessCatalogItemDraft(row: row)
            (stock, seededStock, sizes) = (fresh.stock, fresh.seededStock, fresh.sizes)
        } else if !now.sizes.isEmpty {
            sizes.saw(now.sizes)
        } else {
            let count = now.count.map(String.init) ?? ""
            // The old total cannot tell us which size sold. Never pair stale entries with the new total on retry.
            stock = count
            seededStock = count
            if sizes.was == nil { sizes.counts.removeAll() }
        }
    }
}
