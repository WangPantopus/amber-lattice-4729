//
//  WalletActivityListView.swift
//  Pantopus
//
//  WS5.1 — paginated wallet transaction list (history / all activity).
//

import SwiftUI

public struct WalletActivityListView: View {
    @State private var viewModel: WalletActivityListViewModel
    private let onBack: @MainActor () -> Void

    public init(
        viewModel: WalletActivityListViewModel,
        onBack: @escaping @MainActor () -> Void
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onBack = onBack
    }

    public var body: some View {
        // Opened straight from a saved stack, this asks as Wallet does.
        SensitiveScreenGuard(reason: "Verify to access your Wallet", onRejected: onBack) {
            guardedBody
        }
    }

    private var guardedBody: some View {
        VStack(spacing: Spacing.s0) {
            topBar
            content
        }
        .background(Theme.Color.appBg)
        .sensitiveScreen()
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await viewModel.load() }
        .refreshable { await viewModel.refresh() }
        .accessibilityIdentifier("walletActivityList")
    }

    private var topBar: some View {
        HStack(spacing: Spacing.s2) {
            Button(action: onBack) {
                Icon(.chevronLeft, size: 22, color: Theme.Color.appText)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .pointerHighlight(cornerRadius: Radii.pill)
            .accessibilityLabel("Back")
            Spacer(minLength: Spacing.s0)
            Text(viewModel.title)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: Spacing.s0)
            Color.clear.frame(width: 44, height: 44)
        }
        .padding(.horizontal, Spacing.s2)
        .frame(height: 48)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        // On an iPad the bar runs the window's width, Back in its top-left corner.
        .topBarSpansWindow()
    }

    private func loadMore(after item: WalletActivityItem) {
        Task { await viewModel.loadMoreIfNeeded(currentItemId: item.id) }
    }

    @ViewBuilder
    private var content: some View {
        switch viewModel.state {
        case .loading:
            ScrollView {
                WideCardColumns { columns in
                    LazyVGrid(columns: columns ?? [GridItem(.flexible())], spacing: Spacing.s3) {
                        ForEach(0..<6, id: \.self) { _ in FeedSkeletonCard() }
                    }
                }
                .padding(Spacing.s4)
            }
        case .empty:
            EmptyState(
                icon: .history,
                headline: "No activity yet",
                subcopy: "Earnings, withdrawals, and tips will show up here."
            )
            .frame(maxHeight: .infinity)
        case let .error(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load activity",
                subcopy: message,
                cta: .init(title: "Retry") { await viewModel.refresh() }
            )
            .frame(maxHeight: .infinity)
        case let .loaded(items):
            ScrollView {
                Group {
                    if WideLayout.mayBeBigScreen {
                        WideCardColumns { columns in
                            WalletActivityGrid(items: items, columns: columns, onAppearLast: loadMore)
                        }
                    } else {
                        WalletActivityGroupedList(items: items, onAppearLast: loadMore)
                    }
                }
                .padding(Spacing.s4)
            }
        }
    }
}

/// A big screen's list: a card for each payment, its day on it, running on across as many columns as fit (most days have
/// one payment, so a row for each day would leave the other columns blank). Where one column fits (and on the closed Duo)
/// it is the phone's one card of rows under their days, in the same grid, so folding or turning keeps the place.
private struct WalletActivityGrid: View {
    let items: [WalletActivityItem]
    let columns: [GridItem]?
    let onAppearLast: (WalletActivityItem) -> Void

    var body: some View {
        let cards = columns != nil
        let card = RoundedRectangle(cornerRadius: Radii.lg + 2, style: .continuous)
        LazyVGrid(
            columns: columns ?? [GridItem(.flexible(), spacing: Spacing.s0)],
            alignment: .leading,
            spacing: cards ? Spacing.s3 : Spacing.s0
        ) {
            ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                VStack(alignment: .leading, spacing: Spacing.s0) {
                    if cards || index == 0 || items[index - 1].day != item.day {
                        WalletActivityDay(title: item.day, isFirst: cards || index == 0)
                    }
                    WalletActivityRow(item: item, isLast: cards || index == items.count - 1)
                }
                .background(cards ? Theme.Color.appSurface : Color.clear, in: card)
                .overlay(card.stroke(cards ? Theme.Color.appBorder : Color.clear, lineWidth: 1))
                .onAppear {
                    if index == items.count - 1 { onAppearLast(item) }
                }
            }
        }
        .background(cards ? Color.clear : Theme.Color.appSurface)
        .overlay(card.stroke(cards ? Color.clear : Theme.Color.appBorder, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: cards ? Radii.sm : Radii.lg + 2, style: .continuous))
        .pantopusShadow(.sm)
    }
}

/// The day over its payments.
private struct WalletActivityDay: View {
    let title: String
    let isFirst: Bool

    var body: some View {
        Text(title)
            .font(.system(size: 9.5, weight: .bold))
            .tracking(0.7)
            .textCase(.uppercase)
            .foregroundStyle(Theme.Color.appTextMuted)
            .padding(.horizontal, 14)
            .padding(.top, isFirst ? Spacing.s2 : Spacing.s3)
            .padding(.bottom, Spacing.s1)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct WalletActivityGroupedList: View {
    let items: [WalletActivityItem]
    let onAppearLast: (WalletActivityItem) -> Void

    var body: some View {
        // Lazy: rows compose as they scroll into view, so the trailing
        // `onAppear` paging hook fires on scroll rather than immediately
        // for every page at once.
        LazyVStack(alignment: .leading, spacing: Spacing.s0) {
            ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                if index == 0 || items[index - 1].day != item.day {
                    WalletActivityDay(title: item.day, isFirst: index == 0)
                }
                WalletActivityRow(item: item, isLast: index == items.count - 1)
                    .onAppear {
                        if index == items.count - 1 { onAppearLast(item) }
                    }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg + 2, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg + 2, style: .continuous))
        .pantopusShadow(.sm)
    }
}
