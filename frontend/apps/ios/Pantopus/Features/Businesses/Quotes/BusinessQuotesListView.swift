//
//  BusinessQuotesListView.swift
//  Pantopus
//
//  Every quote a business sent, by where it stands. A quote opens in its conversation, written as the business, where
//  its card has everything that can be done with it. Mirrors Android `BusinessQuotesListScreen`.
//

import SwiftUI

public struct BusinessQuotesListView: View {
    @State private var viewModel: BusinessQuotesListViewModel

    public init(businessId: String, onOpenChat: @escaping @MainActor (InboxConversationDestination) -> Void) {
        _viewModel = State(initialValue: BusinessQuotesListViewModel(businessId: businessId, onOpenChat: onOpenChat))
    }

    public var body: some View {
        ListOfRowsView(dataSource: viewModel)
            .accessibilityIdentifier("businessQuotes")
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            // Every arrival: a quote moves while nobody is looking (an accept, a deposit, its last day).
            .task { await viewModel.refresh() }
            .overlay(alignment: .bottom) {
                if let toast = viewModel.toast {
                    ToastView(message: toast)
                        .padding(.bottom, Spacing.s8)
                        .dismissToast(after: toast, minimum: 3) { viewModel.toast = nil }
                }
            }
    }
}
