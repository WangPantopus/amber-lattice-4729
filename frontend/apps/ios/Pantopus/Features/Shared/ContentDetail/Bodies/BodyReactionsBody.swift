//
//  BodyReactionsBody.swift
//  Pantopus
//
//  `body_reactions` slot for the Pulse post detail. Body copy → media
//  grid → reactions bar → inline composer → flattened comment thread.
//
// swiftlint:disable file_length multiple_closures_with_trailing_closure

import SwiftUI

/// View-model surface for a single comment row.
public struct PostCommentRow: Sendable, Identifiable, Hashable {
    public let id: String
    public let authorName: String
    public let authorAvatarURL: URL?
    public let authorIdentity: IdentityPillar
    public let body: String
    public let timestamp: String
    public let reactionCount: Int
    public let userReacted: Bool
    /// 0 for top-level, 1 for nested. We collapse deeper threads to 1.
    public let indentLevel: Int
    public let authorUserId: String?
    /// Image attachments uploaded with the comment.
    public let attachmentURLs: [URL]
    /// True when the signed-in user authored this comment — gates the
    /// delete affordance.
    public let isOwn: Bool
    /// The made-up name's id, on a reply written under one: the row shows the "Made-up name" mark and a tap on the
    /// name opens its small card, never a profile.
    public let penNameId: String?
    /// Wave B: true when written by a verified business.
    public let isVerifiedBusiness: Bool
    /// Wave B: business id when authored as a business (opens the business page on tap).
    public let businessAuthorId: String?
    /// Wave B: single server-hydrated action chip on a verified business reply.
    public let businessAttachment: PostCommentBusinessAttachmentDTO?

    public init(
        id: String,
        authorName: String,
        authorAvatarURL: URL?,
        authorIdentity: IdentityPillar,
        body: String,
        timestamp: String,
        reactionCount: Int = 0,
        userReacted: Bool = false,
        indentLevel: Int,
        authorUserId: String?,
        attachmentURLs: [URL] = [],
        isOwn: Bool = false,
        penNameId: String? = nil,
        isVerifiedBusiness: Bool = false,
        businessAuthorId: String? = nil,
        businessAttachment: PostCommentBusinessAttachmentDTO? = nil
    ) {
        self.id = id
        self.authorName = authorName
        self.authorAvatarURL = authorAvatarURL
        self.authorIdentity = authorIdentity
        self.body = body
        self.timestamp = timestamp
        self.reactionCount = reactionCount
        self.userReacted = userReacted
        self.indentLevel = indentLevel
        self.authorUserId = authorUserId
        self.attachmentURLs = attachmentURLs
        self.isOwn = isOwn
        self.penNameId = penNameId
        self.isVerifiedBusiness = isVerifiedBusiness
        self.businessAuthorId = businessAuthorId
        self.businessAttachment = businessAttachment
    }

    /// Copy with updated heart state — used for optimistic toggles.
    public func withReaction(count: Int, userReacted: Bool) -> PostCommentRow {
        PostCommentRow(
            id: id,
            authorName: authorName,
            authorAvatarURL: authorAvatarURL,
            authorIdentity: authorIdentity,
            body: body,
            timestamp: timestamp,
            reactionCount: count,
            userReacted: userReacted,
            indentLevel: indentLevel,
            authorUserId: authorUserId,
            attachmentURLs: attachmentURLs,
            isOwn: isOwn,
            penNameId: penNameId,
            isVerifiedBusiness: isVerifiedBusiness,
            businessAuthorId: businessAuthorId,
            businessAttachment: businessAttachment
        )
    }
}

/// Quick-reply prompt rendered in the empty thread state.
public struct PostQuickReplyPrompt: Sendable, Identifiable, Hashable {
    public let id: String
    public let label: String
    public let icon: PantopusIcon

    public init(label: String, icon: PantopusIcon) {
        id = label
        self.label = label
        self.icon = icon
    }
}

/// The post's reactions under it: an Event's Going (how many are going and
/// whether the signed-in person is), or every other post's emoji reactions.
public struct PostReactionCounts: Sendable, Hashable {
    public var kind: PostReactionKind
    /// How many are going, or how many reacted.
    public var likeCount: Int
    /// The signed-in person is going, or reacted.
    public var isOn: Bool
    /// Every post but an Event: each emoji's count and the person's own.
    public private(set) var emoji: PostReactions
    /// Pulse, reinvented: the five signals in the emoji's place, on a post that carries them; nil otherwise (today's bar).
    var signals: PostSignals?

