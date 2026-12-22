//
//  BusinessInboxView.swift
//  Pantopus
//
//  The business-side inbox — an in-screen frame of the owner dashboard
//  (same idiom as the owner ↔ catalog toggle). Messages lists the rooms
//  addressed to the business identity; Mentions lists the neighborhood
//  posts matched to the business. Both ship loading / empty / loaded /
//  error. On a big screen the tapped conversation or post opens beside
//  its list.
//
//  Android twin: `ui/screens/businesses/inbox/BusinessInboxScreen.kt`.
//

import SwiftUI

@MainActor
public struct BusinessInboxView: View {
    @State private var viewModel: BusinessInboxViewModel
    @State private var replyTarget: BusinessInboxMention?
    /// Open beside the list on a big screen: a conversation from Messages, a post from Mentions. Each half keeps its own.
    @State private var openedRoom: BusinessInboxOpened?
    @State private var openedPost: BusinessInboxOpened?
    /// A conversation or a post was listed since the inbox was opened.
    @State private var hasHadRows = false
    /// The last answer had none; kept while the other section, or the same one again, is read.
    @State private var hadNone = false
    @Environment(\.openBeside) private var openBeside

    private let onBack: @MainActor () -> Void
    /// Drawn as Business Mode's Orders · Inbox (2026-12-20): the tab's header replaces the bar.
    private var embedded = false
    /// Opens a chat room (`roomId`, counterpart display name, handle).
    private let onOpenRoom: @MainActor (String, String, String) -> Void
    /// Opens a matched neighborhood post by id.
    private let onOpenPost: @MainActor (String) -> Void

    /// `initialSection`: Mentions when the inbox opens from a nearby Pulse ask (Wave F's action queue).
    public init(
        businessId: String,
        initialSection: BusinessInboxSection = .messages,
        onBack: @escaping @MainActor () -> Void,
        onOpenRoom: @escaping @MainActor (String, String, String) -> Void = { _, _, _ in },
        onOpenPost: @escaping @MainActor (String) -> Void = { _ in },
        embedded: Bool = false
    ) {
        _viewModel = State(initialValue: BusinessInboxViewModel(businessId: businessId, initialSection: initialSection))
        self.onBack = onBack
        self.onOpenRoom = onOpenRoom
        self.onOpenPost = onOpenPost
        self.embedded = embedded
    }

