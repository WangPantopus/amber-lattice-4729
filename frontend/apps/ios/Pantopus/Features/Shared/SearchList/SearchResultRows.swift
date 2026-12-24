//
//  SearchResultRows.swift
//  Pantopus
//
//  A search's results one under another, or side by side on an iPad and the
//  iPhone Duo where the search gives its columns (`SearchListShell`'s
//  `resultColumns`).
//

import SwiftUI

/// The results, or the grey rows while they load: one list, or `columns` on an iPad and the Duo. The choice between the
/// two never changes on a device, so a fold keeps the place; `WideLayout.gridColumns` follows the fold itself. The
/// accessibility text sizes keep one column of the same grid.
struct SearchResultRows<Rows: View>: View {
    let columns: [GridItem]?
    @ViewBuilder let rows: () -> Rows

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        if let columns, WideLayout.mayBeBigScreen {
            LazyVGrid(
                columns: dynamicTypeSize.isAccessibilitySize
                    ? [GridItem(.flexible(), alignment: columns.first?.alignment)] : columns,
                spacing: 0,
                content: rows
            )
        } else {
            LazyVStack(spacing: 0, content: rows)
        }
    }
}

/// A grey row while the results load, with margins of its own as a result has, so both stand in the same columns.
struct SearchResultShimmerRow: View {
    var body: some View {
        HStack(spacing: Spacing.s3) {
            Shimmer(width: 40, height: 40, cornerRadius: Radii.pill)
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Shimmer(width: 180, height: 14)
                Shimmer(width: 120, height: 12)
            }
            Spacer()
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md))
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3 / 2)
    }
}

/// The grey rows while a search is read.
struct SearchResultsShimmer: View {
    let columns: [GridItem]?

    var body: some View {
        ScrollView {
            SearchResultRows(columns: columns) {
                ForEach(0..<6, id: \.self) { _ in
                    SearchResultShimmerRow()
                }
            }
            .padding(.vertical, Spacing.s4 - Spacing.s3 / 2)
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("searchListShimmer")
    }
}