    /// An Event's Going.
    public init(goingCount: Int, isGoing: Bool) {
        kind = .going
        likeCount = goingCount
        isOn = isGoing
        emoji = PostReactions()
    }

    /// Every other post's emoji reactions.
    public init(emoji: PostReactions = PostReactions()) {
        kind = .emoji
        likeCount = emoji.total
        isOn = emoji.mine != nil
        self.emoji = emoji
    }
}

/// The thread under a post opened from a list's copy (Instant Screens): the
/// card shows at once while the post's comments are read.
public enum CommentsLoadState: Equatable, Sendable {
    case loaded
    /// The comments are being read; `count` is the card's comment count.
    case loading(count: Int)
    /// That read failed; the post stays on screen.
    case failed(count: Int)

    /// The card's count while the comments themselves aren't on screen.
    var pendingCount: Int? {
        switch self {
        case .loaded: nil
        case let .loading(count), let .failed(count): count
        }
    }
}

/// Which parts of a post page a `BodyReactionsBody` draws: both (one page), or the post in a detail page's side panel
/// and its conversation in the body beside it (`\.contentDetailIsBeside`).
public enum BodyReactionsParts: Sendable {
    case all
    /// The words, source, event rows, detail line, media, the cards above and below the reactions, and the reactions.
    case post
    /// The reply banner or closed note, the reply box and the replies.
    case conversation
}

/// Pulse post body — text + media + reactions + comments. Pure render
/// surface; all state lives in the host view-model.
@MainActor
public struct BodyReactionsBody: View {
    private let bodyText: String
    private let media: [PostMediaItem]
    private let intent: PostIntent
    private let reactions: PostReactionCounts
    /// An Event's Going.
    private let onReactionTap: @MainActor () -> Void
    /// An emoji picked or tapped under any other post (the viewer's own takes it away).
    private let onReactionPick: @MainActor (PostReactionEmoji) -> Void
    private let composerAvatarURL: URL?
    private let composerAvatarName: String
    @Binding private var composerText: String
    private let isSending: Bool
    private let onSendTap: @MainActor () -> Void
    private let comments: [PostCommentRow]
    private let commentsState: CommentsLoadState
    /// The post is under an hour old, so an empty thread reads "just posted".
    private let postedRecently: Bool
    private let hiddenReplyCount: Int
    private let onShowMoreReplies: (@MainActor () -> Void)?
    /// Asks for the comments again when they failed to load. A post that zooms
    /// open has no pull to refresh, so the failure line carries the button.
    private let onRetryComments: (@MainActor () -> Void)?
    private let onCommentAvatarTap: @MainActor (String) -> Void
    /// Author name the composer is replying to (nil = top-level).
    private let replyingToName: String?
    private let onCancelReply: (@MainActor () -> Void)?
    private let onCommentReply: (@MainActor (PostCommentRow) -> Void)?
    private let onCommentLike: (@MainActor (String) -> Void)?
    private let onCommentDelete: (@MainActor (String) -> Void)?
    private let onCommentReport: (@MainActor (String) -> Void)?
    /// The dialogs a reply's Report opens (by its id), on a clear view drawn behind that button for a big screen's bubble to
    /// point at. Nil draws nothing.
    private let reportDialogs: (@MainActor (String) -> AnyView)?
    /// Place label for the media grid's map-pin badge (A10.4).
    private let mediaLocationBadge: String?
    /// One line of details under the text, such as a Lost & Found post's
    /// contact; nil for none.
    private let detailLine: String?
    /// An Event's when and where, under the text; nil on other posts.
    private let eventDetails: PulseEventDetails?
    /// Where the post's story was published ("Read at The Columbian"), under the text; nil on most posts.
    private let source: PostSource?
    /// The story behind "Read at …", open in the browser sheet.
    @State private var openedSource: PostSource?
    /// Optional card rendered between the reaction bar and the comment
    /// composer. Pulse post detail passes the "Nearby Providers" card here;
    /// every other caller leaves it nil. Type-erased so adding the slot
    /// doesn't make this shared body generic.
    private let belowReactions: AnyView?
    /// Between the post's words and media and its reactions (a quote post's
    /// quoted card); type-erased like `belowReactions`.
    private let aboveReactions: AnyView?
    /// Shown in place of the composer when nobody can reply (a post a
    /// moderator removed); nil keeps the composer and the empty-thread prompts.
    private let repliesClosedNote: String?
    @Environment(\.isOwnPost) private var isOwnPost
    /// What the reply box says while it is empty and no reply is being answered (an Around you story asks what
    /// the reader thinks); nil keeps the usual words.
    private let composerPrompt: String?
    /// Over the reply box: "Post as", or "Posting as …" once the conversation fixed the made-up name; nil for none.
    private let aboveComposer: AnyView?
    /// A tap on a made-up name on a reply: its small card.
    private let onCommentPenNameTap: @MainActor (String) -> Void
    /// Wave B: opens a business comment author's page.
    private let onCommentBusinessTap: (@MainActor (String) -> Void)?
    /// Wave B: handles tapping a hydrated action chip on a verified business comment.
    private let onCommentActionTap: (@MainActor (PostCommentRow, PostCommentBusinessAttachmentDTO) -> Void)?
    /// Which parts this copy draws (the post, its conversation, or both).
    private let parts: BodyReactionsParts

