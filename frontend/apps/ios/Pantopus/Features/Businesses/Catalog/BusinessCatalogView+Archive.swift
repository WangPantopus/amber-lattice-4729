//
//  BusinessCatalogView+Archive.swift
//  Pantopus
//
//  What a business archived, in the catalog's own list, and putting it back.
//

import SwiftUI

extension BusinessCatalogView {
    var archivedRows: [BusinessCatalogItemRow] {
        if case let .loaded(rows) = viewModel.archived { return rows }
        return []
    }

    @ViewBuilder var archivedItems: some View {
        switch viewModel.archived {
        case .unread, .loading:
            ForEach(0..<3, id: \.self) { _ in Shimmer(height: 66, cornerRadius: Radii.lg) }
        case let .failed(message):
            nothing(message)
            Button("Try again") { Task { await viewModel.loadArchived() } }
                .foregroundStyle(Theme.Color.business)
                .frame(minHeight: 44)
        case let .loaded(rows):
            let shown = filter.narrowed(rows)
            if shown.isEmpty {
                nothing(rows.isEmpty ? "Nothing is archived. Items you archive wait here, and you can put them back." : "No items match.")
            }
            ForEach(shown) { row in
                BusinessCatalogArchivedCard(row: row, canPutBack: rights.edits && !viewModel.isMutating) {
                    Task { await viewModel.setStatus(.active, of: row) }
                }
            }
        }
    }

    func nothing(_ text: String) -> some View {
        Text(text)
            .pantopusTextStyle(.small)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.vertical, Spacing.s6)
    }
}
