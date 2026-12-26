//
//  MyListingsView.swift
//  Pantopus
//
//  T6.3f / P14 — concrete List-of-Rows screen backed by
//  `MyListingsViewModel`. The view stays thin; the projection lives in
//  the ViewModel.
//

import SwiftUI

/// `GET /api/listings/me` wrapped in the List-of-Rows archetype.
struct MyListingsView: View {
    @State private var viewModel: MyListingsViewModel
    @Environment(\.openBeside) private var openBeside
    @State private var insights: InsightsPath?

    init(viewModel: MyListingsViewModel = MyListingsViewModel()) {
        _viewModel = State(initialValue: viewModel)
    }

    var body: some View {
        ListOfRowsView(dataSource: viewModel) {
            InsightsRow(line: "What sold, who looked, and how long things take") { insights = InsightsPath(path: "listings") }
        }
        .opensBeside(openBeside, placeholder: "Pick a listing to see it here.", icon: .tag) { row in
            [HubRoute.listingDetail(listingId: row.id), YouRoute.listingDetail(listingId: row.id)]
        }
        .opensInsights($insights)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .onAppear { Analytics.track(.screenMyListingsViewed) }
    }
}

#Preview {
    NavigationStack { MyListingsView() }
}