    public init(
        body: String,
        media: [PostMediaItem],
        intent: PostIntent = .share,
        reactions: PostReactionCounts,
        onReactionTap: @escaping @MainActor () -> Void,
        onReactionPick: @escaping @MainActor (PostReactionEmoji) -> Void = { _ in },
        mediaLocationBadge: String? = nil,
        detailLine: String? = nil,
        eventDetails: PulseEventDetails? = nil,
        source: PostSource? = nil,
        composerAvatarURL: URL?,
        composerAvatarName: String,
        composerText: Binding<String>,
        isSending: Bool,
        onSendTap: @escaping @MainActor () -> Void,
        comments: [PostCommentRow],
        commentsState: CommentsLoadState = .loaded,
        postedRecently: Bool = false,
        hiddenReplyCount: Int = 0,
        onShowMoreReplies: (@MainActor () -> Void)? = nil,
        onRetryComments: (@MainActor () -> Void)? = nil,
        replyingToName: String? = nil,
        onCancelReply: (@MainActor () -> Void)? = nil,
        onCommentReply: (@MainActor (PostCommentRow) -> Void)? = nil,
        onCommentLike: (@MainActor (String) -> Void)? = nil,
        onCommentDelete: (@MainActor (String) -> Void)? = nil,
        onCommentReport: (@MainActor (String) -> Void)? = nil,
        reportDialogs: (@MainActor (String) -> AnyView)? = nil,
        aboveReactions: AnyView? = nil,
        belowReactions: AnyView? = nil,
        repliesClosedNote: String? = nil,
        composerPrompt: String? = nil,
        aboveComposer: AnyView? = nil,
        onCommentPenNameTap: @escaping @MainActor (String) -> Void = { _ in },
        onCommentBusinessTap: (@MainActor (String) -> Void)? = nil,
        onCommentActionTap: (@MainActor (PostCommentRow, PostCommentBusinessAttachmentDTO) -> Void)? = nil,
        onCommentAvatarTap: @escaping @MainActor (String) -> Void = { _ in },
        parts: BodyReactionsParts = .all
    ) {
        self.parts = parts
        self.composerPrompt = composerPrompt
        self.aboveComposer = aboveComposer
        self.onCommentPenNameTap = onCommentPenNameTap
        self.onCommentBusinessTap = onCommentBusinessTap
        self.onCommentActionTap = onCommentActionTap
        self.aboveReactions = aboveReactions
        self.belowReactions = belowReactions
        self.repliesClosedNote = repliesClosedNote
        self.source = source
        bodyText = body
        self.media = media
        self.intent = intent
        self.reactions = reactions
        self.onReactionTap = onReactionTap
        self.onReactionPick = onReactionPick
        self.mediaLocationBadge = mediaLocationBadge
        self.detailLine = detailLine
        self.eventDetails = eventDetails
        self.composerAvatarURL = composerAvatarURL
        self.composerAvatarName = composerAvatarName
        _composerText = composerText
        self.isSending = isSending
        self.onSendTap = onSendTap
        self.comments = comments
        self.commentsState = commentsState
        self.postedRecently = postedRecently
        self.hiddenReplyCount = hiddenReplyCount
        self.onShowMoreReplies = onShowMoreReplies
        self.onRetryComments = onRetryComments
        self.replyingToName = replyingToName
        self.onCancelReply = onCancelReply
        self.onCommentReply = onCommentReply
        self.onCommentLike = onCommentLike
        self.onCommentDelete = onCommentDelete
        self.onCommentReport = onCommentReport
        self.reportDialogs = reportDialogs
        self.onCommentAvatarTap = onCommentAvatarTap
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            // While the reply is typed, a tap on the post only closes the
            // keyboard (founder request 2026-10-29); the reply box is below.
            if parts != .conversation {
                postParts
            }
            if parts != .post {
                conversationParts
            }
        }
    }

    /// The post: its words, source, event rows, detail line, media and reactions.
    private var postParts: some View {
        Group {
            if !bodyText.isEmpty {
                PostLinkText(bodyText)
                    .font(.system(size: 15, weight: .regular))
                    .foregroundStyle(Theme.Color.appText)
                    .lineSpacing(7) // 15 + 7 ≈ 22pt line height
                    .padding(.horizontal, Spacing.s4)
                    .accessibilityLabel(bodyText)
            }

            if let source {
                PostSourceLink(source: source, accessibilityID: "pulsePostDetail-source") {
                    openedSource = source
                }
                .padding(.horizontal, Spacing.s4)
                .postSourceBrowser($openedSource)
            }

            if let eventDetails {
                PulseEventDetailRows(
                    details: eventDetails,
                    style: .page,
                    whenIdentifier: "pulsePostDetail-eventWhen",
                    placeIdentifier: "pulsePostDetail-eventPlace"
                )
                .padding(.horizontal, Spacing.s4)
            }

            if let detailLine {
                // Selectable, so a phone number can be copied.
                Text(detailLine)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .textSelection(.enabled)
                    .padding(.horizontal, Spacing.s4)
                    .accessibilityIdentifier("pulsePostDetail-detailLine")
            }

            if !media.isEmpty {
                PostMediaGridView(
                    items: media,
                    style: .regular,
                    accessibilityID: "pulsePostDetail-media",
                    locationBadge: mediaLocationBadge,
                    usesSharpPreviews: true,
                    edgeToEdge: true,
                    // An outlet's own pictures: one that can't load is left out.
                    dropsFailed: source != nil
                )
            }

            if let aboveReactions {
                aboveReactions
                    .padding(.horizontal, Spacing.s4)
            }

            ReactionsBar(
                counts: reactions,
                commentCount: visibleCommentCount,
                commentsAreFresh: threadIsEmpty,
                postedRecently: postedRecently,
                onTap: onReactionTap,
                onPick: onReactionPick
            )
            .padding(.horizontal, Spacing.s4)

            Rectangle()
                .fill(Theme.Color.appBorder)
                .frame(height: 1)
                .padding(.horizontal, Spacing.s4)

            if let belowReactions {
                belowReactions
                    .padding(.horizontal, Spacing.s4)
            }
        }
        .closesKeyboardFirst()
    }

    /// The conversation: the reply banner or closed note, the reply box and the replies.
    @ViewBuilder private var conversationParts: some View {
        if repliesClosedNote == nil, let replyingToName {
            HStack(spacing: Spacing.s2) {
                Icon(.reply, size: 12, color: Theme.Color.appTextSecondary)
                Text("Replying to ")
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    + Text(replyingToName)
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextStrong)
                Spacer()
                if let onCancelReply {
                    Button(action: { onCancelReply() }) {
                        Icon(.x, size: 12, color: Theme.Color.appTextSecondary)
                            .frame(width: 28, height: 28)
                            .pointerHighlight(cornerRadius: Radii.pill)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Cancel reply")
                    .accessibilityIdentifier("pulsePostDetail-cancelReply")
                }
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s1)
            .background(Theme.Color.appSurfaceSunken)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .padding(.horizontal, Spacing.s4)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("pulsePostDetail-replyBanner")
        }

        if let repliesClosedNote {
            Text(repliesClosedNote)
                .font(.system(size: PantopusTextStyle.small.size))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .padding(.horizontal, Spacing.s4)
                .accessibilityIdentifier("pulsePostDetail-repliesClosed")
        } else {
            if let aboveComposer {
                aboveComposer
                    .padding(.horizontal, Spacing.s4)
            }
            CommentComposer(
                avatarName: composerAvatarName,
                avatarURL: composerAvatarURL,
                text: $composerText,
                placeholder: composerPlaceholder,
                isFocusedPresentation: threadIsEmpty,
                isSending: isSending,
                onSend: onSendTap
            )
            .padding(.horizontal, Spacing.s4)
        }

        if !comments.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                ForEach(comments) { comment in
                    commentRow(comment)
                }
                if hiddenReplyCount > 0, let onShowMoreReplies {
                    Button {
                        onShowMoreReplies()
                    } label: {
                        Text("View \(hiddenReplyCount) more \(hiddenReplyCount == 1 ? "reply" : "replies")")
                            .font(.system(size: PantopusTextStyle.small.size, weight: .semibold))
                            .foregroundStyle(Theme.Color.primaryInk)
                            .frame(minHeight: 44)
                            .pointerHighlightsWords()
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("View \(hiddenReplyCount) more replies")
                    .padding(.leading, 28 + Spacing.s3) // align with comment body
                }
            }
            .padding(.horizontal, Spacing.s4)
            .closesKeyboardFirst()
        } else if !threadIsEmpty {
            pendingThread
        } else if repliesClosedNote == nil {
            EmptyThreadState(
                intent: intent,
                prompts: intent.quickReplyPrompts
            ) { prompt in
                composerText = prompt.label
            }
            .padding(.horizontal, Spacing.s4)
        }
    }
}

