//
//  BusinessQuotesListView.swift
//  Pantopus
//
//  Every quote a business sent, by where it stands. A quote opens in its conversation, written as the business, where
//  its card has everything that can be done with it; on a big screen beside the list. Mirrors Android
//  `BusinessQuotesListScreen`.
//

import SwiftUI

public struct BusinessQuotesListView: View {
    @State private var viewModel: BusinessQuotesListViewModel
    @Environment(\.openBeside) private var openBeside
    /// What Business Mode last asked its Orders tab for: "1 quote asked" opens on what is pending.
    private let asked: BusinessTabRequest?

    init(
        businessId: String,
        onOpenChat: @escaping @MainActor (InboxConversationDestination) -> Void,
        onOpenRequest: @escaping @MainActor @Sendable (String) -> Void = { _ in },
        onOpenLocal: @escaping @MainActor @Sendable (LocalRequestsRoute) -> Void = { _ in },
        asked: BusinessTabRequest? = nil
    ) {
        self.asked = asked
        _viewModel = State(initialValue: BusinessQuotesListViewModel(
            businessId: businessId,
            onOpenChat: onOpenChat,
            onOpenRequest: onOpenRequest,
            onOpenLocal: onOpenLocal
        ))
    }

    public var body: some View {
        list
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
            // A local request answered, passed on or gone, or what the business chose changed.
            .onReceive(NotificationCenter.default.publisher(for: LocalRequestsChanged.name)) { note in
                if let said = note.object as? String { viewModel.toast = ToastMessage(text: said) }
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

    private var list: ListOfRowsView<BusinessQuotesListViewModel, EmptyView> {
        let list = ListOfRowsView(dataSource: viewModel)
        guard let openBeside else { return list }
        return list.opensBeside(placeholder: "Pick a quote to see it here.", icon: .fileText) { row in
            switch viewModel.opening(ofRow: row.id) {
            case let .conversation(card):
                AnyView(QuoteConversationBeside(card: card, viewModel: viewModel, openBeside: openBeside))
            case let .request(id):
                openBeside(HubRoute.dispatchDetail(id: id, businessId: viewModel.businessId))
            case let .localRequest(lead):
                openBeside(HubRoute.localRequests(.request(businessId: viewModel.businessId, lead)))
            case nil:
                nil
            }
        }
    }
}

/// A quote's conversation beside the list: found first, as a tap does before it pushes it.
private struct QuoteConversationBeside: View {
    let card: BusinessQuoteCardDTO
    let viewModel: BusinessQuotesListViewModel
    let openBeside: OpenBeside
    @State private var conversation: InboxConversationDestination?
    @State private var problem: String?
    @Environment(\.besideList) private var besideList

    var body: some View {
        ZStack {
            if let conversation {
                openBeside(HubRoute.chatConversation(conversation))
                    .environment(\.chatConversationShowsBack, false)
                    .leavesWithItsSubTab()
            } else if let problem {
                EmptyState(
                    icon: .alertCircle,
                    headline: "Couldn't open the conversation",
                    subcopy: problem,
                    cta: EmptyState.CTA(title: "Try again") { await find() },
                    tint: Theme.Color.businessBg,
                    accent: Theme.Color.business
                )
                .centeredClearOfFold()
                .accessibilityIdentifier("businessQuotes.conversation.error")
            } else {
                loading
            }
        }
        .task { await find() }
        // Withdrawn, accepted, paid or billed there: its row moves with it, and the conversation stays.
        .onReceive(NotificationCenter.default.publisher(for: .quoteCardChanged)) { _ in besideList?.itemChanged() }
    }

    private var loading: some View {
        VStack(spacing: Spacing.s3) {
            Shimmer(height: 52, cornerRadius: Radii.lg)
            Shimmer(height: 148, cornerRadius: Radii.lg)
            Shimmer(height: 72, cornerRadius: Radii.lg)
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s4)
        .readableColumn()
        .accessibilityIdentifier("businessQuotes.conversation.loading")
    }

    private func find() async {
        problem = nil
        do {
            conversation = try await viewModel.conversation(for: card)
        } catch {
            guard !Task.isCancelled else { return }
            problem = BusinessQuotesListViewModel.conversationProblem(error)
        }
    }
}
