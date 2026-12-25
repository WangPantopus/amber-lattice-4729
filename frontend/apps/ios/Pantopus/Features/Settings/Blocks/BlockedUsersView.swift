//
//  BlockedUsersView.swift
//  Pantopus
//
//  Thin wrapper around `ListOfRowsView` backed by
//  `BlockedUsersViewModel`. Wired from the Settings index Blocked
//  users row. The Settings stack hides the system nav bar, so this
//  view supplies its own top bar matching `GroupedListView`'s 52pt
//  chrome.
//

import SwiftUI

public struct BlockedUsersView: View {
    @State private var viewModel: BlockedUsersViewModel
    private let onBack: @MainActor () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    init(
        viewModel: BlockedUsersViewModel = BlockedUsersViewModel(),
        onBack: @escaping @MainActor () -> Void
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onBack = onBack
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            SettingsTopBar(title: "Blocked users", onBack: onBack)
                .accessibilityIdentifier("blockedUsersTopBar")
            ZStack {
                // Reads the list, and draws it on a phone; on a big screen its loading, empty and error states.
                ListOfRowsView(dataSource: viewModel)
                    .opacity(cards == nil ? 1 : 0)
                    .allowsHitTesting(cards == nil)
                    .keysRest(while: cards != nil)
                    .accessibilityHidden(cards != nil)
                if let cards {
                    BlockedUsersCards(sections: cards, monoFooter: viewModel.monoFooter) { await viewModel.refresh() }
                }
            }
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        }
        .background(Theme.Color.appBg)
        .overlay(alignment: .bottom) { toastOverlay }
        .accessibilityIdentifier("blockedUsers")
        .onDisappear { viewModel.retire() }
        .onChange(of: viewModel.sessionIsCurrent) { _, current in
            if !current { viewModel.retire() }
        }
    }

    /// The people as cards, for an iPad or the open Duo; nil elsewhere and until they are read.
    private var cards: [RowSection]? {
        guard WideLayout.isBigScreen, !typeSize.isAccessibilitySize, case let .loaded(sections, _) = viewModel.state else { return nil }
        return sections
    }

    @ViewBuilder private var toastOverlay: some View {
        if let toast = viewModel.toast {
            ToastView(message: toast)
                .padding(.bottom, Spacing.s10)
                .dismissToast(after: toast, minimum: 3) {
                    viewModel.toast = nil
                }
                .accessibilityIdentifier("blockedUsers.toast")
        }
    }
}

/// Blocked and muted people on a big screen: each on a card with its Unblock or Unmute, as many across as fit.
private struct BlockedUsersCards: View {
    let sections: [RowSection]
    let monoFooter: String?
    let onRefresh: () async -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s5) {
                ForEach(sections) { section in
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        if let header = section.header { SectionHeader(header) }
                        WideCardColumns { columns in
                            LazyVGrid(columns: columns ?? [GridItem(.flexible())], spacing: Spacing.s3) {
                                ForEach(section.rows) { ListRowCard(row: $0) }
                            }
                        }
                        if let footer = section.footer {
                            Text(footer)
                                .font(.system(size: 11.5))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .besideFold()
                                .accessibilityIdentifier("listOfRowsSectionFooter_\(section.id)")
                        }
                    }
                }
                if let monoFooter {
                    Text(monoFooter)
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .frame(maxWidth: .infinity)
                        .besideFold()
                        .accessibilityIdentifier("listOfRowsMonoFooter")
                }
            }
            .padding(Spacing.s4)
        }
        .refreshable { await onRefresh() }
        .background(Theme.Color.appBg)
    }
}

#Preview {
    NavigationStack {
        BlockedUsersView {}
    }
}