/// Comment counts and the composer's words, kept outside the struct's body for its length limit.
private extension BodyReactionsBody {
    var visibleCommentCount: Int {
        commentsState.pendingCount ?? (comments.count + hiddenReplyCount)
    }

    /// No comments, as far as anyone on screen knows.
    var threadIsEmpty: Bool {
        comments.isEmpty && (commentsState.pendingCount ?? 0) == 0
    }

    /// Opened from a list's copy: placeholders while the comments load, a
    /// short line if that failed.
    @ViewBuilder var pendingThread: some View {
        switch commentsState {
        case let .loading(count) where count > 0:
            VStack(alignment: .leading, spacing: Spacing.s3) {
                ForEach(0..<min(count, 3), id: \.self) { _ in
                    HStack(alignment: .top, spacing: Spacing.s3) {
                        Shimmer(width: 32, height: 32, cornerRadius: Radii.xl)
                        VStack(alignment: .leading, spacing: 7) {
                            Shimmer(width: 120, height: 11, cornerRadius: Radii.xs)
                            Shimmer(height: 11, cornerRadius: Radii.xs)
                        }
                    }
                }
            }
            .padding(.horizontal, Spacing.s4)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading comments")
            .accessibilityIdentifier("pulsePostDetail-commentsLoading")
        case let .failed(count) where count > 0:
            if let onRetryComments {
                HStack(spacing: Spacing.s2) {
                    Text("Couldn't load the comments.")
                        .font(.system(size: PantopusTextStyle.small.size))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Button("Try again", action: onRetryComments)
                        .font(.system(size: PantopusTextStyle.small.size, weight: .semibold))
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(minHeight: 44)
                        .pointerHighlightsWords()
                        .accessibilityIdentifier("pulsePostDetail-commentsRetry")
                }
                .padding(.horizontal, Spacing.s4)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("pulsePostDetail-commentsFailed")
            } else {
                Text("Couldn't load the comments. Pull down to try again.")
                    .font(.system(size: PantopusTextStyle.small.size))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.horizontal, Spacing.s4)
                    .accessibilityIdentifier("pulsePostDetail-commentsFailed")
            }
        default:
            EmptyView()
        }
    }

    var composerPlaceholder: String {
        if let replyingToName { return "Reply to \(replyingToName)..." }
        if let composerPrompt { return composerPrompt }
        return threadIsEmpty && !isOwnPost ? "Be the first to reply..." : "Add a comment"
    }

    /// One reply with its row of Reply, heart, and Delete (your own) or Report (someone else's).
    func commentRow(_ comment: PostCommentRow) -> some View {
        CommentRow(
            comment: comment,
            onAvatarTap: {
                // A made-up name opens its small card; a business reply opens its business page.
                if let penNameId = comment.penNameId {
                    onCommentPenNameTap(penNameId)
                } else if let bizId = comment.businessAuthorId, let onCommentBusinessTap {
                    onCommentBusinessTap(bizId)
                } else if let uid = comment.authorUserId {
                    onCommentAvatarTap(uid)
                }
            },
            onReply: onCommentReply.map { handler in { handler(comment) } },
            onToggleLike: onCommentLike.map { handler in { handler(comment.id) } },
            onDelete: onCommentDelete.map { handler in { handler(comment.id) } },
            onReport: onCommentReport.map { handler in { handler(comment.id) } },
            askingDialogs: reportDialogs.map { dialogs in { dialogs(comment.id) } },
            onBusinessAction: onCommentActionTap.map { handler in
                { attachment in handler(comment, attachment) }
            }
        )
    }
}

