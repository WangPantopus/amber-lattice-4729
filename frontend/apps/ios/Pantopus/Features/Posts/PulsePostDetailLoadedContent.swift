// Existing legacy post presentation, retained for previews and older callers.

import SwiftUI

@MainActor
public struct PulsePostDetailLoadedContent: View {
    private let detail: PulsePostDetailContent
    /// Opened from the feed's copy: the thread is still loading (or failed).
    private let commentsState: CommentsLoadState
    @Binding private var composerText: String
    private let isSendingComment: Bool
    private let replyingToName: String?
    private let topBarAction: ContentDetailTopBarAction?
    private let topBarSecondaryAction: ContentDetailTopBarAction?
    /// Where the reader was down the post, kept by its model through a fold.
    private let scrollPlace: ScrollPlace?
    /// The comment box had the keyboard as the last screen for this post left (a fold or a turn), so this one gives
    /// it back. Read once, as the screen is made.
    @State private var returnsToComposer: Bool
    /// The comment box, the one text field under the post, has the keyboard.
    @FocusState private var composerFocused: Bool
    private let onComposerFocusChange: (@MainActor (Bool) -> Void)?
    /// Giving the comment box the keyboard back is still under way (`returnToComposer`).
    private let onComposerReturnPending: (@MainActor () -> Void)?
    /// Organically matched local businesses — empty hides the card.
    private let nearbyProviders: [NearbyProviderRow]
    private let onOpenBusiness: @MainActor (String) -> Void
    private let onBack: @MainActor () -> Void
    /// Beside the feed on a wide screen, the feed is the way back.
    @Environment(\.pulsePostShowsBack) private var showsBack
    /// In the new Pulse's window over the map the media shows beside the post, so the post leaves it out.
    @Environment(\.pulsePostShowsMedia) private var showsMedia
    private let onOpenProfile: @MainActor (String) -> Void
    /// An Event's Going.
    private let onReactionTap: @MainActor () -> Void
    /// An emoji picked or tapped under any other post.
    private let onReactionPick: @MainActor (PostReactionEmoji) -> Void
    private let onSendTap: @MainActor () -> Void
    private let onShowMoreReplies: @MainActor () -> Void
    private let onCancelReply: (@MainActor () -> Void)?
    private let onCommentReply: (@MainActor (PostCommentRow) -> Void)?
    private let onCommentLike: (@MainActor (String) -> Void)?
    private let onCommentDelete: (@MainActor (String) -> Void)?
    private let onCommentReport: (@MainActor (String) -> Void)?
    /// What a reply's Report opens on a big screen, drawn behind it (`BodyReactionsBody`).
    private let reportDialogs: (@MainActor (String) -> AnyView)?
    private let onRefresh: (@Sendable () async -> Void)?
    /// "Ask Pantopus" about this post, under its reactions; nil hides it.
    private let onAsk: (@MainActor () -> Void)?
    /// Opens a quote's original from its card (PULSEREPOST contract §8.3).
    private let onOpenQuotedPost: (@MainActor (String) -> Void)?
    /// Over the reply box: "Post as", or "Posting as …" (made-up names); nil for none.
    private let aboveComposer: AnyView?
    /// A made-up name tapped: its id, and whether it was the post's (true) or a reply's.
    private let onOpenPenName: @MainActor (String, Bool) -> Void
    /// The action chip on a business's reply.
    private let onBusinessAction: (@MainActor (PostCommentRow, PostCommentBusinessAttachmentDTO) -> Void)?

