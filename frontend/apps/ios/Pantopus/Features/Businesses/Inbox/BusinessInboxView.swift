//
//  BusinessInboxView.swift
//  Pantopus
//
//  The business-side inbox — an in-screen frame of the owner dashboard
//  (same idiom as the owner ↔ catalog toggle). Messages lists the rooms
//  addressed to the business identity; Mentions lists the neighborhood
//  posts matched to the business. Both ship loading / empty / loaded /
//  error.
//
//  Android twin: `ui/screens/businesses/inbox/BusinessInboxScreen.kt`.
//

import SwiftUI

@MainActor
public struct BusinessInboxView: View {
    @State private var viewModel: BusinessInboxViewModel
    @State private var replyTarget: BusinessInboxMention?
    @State private var replyDraft = ""
    @State private var replyAttachment: BusinessReplyAttachmentRequest?
    @State private var replyError: String?
    @State private var isSendingReply = false

    private let onBack: @MainActor () -> Void
    /// Opens a chat room (`roomId`, counterpart display name, handle).
    private let onOpenRoom: @MainActor (String, String, String) -> Void
    /// Opens a matched neighborhood post by id.
    private let onOpenPost: @MainActor (String) -> Void

    public init(
        businessId: String,
        onBack: @escaping @MainActor () -> Void,
        onOpenRoom: @escaping @MainActor (String, String, String) -> Void = { _, _, _ in },
        onOpenPost: @escaping @MainActor (String) -> Void = { _ in }
    ) {
        _viewModel = State(initialValue: BusinessInboxViewModel(businessId: businessId))
        self.onBack = onBack
        self.onOpenRoom = onOpenRoom
        self.onOpenPost = onOpenPost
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
            ContentDetailTopBar(title: headerTitle, onBack: onBack, action: nil)
            sectionToggle
            if let failure = viewModel.refreshFailure, viewModel.section == .messages {
                Button(failure) { Task { await viewModel.refresh() } }
                    .font(Theme.Font.caption)
                    .padding(Spacing.s3)
            }
            stateBody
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
        .sheet(item: $replyTarget) { mention in
            replySheet(for: mention)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
    }

    private var headerTitle: String {
        viewModel.totalUnread > 0 ? "Inbox (\(viewModel.totalUnread))" : "Inbox"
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
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? [.isSelected] : [])
        .accessibilityIdentifier("businessInbox.section.\(candidate.rawValue)")
    }

    // MARK: - States