// MARK: - Sub-views

private struct ReactionsBar: View {
    let counts: PostReactionCounts
    let commentCount: Int
    let commentsAreFresh: Bool
    /// "just posted" follows "0 comments" only while the post is under an hour old.
    let postedRecently: Bool
    /// An Event's Going.
    let onTap: @MainActor () -> Void
    /// An emoji tapped or picked under any other post.
    let onPick: @MainActor (PostReactionEmoji) -> Void
    /// The emoji picker is open from the add-reaction button.
    @State private var showsPicker = false

    var body: some View {
        if let signals = counts.signals {
            // Pulse, reinvented: the five signals, with the comment count at the first line's right end.
            HStack(alignment: .top, spacing: Spacing.s2) {
                PostSignalChips(base: signals)
                commentSummaryLabel
                    .frame(minHeight: 44)
            }
        } else if counts.kind == .going {
            HStack(spacing: Spacing.s2) {
                // An Event's Going, as on its card ("Going 3").
                ReactionPill(
                    identifier: "pulsePostDetail-reaction-going",
                    leading: .icon(counts.kind.icon),
                    label: counts.kind.label,
                    number: counts.likeCount,
                    accessibilityLabel: counts.likeCount == 0 ? counts.kind.label : "\(counts.kind.label), \(counts.likeCount)",
                    isSelected: counts.isOn
                ) { onTap() }
                Spacer()
                commentSummaryLabel
            }
        } else {
            // One chip per emoji ("👍 3"), most used first, then the add-reaction button; they wrap onto more lines
            // while the comment count keeps the first line's right end.
            HStack(alignment: .top, spacing: Spacing.s2) {
                ContentDetailFlowLayout(spacing: Spacing.s2, lineSpacing: Spacing.s0) {
                    ForEach(counts.emoji.counts) { entry in
                        emojiChip(entry)
                    }
                    addReactionButton
                }
                commentSummaryLabel
                    .frame(minHeight: 44)
            }
        }
    }

