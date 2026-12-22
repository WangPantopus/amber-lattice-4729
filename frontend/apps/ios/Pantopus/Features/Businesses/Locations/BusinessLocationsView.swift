//
//  BusinessLocationsView.swift
//  Pantopus
//
//  Locations & Hours: the business's places from `GET /api/businesses/:id/locations`. Tapping one opens it
//  (`BusinessLocationEditorView`), and the add button adds another, for whoever may.
//

import SwiftUI

public struct BusinessLocationsView: View {
    @State private var viewModel: BusinessLocationsViewModel

    public init(businessId: String) {
        _viewModel = State(initialValue: BusinessLocationsViewModel(businessId: businessId))
    }

    public var body: some View {
        ListOfRowsView(dataSource: viewModel)
            .accessibilityIdentifier("businessLocations")
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .task { await viewModel.load() }
            .sheet(item: $viewModel.editing) { target in
                BusinessLocationEditorView(viewModel: viewModel.editor(for: target))
                    // A long editor: a page-sized sheet on an iPad; phones keep their sheet.
                    .presentationSizingPageOnIPad()
                    // A sheet isn't in the screen's reading column: its bar stays inside the sheet.
                    .environment(\.readableColumnInsets, .zero)
            }
    }
}