    public init(
        detail: PulsePostDetailContent,
        commentsState: CommentsLoadState = .loaded,
        composerText: Binding<String>,
        isSendingComment: Bool,
        replyingToName: String? = nil,
        topBarAction: ContentDetailTopBarAction? = nil,
        topBarSecondaryAction: ContentDetailTopBarAction? = nil,
        scrollPlace: ScrollPlace? = nil,
        returnsToComposer: Bool = false,
        onComposerFocusChange: (@MainActor (Bool) -> Void)? = nil,
        onComposerReturnPending: (@MainActor () -> Void)? = nil,
        nearbyProviders: [NearbyProviderRow] = [],
        onOpenBusiness: @escaping @MainActor (String) -> Void = { _ in },
        onBack: @escaping @MainActor () -> Void = {},
        onOpenProfile: @escaping @MainActor (String) -> Void = { _ in },
        onReactionTap: @escaping @MainActor () -> Void = {},
        onReactionPick: @escaping @MainActor (PostReactionEmoji) -> Void = { _ in },
        onSendTap: @escaping @MainActor () -> Void = {},
        onShowMoreReplies: @escaping @MainActor () -> Void = {},
        onCancelReply: (@MainActor () -> Void)? = nil,
        onCommentReply: (@MainActor (PostCommentRow) -> Void)? = nil,
        onCommentLike: (@MainActor (String) -> Void)? = nil,
        onCommentDelete: (@MainActor (String) -> Void)? = nil,
        onCommentReport: (@MainActor (String) -> Void)? = nil,
        reportDialogs: (@MainActor (String) -> AnyView)? = nil,
        onRefresh: (@Sendable () async -> Void)? = nil,
        onAsk: (@MainActor () -> Void)? = nil,
        onOpenQuotedPost: (@MainActor (String) -> Void)? = nil,
        onOpenPenName: @escaping @MainActor (String, Bool) -> Void = { _, _ in },
        onBusinessAction: (@MainActor (PostCommentRow, PostCommentBusinessAttachmentDTO) -> Void)? = nil,
        aboveComposer: AnyView? = nil
    ) {
        self.aboveComposer = aboveComposer
        self.onBusinessAction = onBusinessAction
        self.onOpenPenName = onOpenPenName
        self.detail = detail
        self.commentsState = commentsState
        _composerText = composerText
        self.isSendingComment = isSendingComment
        self.replyingToName = replyingToName
        self.topBarAction = topBarAction
        self.topBarSecondaryAction = topBarSecondaryAction
        self.scrollPlace = scrollPlace
        _returnsToComposer = State(initialValue: returnsToComposer)
        self.onComposerFocusChange = onComposerFocusChange
        self.onComposerReturnPending = onComposerReturnPending
        self.nearbyProviders = nearbyProviders
        self.onOpenBusiness = onOpenBusiness
        self.onBack = onBack
        self.onOpenProfile = onOpenProfile
        self.onReactionTap = onReactionTap
        self.onReactionPick = onReactionPick
        self.onSendTap = onSendTap
        self.onShowMoreReplies = onShowMoreReplies
        self.onCancelReply = onCancelReply
        self.onCommentReply = onCommentReply
        self.onCommentLike = onCommentLike
        self.onCommentDelete = onCommentDelete
        self.onCommentReport = onCommentReport
        self.reportDialogs = reportDialogs
        self.onRefresh = onRefresh
        self.onAsk = onAsk
        self.onOpenQuotedPost = onOpenQuotedPost
    }

