//
//  CatalogSizeDTOs.swift
//  Pantopus
//
//  A count for each size (or flavor, or color) of an item: what the server says of it, and what the item's form sends.
//  `docs/product/stock-by-size/api.md`.
//

import Foundation

/// A count for each size (or flavor, or color) of an item counted one by one (`docs/product/stock-by-size/api.md`).
public struct CatalogOptionCounts: Decodable, Sendable, Hashable {
    public let groupId: String
    /// The shop's own word: "Size", "Flavor".
    public let groupName: String
    public let total: Int
    public let options: [Size]
    /// An older version of Pantopus wrote another total beside the sizes: each one is counted again.
    public let doubtful: Bool?

    public struct Size: Decodable, Sendable, Hashable {
        public let optionId: String
        public let name: String
        public let left: Int
        /// None is left, or the shop marked it.
        public let soldOut: Bool

        private enum CodingKeys: String, CodingKey {
            case name, left
            case optionId = "option_id"
            case soldOut = "sold_out"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case total, options, doubtful
        case groupId = "group_id"
        case groupName = "group_name"
    }
}

/// One size's count as the item's form sends it. `seen`: the number it opened with; `left` equal to it means "not touched".
public struct CatalogSizeCount: Encodable, Sendable, Hashable {
    public let optionId: String
    public let left: Int
    public let seen: Int?

    public init(optionId: String, left: Int, seen: Int? = nil) {
        self.optionId = optionId
        self.left = left
        self.seen = seen
    }

    private enum CodingKeys: String, CodingKey {
        case left, seen
        case optionId = "option_id"
    }
}

/// `option_counts` as an item is saved with it.
struct CatalogSizeCountsBody: Encodable {
    let groupId: String
    let counts: [CatalogSizeCount]

    private enum CodingKeys: String, CodingKey {
        case counts
        case groupId = "group_id"
    }
}

/// The item's counts by size alone (`PATCH …/catalog/items/:itemId`).
struct CatalogItemCountsBody: Encodable {
    let optionCounts: CatalogSizeCountsBody

    private enum CodingKeys: String, CodingKey {
        case optionCounts = "option_counts"
    }
}
