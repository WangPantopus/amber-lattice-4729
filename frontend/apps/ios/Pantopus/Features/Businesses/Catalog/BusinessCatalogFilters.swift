//
//  BusinessCatalogFilters.swift
//  Pantopus
//
//  Finding an item in a long catalog: words, one category, and which items (on the page, drafts, or what was archived).
//

import SwiftUI

/// What of the catalog is listed.
struct BusinessCatalogFilter: Equatable {
    enum Show: String, CaseIterable, Identifiable {
        case all, active, draft, archived

        var id: String {
            rawValue
        }

        var label: String {
            switch self {
            case .all: "All"
            case .active: "On your page"
            case .draft: "Drafts"
            case .archived: "Archived"
            }
        }
    }

    var words = ""
    var show = Show.all
    var categoryId: String?

    /// The whole list, in its own order: only then can an item be moved among the others.
    var isWhole: Bool {
        words.trimmingCharacters(in: .whitespaces).isEmpty && show == .all && categoryId == nil
    }

    func narrowed(_ rows: [BusinessCatalogItemRow]) -> [BusinessCatalogItemRow] {
        let wanted = words.lowercased().split(whereSeparator: \.isWhitespace)
        return rows.filter { row in
            if show == .active, row.status != .active { return false }
            if show == .draft, row.status != .draft { return false }
            if let categoryId, row.categoryId != categoryId { return false }
            guard !wanted.isEmpty else { return true }
            let said = [row.name, row.description, row.categoryName, row.kind.label].compactMap { $0 }.joined(separator: " ").lowercased()
            return wanted.allSatisfy { said.contains($0) }
        }
    }
}

/// The search box, which items, and which category. A short catalog is read at a glance, so it gets no search box.
@MainActor
struct BusinessCatalogFilterBar: View {
    @Binding var filter: BusinessCatalogFilter
    let itemCount: Int
    let categories: [BusinessCatalogCategoryRow]
    @FocusState private var isSearching: Bool

    private static let longCatalog = 8

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if itemCount > Self.longCatalog || !filter.words.isEmpty {
                BusinessSearchField(
                    text: $filter.words,
                    focused: isSearching,
                    prompt: "Search your items",
                    identifier: "businessCatalog.search"
                )
                .focused($isSearching)
            }
            HStack(spacing: Spacing.s2) {
                picker(filter.show.label, isSet: filter.show != .all, identifier: "businessCatalog.show") {
                    Picker("Which items", selection: $filter.show) {
                        ForEach(BusinessCatalogFilter.Show.allCases) { Text($0.label).tag($0) }
                    }
                }
                if !categories.isEmpty {
                    picker(categoryName ?? "Every category", isSet: categoryName != nil, identifier: "businessCatalog.category") {
                        Picker("Category", selection: $filter.categoryId) {
                            Text("Every category").tag(String?.none)
                            ForEach(categories) { Text($0.name).tag(String?.some($0.id)) }
                        }
                    }
                }
                Spacer(minLength: Spacing.s0)
            }
        }
    }

    private var categoryName: String? {
        categories.first { $0.id == filter.categoryId }?.name
    }

    private func picker(
        _ title: String,
        isSet: Bool,
        identifier: String,
        @ViewBuilder choices: () -> some View
    ) -> some View {
        Menu { choices() } label: {
            HStack(spacing: Spacing.s1) {
                Text(title)
                    .scaledFont(13, weight: .semibold)
                    .lineLimit(1)
                Icon(.chevronDown, size: 14, color: isSet ? Theme.Color.business : Theme.Color.appTextSecondary)
            }
            .foregroundStyle(isSet ? Theme.Color.business : Theme.Color.appText)
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 36)
            .background(isSet ? Theme.Color.businessBg : Theme.Color.appSurface, in: Capsule())
            .overlay(Capsule().strokeBorder(isSet ? Theme.Color.business : Theme.Color.appBorder, lineWidth: 1))
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .accessibilityIdentifier(identifier)
    }
}