    /// One emoji and its count; the viewer's own is selected, and tapping it
    /// takes it away (any other sets it).
    private func emojiChip(_ entry: PostReactionCount) -> some View {
        ReactionPill(
            identifier: "pulsePostDetail-reaction-\(entry.emoji.id)",
            leading: .emoji(entry.emoji.rawValue),
            label: nil,
            number: entry.count,
            accessibilityLabel: "\(entry.emoji.name), \(entry.count)",
            isSelected: counts.emoji.mine == entry.emoji
        ) { onPick(entry.emoji) }
    }

    /// The smile in the same pill, with "React" while nobody has reacted:
    /// opens the emoji picker.
    private var addReactionButton: some View {
        let first = counts.emoji.isEmpty
        return ReactionPill(
            identifier: "pulsePostDetail-reactionAdd",
            leading: .icon(PostReactionKind.emoji.icon),
            label: first ? PostReactionKind.emoji.label : nil,
            number: 0,
            accessibilityLabel: first ? PostReactionKind.emoji.label : "Add a reaction",
            isSelected: false
        ) { showsPicker = true }
            .pulseReactionPicker(isPresented: $showsPicker, selected: counts.emoji.mine, onPick: onPick)
    }

    private var commentSummaryLabel: some View {
        HStack(spacing: Spacing.s1) {
            Icon(.messageCircle, size: 13, color: commentsAreFresh ? Theme.Color.appTextMuted : Theme.Color.appTextSecondary)
            Text(commentSummary)
                .font(.system(size: 11, weight: .regular))
                .foregroundStyle(commentsAreFresh ? Theme.Color.appTextMuted : Theme.Color.appTextSecondary)
        }
        .accessibilityLabel(commentSummary)
    }

