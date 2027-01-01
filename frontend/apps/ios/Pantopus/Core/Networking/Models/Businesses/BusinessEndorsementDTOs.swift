//
//  BusinessEndorsementDTOs.swift
//  Pantopus
//

import Foundation

/// How many homes nearby endorse a business, and for what.
public struct BusinessEndorsementsDTO: Decodable, Sendable, Hashable {
    public let count: Int
    public let byCategory: [Category]
    /// Enough of them to mean something.
    public let show: Bool

    public struct Category: Decodable, Sendable, Hashable, Identifiable {
        public let category: String
        public let count: Int

        public var id: String {
            category
        }
    }

    private enum CodingKeys: String, CodingKey {
        case count, show
        case byCategory = "by_category"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        count = c.lenient(Int.self, forKey: .count) ?? 0
        byCategory = c.lossyList(Category.self, forKey: .byCategory)
        show = c.lenient(Bool.self, forKey: .show) ?? false
    }
}

public struct MyBusinessEndorsementsDTO: Decodable, Sendable {
    public let endorsedCategories: [String]

    private enum CodingKeys: String, CodingKey {
        case endorsedCategories = "endorsed_categories"
    }
}
