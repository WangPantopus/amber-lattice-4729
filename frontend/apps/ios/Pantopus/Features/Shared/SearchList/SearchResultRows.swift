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
/// two never changes on a device, so a fold keeps the place; `WideLayout.gridColumns` follows the fold itself.
struct SearchResultRows<Rows: View>: View {
    let columns: [GridItem]?
    /// Between the rows, and between the columns when the rows bring no margins of their own.
    var gap: CGFloat = 0
    @ViewBuilder let rows: () -> Rows

    var body: some View {
        if let columns, WideLayout.mayBeBigScreen {
            LazyVGrid(columns: columns.map(spaced), spacing: gap, content: rows)
        } else {
            LazyVStack(spacing: gap, content: rows)
        }
    }

    private func spaced(_ column: GridItem) -> GridItem {
        gap == 0 ? column : GridItem(column.size, spacing: gap, alignment: column.alignment)
    }
}
