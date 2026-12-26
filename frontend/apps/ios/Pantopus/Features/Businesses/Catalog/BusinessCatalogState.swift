//
//  BusinessCatalogState.swift
//  Pantopus
//
//  What the catalog manager shows.
//

import Foundation

/// Four render states for the catalog manager.
public enum BusinessCatalogState: Sendable, Equatable {
    case loading
    /// No items yet — the categories still load so "Add item" can assign one.
    case empty(categories: [BusinessCatalogCategoryRow])
    case loaded(BusinessCatalogContent)
    case error(message: String)

    /// Categories regardless of which loaded-ish state we're in.
    public var categories: [BusinessCatalogCategoryRow] {
        switch self {
        case let .empty(categories): categories
        case let .loaded(content): content.categories
        case .loading, .error: []
        }
    }

    public var items: [BusinessCatalogItemRow] {
        if case let .loaded(content) = self { return content.items }
        return []
    }
}