    /// Test / preview seam — inject a view-model that skips the network.
    init(
        viewModel: BusinessInboxViewModel,
        onBack: @escaping @MainActor () -> Void,
        onOpenRoom: @escaping @MainActor (String, String, String) -> Void = { _, _, _ in },
        onOpenPost: @escaping @MainActor (String) -> Void = { _ in }
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onBack = onBack
        self.onOpenRoom = onOpenRoom
        self.onOpenPost = onOpenPost
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            if !embedded {
                ContentDetailTopBar(title: headerTitle, onBack: onBack, action: nil)
            }
            if openBeside == nil {
                list(beside: false)
            } else {
                ListBesideDetail(
                    opened: viewModel.section == .messages ? $openedRoom : $openedPost,
                    hasRows: hasRows,
                    isNew: isNew,
                    onItemChanged: { Task { await viewModel.refresh() } },
                    list: { beside in list(beside: beside) },
                    detail: { item in detail(item) },
                    placeholder: { placeholder }
                )
            }
        }
        // No `.offlineBanner` here — this frame always renders inside
        // `BusinessOwnerView`, which already carries the offline strip.
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("businessInbox")
        .task { await viewModel.load() }
        .onDisappear { viewModel.teardown() }
        .refreshesOnStoreChange(affects: { $0.names(topic: ScreenTopic.chats, kind: .messagesList) }, perform: {
            viewModel.invalidateMessages()
        })
        .onReceive(NotificationCenter.default.publisher(for: .pulsePostsDidChange), perform: postChanged)
        .onChange(of: replyTarget) { answered, _ in cardClosed(on: answered) }
        .onChange(of: viewModel.state) { _, state in follow(state) }
        .sheet(item: $replyTarget) { mention in
            BusinessInboxReplySheet(viewModel: viewModel, mention: mention)
                .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
        }
    }

    private var headerTitle: String {
        viewModel.totalUnread > 0 ? "Inbox (\(viewModel.totalUnread))" : "Inbox"
    }

    /// `beside`: a tap opens beside it.
    private func list(beside: Bool) -> some View {
        VStack(spacing: Spacing.s0) {
            sectionToggle
            if let failure = viewModel.refreshFailure, viewModel.section == .messages {
                Button { Task { await viewModel.refresh() } } label: {
                    Text(failure).pointerHighlight(outset: Spacing.s2)
                }
                .font(Theme.Font.caption)
                .padding(Spacing.s3)
            }
            stateBody(beside: beside)
        }
    }

    // MARK: - Section toggle

    private var sectionToggle: some View {
        HStack(spacing: Spacing.s2) {
            ForEach(BusinessInboxSection.allCases, id: \.self) { candidate in
                sectionChip(candidate)
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        .accessibilityIdentifier("businessInbox.sections")
    }

    private func sectionChip(_ candidate: BusinessInboxSection) -> some View {
        let selected = viewModel.section == candidate
        return Button {
            Task { await viewModel.select(candidate) }
        } label: {
            HStack(spacing: Spacing.s2) {
                Icon(
                    candidate.icon,
                    size: 14,
                    color: selected ? Theme.Color.business : Theme.Color.appTextMuted
                )
                Text(candidate.title)
                    .font(.system(size: 13, weight: selected ? .semibold : .regular))
                    .foregroundStyle(selected ? Theme.Color.business : Theme.Color.appTextSecondary)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, Spacing.s2)
            .background(selected ? Theme.Color.businessBg : Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.pill, style: .continuous)
                    .stroke(selected ? Theme.Color.business : Theme.Color.appBorder, lineWidth: 1)
            )
            .pointerLift(cornerRadius: Radii.pill)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? [.isSelected] : [])
        .accessibilityIdentifier("businessInbox.section.\(candidate.rawValue)")
    }

    // MARK: - States

    @ViewBuilder private func stateBody(beside: Bool) -> some View {
        switch viewModel.state {
        case .loading:
            loadingLayout
        case let .loadedRooms(rooms):
            ScrollView {
                LazyVStack(spacing: Spacing.s2) {
                    ForEach(rooms) { room in
                        BusinessInboxRoomCard(room: room, isOpen: beside && openedRoom?.id == room.id) {
                            open(room, beside: beside)
                        }
                        .listKeyHighlight(room.id)
                    }
                    if viewModel.canLoadMore {
                        Button {
                            Task { await viewModel.loadMore() }
                        } label: {
                            Text(viewModel.isLoadingMore ? "Loading…" : "Load more messages").pointerHighlight(outset: Spacing.s2)
                        }
                        .disabled(viewModel.isLoadingMore || viewModel.isRefreshingRooms)
                        .padding(Spacing.s3)
                        .accessibilityIdentifier("businessInbox.loadMore")
                    }
                }
                .padding(Spacing.s4)
            }
            .refreshable { await viewModel.refresh() }
            .accessibilityIdentifier("businessInbox.messagesList")
            .listKeys(rooms, opened: openedRoom?.id) { open($0, beside: beside) }
        case let .loadedMentions(mentions):
            ScrollView {
                LazyVStack(spacing: Spacing.s2) {
                    mentionsHeaderBanner
                    ForEach(mentions) { mention in
                        mentionRow(mention, beside: beside)
                            .listKeyHighlight(mention.id)
                    }
                }
                .padding(Spacing.s4)
            }
            .refreshable { await viewModel.refresh() }
            .accessibilityIdentifier("businessInbox.mentionsList")
            .listKeys(mentions, opened: openedPost?.id) { open($0, beside: beside) }
        case .empty:
            let asksToVerify = viewModel.section == .mentions && viewModel.verificationRequired
            if asksToVerify, isNew, WideLayout.isBigScreen {
                // The page is the note's: what to do next stands right under it.
                VStack(spacing: Spacing.s3) {
                    emptyLayout
                    mentionsHeaderBanner
                        .frame(maxWidth: 480)
                        .padding(.horizontal, Spacing.s4)
                        .besideFold()
                }
                .fixedSize(horizontal: false, vertical: true)
                .centeredClearOfFold()
            } else {
                if asksToVerify { mentionsHeaderBanner.padding([.horizontal, .top], Spacing.s4) }
                emptyLayout
            }
        case let .error(message):
            EmptyState(
                icon: .alertCircle,
                headline: viewModel.section == .messages
                    ? "Couldn't load messages"
                    : "Couldn't load mentions",
                subcopy: message,
                cta: EmptyState.CTA(title: "Retry") { await viewModel.refresh() },
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .accessibilityIdentifier("businessInbox.error")
        }
    }

    private var loadingLayout: some View {
        VStack(spacing: Spacing.s2) {
            ForEach(0..<5, id: \.self) { _ in
                Shimmer(height: 72, cornerRadius: Radii.lg)
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .accessibilityIdentifier("businessInbox.loading")
    }

    @ViewBuilder private var emptyLayout: some View {
        switch viewModel.section {
        case .messages:
            EmptyState(
                icon: .messageSquare,
                headline: "No messages yet",
                subcopy: "Conversations people start with this business land here.",
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .accessibilityIdentifier("businessInbox.empty")
        case .mentions:
            EmptyState(
                icon: .atSign,
                headline: "No posts mention your business yet",
                subcopy: "Nearby posts matched to your categories show up here.",
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .accessibilityIdentifier("businessInbox.empty")
        }
    }

    @ViewBuilder
    private func mentionRow(_ mention: BusinessInboxMention, beside: Bool) -> some View {
        let isOpen = beside && openedPost?.id == mention.id
        if mention.canReply {
            BusinessInboxMentionCard(
                mention: mention,
                isOpen: isOpen,
                onOpen: { open(mention, beside: beside) },
                onReply: { replyTarget = mention }
            )
        } else {
            BusinessInboxMentionCard(mention: mention, isOpen: isOpen) { open(mention, beside: beside) }
        }
    }

    @ViewBuilder private var mentionsHeaderBanner: some View {
        if viewModel.verificationRequired {
            HStack(spacing: Spacing.s2) {
                Icon(.shieldAlert, size: 15, color: Theme.Color.warning)
                Text("Verify your business to reply in Pulse. Start in Activity & legal.")
                    .font(.system(size: 12.5, weight: .medium)).foregroundStyle(Theme.Color.warning)
                Spacer(minLength: 0)
            }
            .padding(12)
            .background(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).fill(Theme.Color.warningBg))
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("businessInbox.verifyPrompt")
        } else if let quota = viewModel.weeklyReplies {
            HStack(spacing: Spacing.s2) {
                Icon(.checkCircle, size: 14, color: Theme.Color.business)
                VStack(alignment: .leading, spacing: 1) {
                    Text("\(quota.remaining) of \(quota.limit) replies to matched posts left this week")
                        .font(.system(size: 12.5, weight: .semibold)).foregroundStyle(Theme.Color.business)
                    Text("Posts that mention or tag your business don't count.")
                        .font(.system(size: 11.5)).foregroundStyle(Theme.Color.appTextSecondary)
                }
                .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            .padding(12)
            .background(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).fill(Theme.Color.businessBg))
            .accessibilityIdentifier("businessInbox.weeklyQuota")
        }
    }
}

// MARK: - Beside the list

/// What is open beside the list. A conversation keeps the name it was opened with: the rows are read again as messages
/// come, and another name would make the conversation anew.
private enum BusinessInboxOpened: Hashable {
    case room(id: String, name: String)
    case post(id: String)

    var id: String {
        switch self {
        case let .room(id, _), let .post(id): id
        }
    }
}

private extension BusinessInboxView {
    func open(_ room: BusinessInboxRoom, beside: Bool) {
        if !beside {
            onOpenRoom(room.id, room.title, room.handle)
        } else if openedRoom?.id != room.id {
            openedRoom = .room(id: room.id, name: room.title)
        }
    }

    func open(_ mention: BusinessInboxMention, beside: Bool) {
        if beside { openedPost = .post(id: mention.id) } else { onOpenPost(mention.id) }
    }

    /// The screen a tap pushes elsewhere, by its route in the Place and Business Mode stacks and in the Profile stack. A
    /// conversation there would mark what arrives as read, so it isn't there while the inbox is behind another sub-tab.
    @ViewBuilder func detail(_ item: BusinessInboxOpened) -> some View {
        switch item {
        case let .room(id, name):
            let room = BusinessOrdersTabRoot.room(id, name, viewModel.businessId)
            openBeside?(HubRoute.chatConversation(room), YouRoute.chatConversation(room))
                .environment(\.chatConversationShowsBack, false)
                .leavesWithItsSubTab()
        case let .post(id):
            openBeside?(HubRoute.pulsePost(postId: id), YouRoute.pulsePost(postId: id))
        }
    }

    var placeholder: some View {
        let isMessages = viewModel.section == .messages
        return BesideListNote(
            icon: isMessages ? .messageSquareText : .atSign,
            line: isMessages ? "Pick a conversation to read it here." : "Pick a post to read it here.",
            identifier: "businessInbox.besidePlaceholder"
        )
    }

    var hasRows: Bool {
        switch viewModel.state {
        case .loading, .loadedRooms, .loadedMentions: true
        case .empty, .error: false
        }
    }

    /// Nothing to pick so far, in either section: the note has the page to itself. The first row brings the two sides,
    /// and they stay.
    var isNew: Bool {
        !hasHadRows && (viewModel.state == .loading ? hadNone : !hasRows)
    }

    /// The post beside the list was answered or changed on its own page: its card follows.
    func postChanged(_ note: Notification) {
        guard let openedPost, let change = note.userInfo?[PulsePostsRefresh.changeKey] as? PulsePostChange,
              change.postId == openedPost.id, viewModel.section == .mentions else { return }
        Task { await viewModel.refresh() }
    }

    /// The other way round: "Reply as business" was open over the post's card, and the post beside it shows the reply.
    func cardClosed(on mention: BusinessInboxMention?) {
        guard let mention, mention.id == openedPost?.id else { return }
        let topics: Set<String> = [ScreenTopic.post(mention.id)]
        NotificationCenter.default.post(name: .screenStoreChanged, object: nil, userInfo: ["topics": topics])
    }

    /// The list was read again: what it no longer has closes beside it.
    func follow(_ state: BusinessInboxSectionState) {
        switch state {
        case .loading:
            break
        case let .loadedRooms(rooms):
            hasHadRows = true
            // With more to load, one that isn't here can be further down.
            if let openedRoom, !viewModel.canLoadMore, !rooms.contains(where: { $0.id == openedRoom.id }) { self.openedRoom = nil }
        case let .loadedMentions(mentions):
            hasHadRows = true
            if let openedPost, !mentions.contains(where: { $0.id == openedPost.id }) { self.openedPost = nil }
        case .empty:
            hadNone = true
            if viewModel.section == .messages { openedRoom = nil } else { openedPost = nil }
        case .error:
            hadNone = true
            // For the conversations: this member may not read them any more. For the posts: only that they weren't read.
            if viewModel.section == .messages { openedRoom = nil }
        }
    }
}
