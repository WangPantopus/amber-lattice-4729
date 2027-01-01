//
//  ChatListView.swift
//  Pantopus
//
//  Chat list (Inbox tab) entry point. Three frames: loading shimmer,
//  empty (verified-floor reassurance), populated. Underline filter
//  tabs (not pills). Compose FAB / new-message intent surfaced as a
//  top-bar pencil button + empty-state CTA. Row tap → conversation
//  detail (T2.2 placeholder).
//

import SwiftUI

/// Chat list screen.
public struct ChatListView: View {
    @Environment(\.selectedConversationRowId) private var openRowId
    @State private var viewModel: ChatListViewModel
    private let onOpenConversation: @MainActor (ConversationRowContent) -> Void
    private let onCompose: @MainActor () -> Void
    private let onOpenSearch: @MainActor () -> Void
    /// Whether the list has no conversations, for the conversation column beside it on a wide screen.
    private let onEmptyChange: @MainActor (Bool) -> Void

    init(
        viewModel: ChatListViewModel = ChatListViewModel(),
        onOpenConversation: @escaping @MainActor (ConversationRowContent) -> Void = { _ in },
        onCompose: @escaping @MainActor () -> Void = {},
        onOpenSearch: @escaping @MainActor () -> Void = {},
        onEmptyChange: @escaping @MainActor (Bool) -> Void = { _ in }
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onOpenConversation = onOpenConversation
        self.onCompose = onCompose
        self.onOpenSearch = onOpenSearch
        self.onEmptyChange = onEmptyChange
    }

    public var body: some View {
        content
            // The title, search and filters slide away while the list scrolls
            // down, and come back near its top (founder request 2026-11-07).
            .scrollAwayHeader(fill: Theme.Color.appSurface) {
                VStack(spacing: Spacing.s0) {
                    ChatListTopBar(onCompose: onCompose)
                    ChatListSearchBar(skeleton: viewModel.state.isLoading) {
                        onOpenSearch()
                    }
                    ChatListFilterTabs(
                        active: viewModel.activeFilter,
                        unreadByFilter: viewModel.unreadByFilter,
                        skeleton: viewModel.state.isLoading
                    ) { viewModel.selectFilter($0) }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .background(Theme.Color.appSurface)
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .refreshFailureToast($viewModel.refreshFailureMessage)
            .hiddenChatToast($viewModel.refreshFailureMessage)
            .overlay(alignment: .bottom) {
                if let notice = viewModel.muteNotice {
                    ToastView(message: notice)
                        .padding(.bottom, Spacing.s10)
                        .dismissToast(after: notice) { viewModel.muteNotice = nil }
                }
            }
            .task {
                ChatPerformance.signposter.emitEvent("InboxLoad")
                await viewModel.load()
            }
            .refreshesOnStoreChange(
                affects: { $0.names(topic: ScreenTopic.chats, kind: .messagesList) },
                perform: { viewModel.refreshAfterChange() }
            )
            // The Inbox tab keeps the list through a fold or a turn: it stops
            // listening only once no screen shows it.
            .onAppear { viewModel.presentationDidAppear() }
            .onDisappear { viewModel.presentationDidDisappear() }
            .onChange(of: viewModel.state.isEmpty, initial: true) { _, isEmpty in onEmptyChange(isEmpty) }
            .accessibilityIdentifier("chatList")
    }

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case .loading: loadingFrame
        case .empty: emptyFrame
        case let .loaded(rows): populatedFrame(rows)
        case let .error(message): errorFrame(message)
        }
    }

    private var loadingFrame: some View {
        ScrollView {
            VStack(spacing: Spacing.s0) {
                ForEach(0..<6, id: \.self) { _ in ChatListSkeletonRow() }
            }
        }
        .accessibilityIdentifier("chatListLoading")
    }

    private var emptyFrame: some View {
        VStack(spacing: Spacing.s0) {
            // Pantopus AI stays reachable before the first conversation.
            ConversationRow(content: viewModel.aiRow) { onOpenConversation(viewModel.aiRow) }
            emptyMessage
        }
        .accessibilityIdentifier("chatListEmpty")
    }

