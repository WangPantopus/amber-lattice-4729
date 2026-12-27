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

/// Which editor is open. An item stays the same one after it is saved and read again.
enum BusinessCatalogEditorTarget: Identifiable, Hashable {
    case create
    /// A new item that starts as this one.
    case copy(BusinessCatalogItemRow)
    case edit(BusinessCatalogItemRow)

    var id: String {
        switch self {
        case .create: "create"
        case let .copy(row): "copy-\(row.id)"
        case let .edit(row): row.id
        }
    }

    /// An item of the catalog, not a new one or a copy that isn't added yet.
    var isSaved: Bool {
        if case .edit = self { return true }
        return false
    }

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.id == rhs.id
    }

    func hash(into hasher: inout Hasher) {
        hasher.combine(id)
    }
}
