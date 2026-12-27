//
//  SearchResultOpener.swift
//  Pantopus
//
//  How a row in a search opens its result beside the results on a big screen
//  (`SearchListShell.opensBeside`).
//

import SwiftUI

/// Opens a search result beside the results (`SearchListShell.opensBeside`): true when it did, false when the row
/// should push as before.
public struct SearchResultOpener {
    let open: @MainActor (AnyHashable) -> Bool
    /// Opens the row's own result: for the shared row, which has only its `RowModel`.
    let openOwn: @MainActor () -> Bool
    /// The row's result is the one open beside the results: the row is tinted, and read as selected.
    public let isOpen: Bool

    @MainActor
    public func callAsFunction(_ result: some Hashable) -> Bool {
        open(AnyHashable(result))
    }
}

public extension EnvironmentValues {
    /// Set while a search's results have the opened result beside them: a row asks it before pushing.
    @Entry var searchResultOpener: SearchResultOpener?
}