    private var emptyMessage: some View {
        VStack(spacing: 14) {
            Spacer()
            Icon(.send, size: 30, strokeWidth: 1.8, color: Theme.Color.primaryInk)
                .frame(width: 72, height: 72)
                .background(Theme.Color.primary50)
                .clipShape(Circle())
            Text("No conversations yet")
                .font(.system(size: 20, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text("Message someone to get started.")
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 260)
            Button(action: onCompose) {
                HStack(spacing: Spacing.s2) {
                    Icon(.edit2, size: 15, strokeWidth: 2.4, color: Theme.Color.appTextInverse)
                    Text("New message")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                }
                .padding(.horizontal, 22)
                .frame(height: 44)
                .background(Theme.Color.primarySolid)
                .clipShape(Capsule())
            }
            .buttonStyle(.plain)
            .pointerLift(cornerRadius: Radii.pill)
            .accessibilityIdentifier("chatListNewMessage")
            HStack(spacing: Spacing.s2) {
                Icon(.shieldCheck, size: 13, color: Theme.Color.primaryInk)
                Text("People you block can't message you")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(Theme.Color.appSurfaceMuted)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .padding(.top, Spacing.s3)
            .accessibilityIdentifier("chatListVerifiedFloor")
            Spacer()
        }
        .padding(Spacing.s5)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func populatedFrame(_ rows: [ConversationRowContent]) -> some View {
        ScrollViewReader { proxy in
            chats(rows)
                .listArrowKeys(rows.map(\.id), openRow: openRowId, proxy: proxy) { id in
                    if let row = rows.first(where: { $0.id == id }) { onOpenConversation(row) }
                }
        }
    }

    private func chats(_ rows: [ConversationRowContent]) -> some View {
        ScrollView {
            LazyVStack(spacing: Spacing.s0) {
                ForEach(rows) { row in
                    if row.variant == .aiAssistant {
                        ConversationRow(content: row) { onOpenConversation(row) }
                    } else {
                        SwipeableConversationRow(
                            content: viewModel.shown(row),
                            onTap: { onOpenConversation(row) },
                            onMute: { viewModel.toggleMute(storageKey: row.storageKey) },
                            onHide: { viewModel.hideConversation(storageKey: row.storageKey) }
                        )
                    }
                }
                if let filter = viewModel.emptyFilter {
                    filterEmptyLine(filter)
                }
                if let cursor = viewModel.nextPageCursor {
                    Button {
                        Task { await viewModel.loadMore() }
                    } label: {
                        if viewModel.isLoadingMore {
                            ProgressView()
                        } else {
                            Text("Load more conversations")
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle(Theme.Color.primaryInk)
                        }
                    }
                    .frame(minHeight: 44)
                    .pointerHighlightsWords()
                    .disabled(viewModel.isLoadingMore)
                    .task(id: cursor) { await viewModel.loadMore() }
                    .accessibilityIdentifier("chatListLoadMore")
                }
            }
        }
        .refreshable { await viewModel.refresh() }
        .onAppear { ChatPerformance.mark("InboxRows", rows: rows.count) }
        .accessibilityIdentifier("chatListContent")
    }

    /// Per-filter copy for a filter with no matches, under the AI row.
    private func filterEmptyLine(_ filter: ChatFilter) -> some View {
        let copy: (headline: String, subcopy: String) =
            switch filter {
            case .unread: ("No unread messages", "You\u{2019}re all caught up.")
            case .gigs: ("No gig conversations", "Conversations about gigs show up here.")
            case .market: ("No Market conversations", "Conversations about Market listings show up here.")
            case .all: ("No conversations yet", "Message someone to get started.")
            }
        return VStack(spacing: Spacing.s1) {
            Text(copy.headline)
                .font(.system(size: 16, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(copy.subcopy)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            Button { viewModel.selectFilter(.all) } label: {
                Text("View all")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Theme.Color.primaryInk)
                    .padding(.horizontal, Spacing.s3)
                    .frame(minHeight: 44)
            }
            .buttonStyle(.plain)
            .pointerHighlightsWords()
            .accessibilityIdentifier("chatListFilterViewAll")
        }
        .padding(.horizontal, Spacing.s5)
        .padding(.vertical, Spacing.s6)
        .frame(maxWidth: .infinity)
        .accessibilityIdentifier("chatListFilterEmpty")
    }

    private func errorFrame(_ message: String) -> some View {
        VStack(spacing: Spacing.s3) {
            Spacer()
            Icon(.alertCircle, size: 40, color: Theme.Color.error)
            Text("Couldn't load chat")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(message)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            Button { Task { await viewModel.refresh() } } label: {
                Text("Try again")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .padding(.horizontal, 22)
                    .frame(height: 44)
                    .background(Theme.Color.primarySolid)
                    .clipShape(Capsule())
            }
            .buttonStyle(.plain)
            .pointerLift(cornerRadius: Radii.pill)
            .accessibilityIdentifier("chatListRetry")
            Spacer()
        }
        .padding(Spacing.s5)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityIdentifier("chatListError")
    }
}

private extension ChatListState {
    var isLoading: Bool {
        if case .loading = self { true } else { false }
    }

    var isEmpty: Bool {
        if case .empty = self { true } else { false }
    }
}

// MARK: - Top bar

private struct ChatListTopBar: View {
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    let onCompose: @MainActor () -> Void

    var body: some View {
        ZStack {
            Text("Messages")
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            HStack(spacing: Spacing.s1) {
                // Messages opens from the chat button over the tab you were on
                // (founder decision 2026-11-08); Back returns there.
                if let rootTabs {
                    Button {
                        rootTabs.closeMessages()
                    } label: {
                        HStack(spacing: 2) {
                            Icon(.chevronLeft, size: 24, strokeWidth: 2.2, color: Theme.Color.primaryTint)
                            Text(rootTabs.messagesReturnTab.label)
                                .font(.system(size: 17))
                                .foregroundStyle(Theme.Color.primaryTint)
                                .lineLimit(1)
                        }
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .pointerHighlightsWords()
                    .accessibilityLabel("Back to \(rootTabs.messagesReturnTab.label)")
                    .accessibilityIdentifier("messages.back")
                }
                Spacer()
                Button(action: onCompose) {
                    Icon(.edit2, size: 20, color: Theme.Color.appText)
                        .frame(width: 36, height: 36)
                        .hitArea(horizontal: 4, vertical: 4)
                }
                .buttonStyle(.plain)
                .pointerHighlight(cornerRadius: Radii.pill)
                .accessibilityLabel("New message")
                .accessibilityIdentifier("chatListComposeButton")
            }
        }
        .padding(.leading, Spacing.s1)
        .padding(.trailing, Spacing.s3)
        // The Back button's 44 points keep the bar's height with 6 above and below.
        .padding(.vertical, 6)
        .background(Theme.Color.appSurface)
        // On an iPad the bar runs the window's width: Back in its top-left corner, New message in its top-right.
        .topBarSpansWindow()
    }
}

// MARK: - Search bar

private struct ChatListSearchBar: View {
    let skeleton: Bool
    let onTap: @MainActor () -> Void

    var body: some View {
        Group {
            if skeleton {
                Shimmer(height: 44, cornerRadius: Radii.md)
            } else {
                Button(action: onTap) {
                    HStack(spacing: 10) {
                        Icon(.search, size: 17, color: Theme.Color.appTextSecondary)
                        Text("Search people and messages")
                            .font(.system(size: 13.5, weight: .medium))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                        Spacer()
                    }
                    .padding(.horizontal, 14)
                    .frame(height: 44)
                    .background(Theme.Color.appSurfaceSunken)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                }
                .buttonStyle(.plain)
                .pointerCardHover(cornerRadius: Radii.md)
                .accessibilityIdentifier("chatListSearchButton")
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s1)
        .background(Theme.Color.appSurface)
    }
}

// MARK: - Filter tabs

private struct ChatListFilterTabs: View {
    let active: ChatFilter
    let unreadByFilter: [ChatFilter: Int]
    let skeleton: Bool
    let onSelect: @MainActor (ChatFilter) -> Void

    var body: some View {
        HStack(spacing: Spacing.s0) {
            // Launch cuts #4 / #3: the Gigs and Market filters are hidden.
            if skeleton {
                ForEach(0..<ChatFilter.launchCases.count, id: \.self) { _ in
                    Shimmer(width: 48, height: 14, cornerRadius: Radii.xs)
                        .padding(.trailing, Spacing.s6)
                        .padding(.bottom, Spacing.s3)
                }
            } else {
                ForEach(ChatFilter.launchCases, id: \.rawValue) { filter in
                    tabButton(filter: filter)
                        .padding(.trailing, Spacing.s6)
                }
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(.leading, Spacing.s4)
        .padding(.top, Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
    }

    private func tabButton(filter: ChatFilter) -> some View {
        Button { onSelect(filter) } label: {
            HStack(spacing: 6) {
                Text(filter.label)
                    .font(.system(size: 13.5, weight: filter == active ? .bold : .medium))
                    .foregroundStyle(filter == active ? Theme.Color.appText : Theme.Color.appTextSecondary)
                if let badge = unreadByFilter[filter], badge > 0, filter == .unread {
                    Text("\(badge)")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(filter == active ? Theme.Color.appTextInverse : Theme.Color.appTextSecondary)
                        .padding(.horizontal, 5)
                        .frame(minWidth: 18, minHeight: 16)
                        .background(filter == active ? Theme.Color.primarySolid : Theme.Color.appSurfaceSunken)
                        .clipShape(Capsule())
                }
            }
            .padding(.bottom, Spacing.s3)
            .overlay(alignment: .bottom) {
                if filter == active {
                    Rectangle()
                        .fill(Theme.Color.primary600)
                        .frame(height: 2)
                        .clipShape(RoundedRectangle(cornerRadius: 2, style: .continuous))
                }
            }
            .hitArea(horizontal: 10, vertical: 8)
        }
        .buttonStyle(.plain)
        .pointerHighlightsWords()
        .accessibilityLabel(filter.label)
        .accessibilityAddTraits(filter == active ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("chatListFilter_\(filter.rawValue)")
    }
}

// MARK: - Skeleton row

private struct ChatListSkeletonRow: View {
    var body: some View {
        HStack(spacing: Spacing.s3) {
            Shimmer(width: 44, height: 44, cornerRadius: 22)
            VStack(alignment: .leading, spacing: 7) {
                Shimmer(width: 140, height: 12, cornerRadius: Radii.xs)
                Shimmer(width: 220, height: 10, cornerRadius: Radii.xs)
            }
            Spacer(minLength: Spacing.s0)
            Shimmer(width: 26, height: 9, cornerRadius: Radii.xs)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, 14)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
        .accessibilityHidden(true)
    }
}
