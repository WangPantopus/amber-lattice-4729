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
    /// What Business Mode last asked its Orders tab for: "1 quote asked" opens on what is pending.
    private let asked: BusinessTabRequest?

    init(
        businessId: String,
        onOpenChat: @escaping @MainActor (InboxConversationDestination) -> Void,
        onOpenRequest: @escaping @MainActor @Sendable (String) -> Void = { _ in },
        asked: BusinessTabRequest? = nil
    ) {
        self.asked = asked
        _viewModel = State(initialValue: BusinessQuotesListViewModel(
            businessId: businessId,
            onOpenChat: onOpenChat,
            onOpenRequest: onOpenRequest
        ))
    }

    public var body: some View {
        ListOfRowsView(dataSource: viewModel)
            .accessibilityIdentifier("businessQuotes")
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            // Every arrival: a quote moves while nobody is looking (an accept, a deposit, its last day).
            .task { await viewModel.refresh() }
            .onChange(of: asked) { _, asked in
                if asked?.waiting == true, asked?.subTab == .quotes { viewModel.showPending() }
            }
            // A quote request answered or passed on (Track A dispatch).
            .onReceive(NotificationCenter.default.publisher(for: .dispatchInvitesChanged)) { _ in
                Task { await viewModel.refresh() }
            }
            .overlay(alignment: .bottom) {
                if let toast = viewModel.toast {
                    ToastView(message: toast)
                        .padding(.bottom, Spacing.s8)
                        .dismissToast(after: toast, minimum: 3) { viewModel.toast = nil }
                }
            }
    }
}