    private var commentSummary: String {
        if commentsAreFresh {
            return postedRecently ? "0 comments · just posted" : "0 comments"
        }
        return "\(commentCount) \(commentCount == 1 ? "comment" : "comments")"
    }
}

private struct ReactionPill: View {
    /// What comes first: an icon (Going, the add-reaction smile) or an emoji.
    enum Leading {
        case icon(PantopusIcon)
        case emoji(String)
    }

    let identifier: String
    let leading: Leading
    /// The reaction's word ("Going", "React"); nil on an emoji's chip.
    let label: String?
    /// The count after the word or emoji; none while it's 0.
    let number: Int
    let accessibilityLabel: String
    let isSelected: Bool
    var selectedForeground: Color = Theme.Color.primary700
    var selectedBackground: Color = Theme.Color.primary50
    let onTap: @MainActor () -> Void

    var body: some View {
        Button(action: { onTap() }) { pillBody }
            .buttonStyle(.plain)
            .frame(minHeight: 44, alignment: .center)
            .accessibilityIdentifier(identifier)
            .accessibilityLabel(accessibilityLabel)
            .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
    }

    private var pillBody: some View {
        HStack(spacing: Spacing.s1) {
            switch leading {
            case let .icon(icon):
                Icon(icon, size: 14, color: foreground)
            case let .emoji(emoji):
                Text(emoji)
                    .font(.system(size: 15))
            }
            if let label {
                Text(label)
                    .font(.system(size: PantopusTextStyle.caption.size, weight: .medium))
                    .foregroundStyle(foreground)
            }
            if number != 0 {
                Text("\(number)")
                    .font(.system(size: PantopusTextStyle.caption.size, weight: .regular))
                    .foregroundStyle(foreground)
            }
        }
        .padding(.horizontal, Spacing.s3)
        .frame(height: 32)
        .background(background)
        .overlay {
            RoundedRectangle(cornerRadius: Radii.pill, style: .continuous)
                .stroke(border, lineWidth: 1)
        }
        .clipShape(RoundedRectangle(cornerRadius: Radii.pill))
        .pointerLift(cornerRadius: Radii.pill)
    }

    private var foreground: Color {
        isSelected ? selectedForeground : Theme.Color.appTextSecondary
    }

    private var background: Color {
        isSelected ? selectedBackground : Theme.Color.appSurface
    }

    private var border: Color {
        isSelected ? selectedForeground.opacity(0.25) : Theme.Color.appBorder
    }
}

// MARK: - Preview

#Preview("Populated") {
    @Previewable @State var text = ""
    BodyReactionsBody(
        body: "Anyone know a reliable handyman for fixing a leaky faucet in Cambridge? Tried two on Angi already.",
        media: [],
        reactions: PostReactionCounts(
            emoji: PostReactions(
                counts: [PostReactionCount(emoji: .like, count: 4), PostReactionCount(emoji: .love, count: 3)],
                mine: .love
            )
        ),
        onReactionTap: {},
        composerAvatarURL: nil,
        composerAvatarName: "You",
        composerText: $text,
        isSending: false,
        onSendTap: {},
        comments: [
            PostCommentRow(
                id: "1",
                authorName: "Maria Chen",
                authorAvatarURL: nil,
                authorIdentity: .personal,
                body: "I used Mike at Westside Plumbing last month. Solid.",
                timestamp: "3m ago",
                indentLevel: 0,
                authorUserId: "u1"
            ),
            PostCommentRow(
                id: "2",
                authorName: "Sam Lee",
                authorAvatarURL: nil,
                authorIdentity: .personal,
                body: "+1 to Mike. Fair pricing too.",
                timestamp: "2m ago",
                indentLevel: 1,
                authorUserId: "u2"
            )
        ],
        hiddenReplyCount: 4
    ) {}
        .background(Theme.Color.appBg)
}
