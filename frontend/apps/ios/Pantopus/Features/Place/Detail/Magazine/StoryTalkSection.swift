//
//  StoryTalkSection.swift
//  Pantopus
//
//  "Locals talking" under a story (Around you Magazine): the story's post,
//  read and changed through the post page's own model and endpoints, as the
//  Pulse card does. Repost and "Repost with your words", the reactions the
//  server names for Around you (`reaction_palette`: a sensitive story gets
//  a subdued set), the threaded replies with Reply, heart, Delete and
//  Report, and the reply box. A fold or a turn that makes the reader anew
//  gives the reply box its keyboard back.
//

import SwiftUI

struct StoryTalkSection: View {
    let talk: PulsePostDetailViewModel
    let story: AroundYouStoryCardDTO
    let style: StoryReaderStyle
    /// The reply box got the keyboard.
    let onWriting: @MainActor () -> Void
    let onOpenProfile: @MainActor (String) -> Void
    @FocusState private var composerFocused: Bool
    @State private var commentPendingDelete: String?
    @State private var commentPendingReport: String?

    var body: some View {
        let ink = style.ink
        VStack(alignment: .leading, spacing: Spacing.s4) {
            Rectangle().fill(ink.border).frame(height: 1)
            header(ink)
            reactions(ink)
            thread(ink)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("storyTalk")
        .onChange(of: composerFocused) { _, focused in
            talk.isComposing = focused
            if focused { onWriting() }
        }
        .task { await giveKeyboardBack() }
        // An open story's box is left alone when a reply went (`UnsentReplies.went`), as an open post's is.
        .onAppear { talk.screens.screenDidAppear() }
        .onDisappear { talk.screens.screenDidDisappear() }
    }

    private var content: PulsePostDetailContent? {
        if case let .loaded(content) = talk.state { return content }
        return nil
    }

    // MARK: - Header

    private func header(_ ink: ReaderInk) -> some View {
        let count = content.map { $0.comments.count + $0.hiddenReplyCount } ?? story.post?.commentCount ?? 0
        return ViewThatFits(in: .horizontal) {
            HStack(alignment: .center, spacing: Spacing.s3) {
                title(count, ink: ink)
                Spacer(minLength: Spacing.s2)
                repostButtons(ink)
            }
            VStack(alignment: .leading, spacing: Spacing.s3) {
                title(count, ink: ink)
                HStack(spacing: Spacing.s2) { repostButtons(ink) }
            }
        }
    }

    private func title(_ count: Int, ink: ReaderInk) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Locals talking (\(count))")
                .scaledFont(14, weight: .bold, relativeTo: .subheadline)
                .foregroundStyle(ink.text)
                .accessibilityAddTraits(.isHeader)
            if story.isSensitive {
                Text("Quieter reactions for sensitive local news")
                    .scaledFont(11, relativeTo: .caption2)
                    .foregroundStyle(ink.textMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    @ViewBuilder
    private func repostButtons(_ ink: ReaderInk) -> some View {
        let reposted = talk.isReposted
        Button {
            Task { await talk.toggleRepost() }
        } label: {
            HStack(spacing: Spacing.s1) {
                Icon(.arrowsRepeat, size: 13, color: reposted ? ink.emerald : ink.textStrong)
                Text(reposted ? "Reposted" : "Repost")
                    .scaledFont(12, weight: .semibold, relativeTo: .caption)
                    .foregroundStyle(reposted ? ink.emerald : ink.textStrong)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 44)
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).strokeBorder(ink.border, lineWidth: 1))
            .contentShape(Rectangle())
            .pointerHighlight(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .disabled(content == nil)
        .accessibilityLabel(reposted ? "Undo repost" : "Repost to your connections in Pulse")
        .accessibilityIdentifier("storyRepost")
        Button {
            talk.beginQuote()
        } label: {
            Text("Repost with your words")
                .scaledFont(12, weight: .bold, relativeTo: .caption)
                .foregroundStyle(ReaderMasthead.callout)
                .padding(.horizontal, Spacing.s3)
                .frame(minHeight: 44)
                .background(ink.primaryFill, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .contentShape(Rectangle())
                .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .disabled(content == nil)
        .accessibilityHint("Opens the Pulse composer with this story attached.")
        .accessibilityIdentifier("storyRepostWithWords")
    }

    // MARK: - Reactions

    /// The palette's reactions with their counts; the person's own is drawn on.
    private func reactions(_ ink: ReaderInk) -> some View {
        let emoji = content?.reactions.emoji
        let palette = story.reactionPalette.filter { $0.reaction != nil }
        return MagazineFlow(spacing: Spacing.s2) {
            ForEach(palette) { reaction in
                let kind = reaction.reaction ?? .like
                let count = emoji?.counts.first { $0.emoji == kind }?.count ?? 0
                let mine = emoji?.mine == kind
                Button {
                    Task { await talk.pickReaction(kind) }
                } label: {
                    HStack(spacing: Spacing.s1 + 2) {
                        Text(reaction.emoji)
                        Text(reaction.label)
                            .scaledFont(12, weight: .semibold, relativeTo: .caption)
                        if count > 0 {
                            Text("\(count)")
                                .scaledFont(12, weight: .bold, relativeTo: .caption)
                        }
                    }
                    .foregroundStyle(mine ? ink.primary : ink.textStrong)
                    .padding(.horizontal, Spacing.s3)
                    .frame(minHeight: 36)
                    .background(mine ? ink.primaryTintStrong : ink.surfaceRaised, in: Capsule())
                    .overlay(Capsule().strokeBorder(mine ? ink.primary : ink.border, lineWidth: 1))
                    .contentShape(Capsule())
                    .pointerLift(cornerRadius: Radii.pill)
                }
                .buttonStyle(.plain)
                .disabled(content == nil)
                .accessibilityLabel("\(reaction.label), \(count)")
                .accessibilityAddTraits(mine ? [.isSelected] : [])
                .accessibilityHint(mine ? "Takes your reaction away." : "Reacts with \(reaction.label).")
                .accessibilityIdentifier("storyReaction_\(reaction.emoji)")
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("storyReactions")
    }

    // MARK: - Replies

    @ViewBuilder
    private func thread(_ ink: ReaderInk) -> some View {
        if let content {
            if !content.comments.isEmpty {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    ForEach(content.comments) { comment in
                        commentRow(comment)
                    }
                    if content.hiddenReplyCount > 0 {
                        Button {
                            talk.showMoreReplies()
                        } label: {
                            Text("View \(content.hiddenReplyCount) more \(content.hiddenReplyCount == 1 ? "reply" : "replies")")
                                .scaledFont(13, weight: .semibold, relativeTo: .footnote)
                                .foregroundStyle(ink.primary)
                                .frame(minHeight: 44)
                                .pointerHighlightsWords()
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("storyMoreReplies")
                    }
                }
                .padding(Spacing.s3)
                .background(ink.surfaceRaised, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).strokeBorder(ink.border, lineWidth: 1))
            }
            composer(ink)
        } else if case let .error(message, _) = talk.state {
            Text(message)
                .scaledFont(12, relativeTo: .caption)
                .foregroundStyle(ink.textSecondary)
        } else if case .conversation = talk.state {
            // The reinvented Pulse conversation keeps its own page: the replies open there.
            Button {
                DeepLinkRouter.shared.handle(path: "/posts/\(talk.postId)")
            } label: {
                Text("Open the conversation").pointerHighlightsWords()
            }
            .scaledFont(13, weight: .semibold, relativeTo: .footnote)
            .foregroundStyle(ink.primary)
        } else {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Shimmer(height: 12, cornerRadius: Radii.xs).padding(.trailing, Spacing.s16)
                Shimmer(height: 12, cornerRadius: Radii.xs).padding(.trailing, Spacing.s8)
            }
            .accessibilityLabel("Loading replies")
        }
    }

    /// A reply's Delete or Report asks at that button.
    private func questions(ofReply id: String) -> some View {
        let place = DialogPlace.button(id)
        return Color.clear
            .confirmationDialog(
                "Delete this reply?",
                isPresented: place.isPresented(commentPendingDelete) { commentPendingDelete = nil },
                titleVisibility: .visible
            ) {
                Button("Delete", role: .destructive) {
                    if let id = commentPendingDelete { Task { await talk.deleteComment(commentId: id) } }
                    commentPendingDelete = nil
                }
                Button("Cancel", role: .cancel) { commentPendingDelete = nil }
            }
            .confirmationDialog(
                "Why are you reporting this reply?",
                isPresented: place.isPresented(commentPendingReport) { commentPendingReport = nil },
                titleVisibility: .visible
            ) {
                ForEach(PulsePostDetailView.reportReasons, id: \.token) { reason in
                    Button(reason.label) {
                        if let id = commentPendingReport { Task { await talk.reportComment(commentId: id, reason: reason.token) } }
                        commentPendingReport = nil
                    }
                }
                Button("Cancel", role: .cancel) { commentPendingReport = nil }
            }
    }

    private func commentRow(_ comment: PostCommentRow) -> some View {
        let id = comment.id
        let ask: @MainActor () -> Void = { commentPendingDelete = id }
        let flag: @MainActor () -> Void = { commentPendingReport = id }
        let dialogs: @MainActor () -> AnyView = { AnyView(questions(ofReply: id)) }
        // Your own reply can be deleted; someone else's reported.
        var delete: (@MainActor () -> Void)?
        var report: (@MainActor () -> Void)?
        if comment.isOwn {
            delete = ask
        } else {
            report = flag
        }
        let avatar: @MainActor () -> Void = {
            if let userId = comment.authorUserId, comment.penNameId == nil { onOpenProfile(userId) }
        }
        let reply: @MainActor () -> Void = {
            talk.beginReply(to: comment)
            composerFocused = true
        }
        let like: @MainActor () -> Void = { Task { await talk.toggleCommentLike(commentId: comment.id) } }
        return CommentRow(
            comment: comment,
            onAvatarTap: avatar,
            onReply: reply,
            onToggleLike: like,
            onDelete: delete,
            onReport: report,
            askingDialogs: dialogs
        )
    }
}

private extension StoryTalkSection {
    func composer(_ ink: ReaderInk) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let target = talk.replyTarget {
                HStack(spacing: Spacing.s2) {
                    Text("Replying to \(target.authorName)")
                        .scaledFont(12, relativeTo: .caption)
                        .foregroundStyle(ink.textSecondary)
                    Spacer(minLength: Spacing.s2)
                    Button {
                        talk.cancelReply()
                    } label: {
                        Icon(.x, size: 12, color: ink.textSecondary)
                            .frame(width: 44, height: 32)
                            .contentShape(Rectangle())
                            .pointerHighlight()
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Cancel reply")
                    .accessibilityIdentifier("storyCancelReply")
                    .closesOnEscape("Cancel reply") { talk.cancelReply() }
                }
                .padding(.leading, Spacing.s3)
                .background(ink.surfaceSunken, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            }
            HStack(alignment: .bottom, spacing: Spacing.s2) {
                TextField(
                    talk.replyTarget.map { "Reply to \($0.authorName)…" } ?? "Add a helpful local note or reply…",
                    text: Binding(get: { talk.composerText }, set: { talk.composerText = $0 }),
                    axis: .vertical
                )
                .lineLimit(1...5)
                .scaledFont(14, relativeTo: .subheadline)
                .foregroundStyle(ink.text)
                .focused($composerFocused)
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, Spacing.s2 + 2)
                .typesInFieldOnTap($composerFocused)
                .background(ink.surfaceRaised, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .strokeBorder(composerFocused ? ink.primary : ink.border, lineWidth: 1)
                )
                .accessibilityIdentifier("storyReplyField")
                Button {
                    Task { await talk.sendComment() }
                } label: {
                    Group {
                        if talk.isSendingComment {
                            ProgressView().tint(ReaderMasthead.callout)
                        } else {
                            Text("Reply")
                                .scaledFont(12, weight: .bold, relativeTo: .caption)
                                .foregroundStyle(ReaderMasthead.callout)
                        }
                    }
                    .padding(.horizontal, Spacing.s4)
                    .frame(minHeight: 44)
                    .background(
                        canSend ? ink.primaryFill : ink.primaryFill.opacity(0.45),
                        in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    )
                    .pointerLift(cornerRadius: Radii.lg)
                }
                .buttonStyle(.plain)
                .disabled(!canSend)
                .keepsKeyboardOnTap()
                .accessibilityLabel("Send reply")
                .accessibilityIdentifier("storySendReply")
                .sendsOnCommandReturn("Reply", enabled: canSend, isSending: talk.isSendingComment) { Task { await talk.sendComment() } }
            }
        }
    }

    var canSend: Bool {
        !talk.isSendingComment && !talk.composerText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
}

private extension StoryTalkSection {
    /// A screen made anew by a fold or a turn while the reply box had the keyboard gives it back, once the box is in
    /// the window (the post page's own way, `PulsePostDetailLoadedContent.returnToComposer`).
    func giveKeyboardBack() async {
        guard talk.returnsToComposer else { return }
        var landed = false
        for (delayMs, settling): (UInt64, Bool) in [(80, true), (170, true), (250, true), (500, false)] {
            if !composerFocused { talk.composerReturnPending() }
            try? await Task.sleep(nanoseconds: delayMs * 1_000_000)
            guard !Task.isCancelled else { return }
            landed = landed || composerFocused
            if !composerFocused, settling || !landed { composerFocused = true }
        }
    }
}