    /// Under the reactions: Ask, then the matched local businesses.
    private var belowReactions: AnyView? {
        guard onAsk != nil || !nearbyProviders.isEmpty else { return nil }
        return AnyView(
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if let onAsk {
                    AskPantopusRow(action: onAsk)
                }
                if !nearbyProviders.isEmpty {
                    NearbyProvidersCard(rows: nearbyProviders, onOpenBusiness: onOpenBusiness)
                }
            }
        )
    }

    /// "Repost with your words": the quoted post under this post's words and media, above its reactions.
    private var quotedCard: AnyView? {
        guard let quoted = PulseQuotedPost(detail.post.quotedPost) else { return nil }
        return AnyView(
            PulseQuotedPostView(
                quoted: quoted,
                accessibilityID: "pulseQuotedPost_\(detail.post.id)",
                onOpen: onOpenQuotedPost
            )
        )
    }

    /// Opens the author's profile, or a business author's page; nil (no tap) when the post came
    /// without its author's id, or from a business with no published page (the web links none).
    private var authorProfileTap: (@MainActor () -> Void)? {
        // A made-up name opens its small card, never a profile.
        if let penNameId = detail.post.penNameId {
            return { onOpenPenName(penNameId, true) }
        }
        if let creator = detail.post.creator, creator.identityType == "business" {
            guard let businessId = creator.businessPageId else { return nil }
            return { onOpenBusiness(businessId) }
        }
        let userId = detail.post.userId
        guard !userId.isEmpty else { return nil }
        return { onOpenProfile(userId) }
    }

    /// A business's name on its Pulse reply: its page, whose views say they came from a Pulse reply (Wave F).
    private var replyBusinessTap: @MainActor (String) -> Void {
        { businessId in
            BusinessPageOpenSource.mark(.pulseReply, businessKey: businessId)
            onOpenBusiness(businessId)
        }
    }

    /// A made-up name tapped on a reply: its small card.
    private var replyPenNameTap: @MainActor (String) -> Void {
        { onOpenPenName($0, false) }
    }

    /// A story Today's Around you posted for an outlet: named for the outlet, its headline apart from the summary.
    private var story: PulseStory? {
        PulseStory(aroundYou: detail.post.aroundYou, source: detail.post.source, text: detail.post.content)
    }

    /// The post's kind as its chip names it: the new Pulse's one name for it while that is on for the reader.
    private var intentLabel: String? {
        if PulseReinventedFlags.shared.isOn { return ReinventedPostKind(detail.post).name }
        return PulseComposePurpose.allCases.first { $0.postType == detail.post.postType }?.label
    }

    /// Who the post is from: the outlet that published a story, else its author.
    @ViewBuilder private var authorHeader: some View {
        if let story, let outlet = story.outlet {
            PulseStoryPageHeader(
                outlet: outlet,
                via: detail.authorDisplayName,
                time: detail.timeAndLocality,
                chipLabel: story.topic ?? intentLabel ?? detail.intent.label,
                intent: detail.intent
            )
        } else {
            PostAuthorHeader(
                displayName: detail.authorDisplayName,
                avatarURL: detail.authorAvatarURL,
                isVerified: detail.authorVerified,
                identity: detail.authorIdentity,
                timeAndLocality: detail.timeAndLocality,
                intent: detail.intent,
                intentLabel: intentLabel,
                onAvatarTap: authorProfileTap,
                // A made-up name's Moments are never joined to its writer's.
                momentsUserId: detail.post.penNameId != nil ? nil
                    : detail.post.creator?.identityType == "business"
                    ? detail.post.creator?.businessPageId : detail.post.userId,
                showsMadeUpMark: detail.post.penNameId != nil
            )
        }
    }

    /// The post's title, or a story's headline.
    private var titleText: String? {
        let title = (story?.headline ?? detail.post.title)?.trimmingCharacters(in: .whitespacesAndNewlines)
        return title?.isEmpty == false ? title : nil
    }

    /// The post, its conversation, or both: the same words and actions wherever they are drawn.
    private func reactionsBody(_ parts: BodyReactionsParts) -> some View {
        BodyReactionsBody(
            body: story?.summary ?? detail.post.content,
            media: showsMedia ? detail.media : [],
            intent: detail.intent,
            reactions: detail.reactions,
            onReactionTap: onReactionTap,
            onReactionPick: onReactionPick,
            mediaLocationBadge: detail.post.locationName,
            detailLine: detail.post.dealDetailLine ?? detail.post.lostFoundDetailLine ?? detail.post.alertDetailLine,
            eventDetails: detail.post.eventDetails,
            source: detail.post.source,
            composerAvatarURL: SignedInFace.pictureURL,
            composerAvatarName: SignedInFace.name,
            composerText: $composerText,
            isSending: isSendingComment,
            onSendTap: onSendTap,
            comments: detail.comments,
            commentsState: commentsState,
            postedRecently: detail.postedWithinHour,
            hiddenReplyCount: detail.hiddenReplyCount,
            onShowMoreReplies: onShowMoreReplies,
            onRetryComments: onRefresh.map { refresh in { Task { await refresh() } } },
            replyingToName: replyingToName,
            onCancelReply: onCancelReply,
            onCommentReply: detail.post.isRemovedByModerator ? nil : onCommentReply,
            onCommentLike: onCommentLike,
            onCommentDelete: onCommentDelete,
            onCommentReport: onCommentReport,
            reportDialogs: reportDialogs,
            aboveReactions: quotedCard,
            belowReactions: belowReactions,
            repliesClosedNote: detail.post.isRemovedByModerator ? "Replies are off for this post." : nil,
            composerPrompt: story == nil ? nil : "What do you think? People around here can read your reply…",
            aboveComposer: aboveComposer,
            onCommentPenNameTap: replyPenNameTap,
            onCommentBusinessTap: replyBusinessTap,
            onCommentActionTap: onBusinessAction,
            onCommentAvatarTap: onOpenProfile,
            parts: parts
        )
    }

    public var body: some View {
        ContentDetailShell(
            title: "Post",
            onBack: showsBack ? { onBack() } : nil,
            topBarAction: topBarAction,
            topBarSecondaryAction: topBarSecondaryAction,
            onRefresh: onRefresh,
            scrollPlace: scrollPlace,
            header: {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if detail.post.isRemovedByModerator {
                        RemovedPostNotice()
                            .padding(.horizontal, Spacing.s4)
                    }
                    authorHeader
                    // How it ended, or when a Heads-up ends (Pulse S7).
                    if let status = detail.status {
                        PulsePostStatusPill(status: status, postId: detail.post.id)
                            .padding(.horizontal, Spacing.s4)
                    }
                    if let title = titleText {
                        Text(title)
                            .pantopusTextStyle(.h3)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.horizontal, Spacing.s4)
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityIdentifier("pulsePostDetail-title")
                    }
                    // Where the post can stand beside its conversation it is here on one page too: the body is then the
                    // same replies both ways, and a turn keeps the reader at the same one (`ScrollPlace`).
                    if WideLayout.mayBeBigScreen { reactionsBody(.post) }
                }
            },
            body: {
                reactionsBody(WideLayout.mayBeBigScreen ? .conversation : .all)
                    .focused($composerFocused)
            },
            cta: { InlineReplyCTA() }
        )
        .headerBeside()
        .onChange(of: composerFocused) { _, focused in onComposerFocusChange?(focused) }
        .task { await returnToComposer() }
    }

    /// A fold or a turn rebuilt the screen while the comment box had the keyboard: it gets it back, once the box is
    /// in the window (closed, the window takes a moment to settle on the outer screen). Until it has it, a screen
    /// made in the next moment gives it back too: half folded to upright passes through open sideways, two rebuilds.
    /// While the screen settles (the first half second), a box that loses it again gets it back; after that, only one
    /// that never had it, so the keyboard closed on purpose stays closed.
    private func returnToComposer() async {
        guard returnsToComposer else { return }
        returnsToComposer = false
        var landed = false
        for (delayMs, settling): (UInt64, Bool) in [(80, true), (170, true), (250, true), (500, false)] {
            if !composerFocused { onComposerReturnPending?() }
            try? await Task.sleep(nanoseconds: delayMs * 1_000_000)
            guard !Task.isCancelled else { return }
            landed = landed || composerFocused
            if !composerFocused, settling || !landed { composerFocused = true }
        }
    }
}

/// Says why the author still sees a post that a moderator removed.
private struct RemovedPostNotice: View {
    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.shieldAlert, size: 16, color: Theme.Color.warning)
                .padding(.top, 1)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text("Removed by a moderator")
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.warning)
                Text("Only you can see this post. Others can't see it or reply.")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.warningBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.warningLight, lineWidth: 1)
        )
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("pulsePostDetail-removedNotice")
    }
}

extension PostDetailDTO {
    /// What a Heads-up is about: "Alert type: Road hazard", or in the new Pulse's words "Heads-up · Road hazard".
    @MainActor var alertDetailLine: String? {
        guard postType == "alert", let kind = safetyAlertKind?.trimmingCharacters(in: .whitespacesAndNewlines),
              !kind.isEmpty else { return nil }
        if PulseReinventedFlags.shared.isOn { return ReinventedPostKind(self).headsUpLine }
        return "Alert type: \(PulseSafetyAlertKind.words(for: kind) ?? PulseSafetyAlertKind.other.label)"
    }
}