    @ViewBuilder private var stateBody: some View {
        switch viewModel.state {
        case .loading:
            loadingLayout
        case let .loadedRooms(rooms):
            ScrollView {
                LazyVStack(spacing: Spacing.s2) {
                    ForEach(rooms) { room in
                        BusinessInboxRoomCard(room: room) {
                            onOpenRoom(room.id, room.title, room.handle)
                        }
                    }
                    if viewModel.canLoadMore {
                        Button(viewModel.isLoadingMore ? "Loading…" : "Load more messages") {
                            Task { await viewModel.loadMore() }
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
        case let .loadedMentions(mentions):
            ScrollView {
                LazyVStack(spacing: Spacing.s2) {
                    mentionsHeaderBanner
                    ForEach(mentions) { mention in
                        mentionRow(mention)
                    }
                }
                .padding(Spacing.s4)
            }
            .refreshable { await viewModel.refresh() }
            .accessibilityIdentifier("businessInbox.mentionsList")
        case .empty:
            emptyLayout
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
    private func mentionRow(_ mention: BusinessInboxMention) -> some View {
        if mention.canReply {
            BusinessInboxMentionCard(mention: mention, onOpen: { onOpenPost(mention.id) }, onReply: { openReply(for: mention) })
        } else {
            BusinessInboxMentionCard(mention: mention) { onOpenPost(mention.id) }
        }
    }

    private func openReply(for mention: BusinessInboxMention) {
        replyDraft = ""
        replyAttachment = nil
        replyError = nil
        replyTarget = mention
    }

    @ViewBuilder private var mentionsHeaderBanner: some View {
        if viewModel.verificationRequired {
            HStack(spacing: Spacing.s2) {
                Icon(.shieldAlert, size: 15, color: Theme.Color.warning)
                Text("Verify your business to reply in Pulse.")
                    .font(.system(size: 12.5, weight: .medium)).foregroundStyle(Theme.Color.warning)
                Spacer(minLength: 0)
            }
            .padding(12)
            .background(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).fill(Theme.Color.warningBg))
        } else if let quota = viewModel.weeklyReplies {
            HStack(spacing: Spacing.s2) {
                Icon(.checkCircle, size: 14, color: Theme.Color.business)
                Text("\(quota.remaining) of \(quota.limit) unsolicited replies left this week")
                    .font(.system(size: 12.5, weight: .semibold)).foregroundStyle(Theme.Color.business)
                Spacer(minLength: 0)
            }
            .padding(12)
            .background(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).fill(Theme.Color.businessBg))
            .accessibilityIdentifier("businessInbox.weeklyQuota")
        }
    }

    private func replySheet(for mention: BusinessInboxMention) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack {
                Text("Reply as business").font(.system(size: 17, weight: .bold)).foregroundStyle(Theme.Color.appText)
                Spacer()
                Text("\(replyDraft.count)/600").font(.system(size: 12))
                    .foregroundStyle(replyDraft.count > 600 ? Theme.Color.error : Theme.Color.appTextMuted)
            }
            Text("\(mention.authorName): \(mention.body)")
                .font(.system(size: 13)).foregroundStyle(Theme.Color.appTextSecondary).lineLimit(2)
            TextField("Write a helpful reply (no external links)", text: $replyDraft, axis: .vertical)
                .lineLimit(3...6)
                .font(.system(size: 15))
                .padding(12)
                .background(RoundedRectangle(cornerRadius: Radii.md).fill(Theme.Color.appSurface))
                .overlay(RoundedRectangle(cornerRadius: Radii.md).stroke(Theme.Color.appBorder, lineWidth: 1))
                .accessibilityIdentifier("businessInbox.replyDraft")
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    replyAttachPill("No chip", selected: replyAttachment == nil) { replyAttachment = nil }
                    let msgRef = BusinessReplyAttachmentRequest(type: "message_quote")
                    replyAttachPill("Message for quote", selected: replyAttachment == msgRef) { replyAttachment = msgRef }
                    let pageRef = BusinessReplyAttachmentRequest(type: "business_page")
                    replyAttachPill("Business page", selected: replyAttachment == pageRef) { replyAttachment = pageRef }
                    ForEach((viewModel.attachmentChoices?.catalogItems ?? []).prefix(6)) { item in
                        let ref = BusinessReplyAttachmentRequest(type: "catalog_item", id: item.id)
                        replyAttachPill(item.label, selected: replyAttachment == ref) { replyAttachment = ref }
                    }
                }
            }
            if let replyError {
                Text(replyError).font(.system(size: 12.5)).foregroundStyle(Theme.Color.error)
            }
            Spacer(minLength: 0)
            Button {
                Task {
                    isSendingReply = true
                    let err = await viewModel.submitBusinessReply(postId: mention.id, text: replyDraft, attachment: replyAttachment)
                    isSendingReply = false
                    if let err { replyError = err } else { replyTarget = nil }
                }
            } label: {
                Text(isSendingReply ? "Sending…" : "Post business reply")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(.white)
                    .frame(maxWidth: .infinity, minHeight: 46)
                    .background(Capsule().fill(Theme.Color.businessSolid))
            }
            .buttonStyle(.plain)
            .disabled(isSendingReply || replyDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .accessibilityIdentifier("businessInbox.replySubmit")
        }
        .padding(Spacing.s4)
        .background(Theme.Color.appBg)
    }

    private func replyAttachPill(_ title: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 12, weight: selected ? .semibold : .medium))
                .foregroundStyle(selected ? Theme.Color.business : Theme.Color.appTextSecondary)
                .lineLimit(1)
                .padding(.horizontal, 10)
                .frame(height: 28)
                .background(Capsule().fill(selected ? Theme.Color.businessBg : Theme.Color.appSurface))
                .overlay(Capsule().stroke(selected ? Theme.Color.business : Theme.Color.appBorder, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Rows

@MainActor
struct BusinessInboxRoomCard: View {
    let room: BusinessInboxRoom
    let onOpen: @MainActor () -> Void

    var body: some View {
        Button { onOpen() } label: {
            HStack(spacing: Spacing.s3) {
                ZStack {
                    Circle()
                        .fill(room.isUnread ? Theme.Color.businessBg : Theme.Color.appSurfaceSunken)
                        .frame(width: 44, height: 44)
                    Text(initials)
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(Theme.Color.business)
                    AvatarPhoto(url: room.avatarURL)
                        .frame(width: 44, height: 44)
                }
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: Spacing.s2) {
                        Text(room.title)
                            .font(.system(size: 14, weight: room.isUnread ? .bold : .semibold))
                            .foregroundStyle(Theme.Color.appText)
                            .lineLimit(1)
                        Spacer(minLength: Spacing.s1)
                        if !room.timeAgo.isEmpty {
                            Text(room.timeAgo)
                                .font(.system(size: 11))
                                .foregroundStyle(Theme.Color.appTextMuted)
                        }
                    }
                    if !room.preview.isEmpty {
                        Text(room.preview)
                            .font(.system(size: 12.5))
                            .foregroundStyle(
                                room.isUnread ? Theme.Color.appText : Theme.Color.appTextSecondary
                            )
                            .lineLimit(1)
                    }
                }
                if room.isUnread {
                    Text("\(room.unreadCount)")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                        .padding(.horizontal, Spacing.s2)
                        .frame(minWidth: 20, minHeight: 20)
                        .background(Theme.Color.businessSolid)
                        .clipShape(Capsule())
                }
            }
            .padding(14)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityIdentifier("businessInbox.room.\(room.id)")
    }

    private var initials: String {
        let source = room.title.hasPrefix("@") ? String(room.title.dropFirst()) : room.title
        let letters = source
            .split(separator: " ")
            .prefix(2)
            .compactMap { $0.first.map(String.init) }
            .joined()
        return letters.isEmpty ? "?" : letters.uppercased()
    }
}

@MainActor
struct BusinessInboxMentionCard: View {
    let mention: BusinessInboxMention
    let onOpen: @MainActor () -> Void
    var onReply: (@MainActor () -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Button { onOpen() } label: {
                HStack(alignment: .top, spacing: Spacing.s3) {
                    ZStack {
                        Circle().fill(Theme.Color.businessBg).frame(width: 44, height: 44)
                        Icon(.fileText, size: 18, color: Theme.Color.business)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: Spacing.s2) {
                            Text(mention.authorName)
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(Theme.Color.appText)
                                .lineLimit(1)
                            if let basis = mention.basisLabel {
                                Text(basis)
                                    .font(.system(size: 10.5, weight: .semibold))
                                    .foregroundStyle(Theme.Color.business)
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 2)
                                    .background(Capsule().fill(Theme.Color.businessBg))
                            }
                            Spacer(minLength: Spacing.s1)
                            if !mention.timeAgo.isEmpty {
                                Text(mention.timeAgo)
                                    .font(.system(size: 11))
                                    .foregroundStyle(Theme.Color.appTextMuted)
                            }
                        }
                        if !mention.body.isEmpty {
                            Text(mention.body)
                                .font(.system(size: 12.5))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .lineLimit(2)
                        }
                        if !mention.engagement.isEmpty {
                            Text(mention.engagement)
                                .font(.system(size: 11))
                                .foregroundStyle(Theme.Color.appTextMuted)
                                .padding(.top, Spacing.s1)
                        }
                    }
                    Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                        .padding(.top, Spacing.s1)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if mention.alreadyReplied {
                Text("Replied as business")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.business)
                    .padding(.leading, 56)
            } else if let onReply {
                Button(action: onReply) {
                    HStack(spacing: 5) {
                        Icon(.messageSquare, size: 12, color: .white)
                        Text("Reply as business")
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(.white)
                    }
                    .padding(.horizontal, 12)
                    .frame(height: 30)
                    .background(Capsule().fill(Theme.Color.businessSolid))
                }
                .buttonStyle(.plain)
                .padding(.leading, 56)
                .accessibilityIdentifier("businessInbox.mention.reply.\(mention.id)")
            }
        }
        .padding(14)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityIdentifier("businessInbox.mention.\(mention.id)")
    }
}
