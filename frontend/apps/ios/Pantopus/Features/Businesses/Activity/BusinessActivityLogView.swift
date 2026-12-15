//
//  BusinessActivityLogView.swift
//  Pantopus
//
//  Who on the team did what, newest first, by day, for those who manage the team. Mirrors Android
//  `BusinessActivityLogScreen`.
//

import SwiftUI

public struct BusinessActivityLogView: View {
    @State private var viewModel: BusinessActivityLogViewModel

    public init(businessId: String) {
        _viewModel = State(initialValue: BusinessActivityLogViewModel(businessId: businessId))
    }

    public var body: some View {
        ListOfRowsView(dataSource: viewModel)
            .accessibilityIdentifier("businessActivity")
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .task { await viewModel.load() }
    }
}
