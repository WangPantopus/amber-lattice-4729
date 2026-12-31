//
//  PulsePostDetailViewModel.swift
//  Pantopus
//
//  Loads a single Pulse post, lets the user react optimistic-style (an
//  emoji, or Going on an Event, both `POST /:id/like`), and posts new
//  comments inline.
//

import Foundation
import Logging
import Observation

// swiftlint:disable file_length type_body_length

/// View-model state for the Pulse post detail screen.
public enum PulsePostDetailState: Sendable, Equatable {
    case loading
    case loaded(PulsePostDetailContent)
    case conversation(PulseConversationContent)
    /// `retryable` is false when the post is gone or hidden: Try again can't help.
    case error(message: String, retryable: Bool)
}

/// Hydrated content for the Pulse post detail. Built in the VM from the
/// route handler's `PostDetailDTO` so the view sees only render-ready
/// values (formatted timestamps, mapped identity pillars, etc.).
public struct PulsePostDetailContent: Sendable, Equatable, Hashable {
    public let post: PostDetailDTO
    public let authorDisplayName: String
    public let authorAvatarURL: URL?
    public let authorIdentity: IdentityPillar
    public let authorVerified: Bool
    public let timeAndLocality: String
    /// Under an hour old, while the header still reads "Just now" or "Xm ago".
    public let postedWithinHour: Bool
    public let intent: PostIntent
    public let media: [PostMediaItem]
    public let reactions: PostReactionCounts
    public let comments: [PostCommentRow]
    public let hiddenReplyCount: Int

    public init(
        post: PostDetailDTO,
        authorDisplayName: String,
        authorAvatarURL: URL?,
        authorIdentity: IdentityPillar,
        authorVerified: Bool,
        timeAndLocality: String,
        postedWithinHour: Bool,
        intent: PostIntent,
        media: [PostMediaItem],
        reactions: PostReactionCounts,
        comments: [PostCommentRow],
        hiddenReplyCount: Int
    ) {
        self.post = post
        self.authorDisplayName = authorDisplayName
        self.authorAvatarURL = authorAvatarURL
        self.authorIdentity = authorIdentity
        self.authorVerified = authorVerified
        self.timeAndLocality = timeAndLocality
        self.postedWithinHour = postedWithinHour
        self.intent = intent
        self.media = media
        self.reactions = reactions
        self.comments = comments
        self.hiddenReplyCount = hiddenReplyCount
    }

    /// How the post ended, or when a Heads-up ends (Pulse S7); none while the
    /// Pulse redesign is off (launch cut #11), as on October 13.
    public var status: PulsePostStatus? {
        guard LaunchFeatures.pulseRedesign else { return nil }
        return PulsePostStatus.from(
            resolution: post.resolution,
            state: post.state,
            postType: post.postType,
            goingCount: reactions.likeCount,
            expiresAt: post.expiresAt
        )
    }

    /// Copy with replaced interaction state — keeps optimistic updates
    /// from re-stating every identity field.
    public func replacing(
        reactions: PostReactionCounts? = nil,
        comments: [PostCommentRow]? = nil,
        hiddenReplyCount: Int? = nil
    ) -> PulsePostDetailContent {
        PulsePostDetailContent(
            post: post,
            authorDisplayName: authorDisplayName,
            authorAvatarURL: authorAvatarURL,
            authorIdentity: authorIdentity,
            authorVerified: authorVerified,
            timeAndLocality: timeAndLocality,
            postedWithinHour: postedWithinHour,
            intent: intent,
            media: media,
            reactions: reactions ?? self.reactions,
            comments: comments ?? self.comments,
            hiddenReplyCount: hiddenReplyCount ?? self.hiddenReplyCount
        )
    }
}

/// Loads + mutates a single Pulse post.
@MainActor
@Observable
public final class PulsePostDetailViewModel {
    /// Render-state.
    public internal(set) var state: PulsePostDetailState = .loading

    /// Where the reader was down the post. The tab keeps this model through a fold, which rebuilds the screen.
    public let scrollPlace = ScrollPlace()
    /// The comment box has the keyboard. A new screen for this post after a fold or a turn gives it back. Not
    /// observed.
    @ObservationIgnored var isComposing = false {
        didSet {
            if oldValue, !isComposing { composingEndedAt = Date() }
            if isComposing { replyAskedAt = nil }
        }
    }

    /// A card's Reply opened the post (`openedToReply`): the screen made next gives the comment box the keyboard.
    @ObservationIgnored private var replyAskedAt: Date?
    /// How long after Reply a new screen still opens on the comment box: long enough for a slow push.
    private static let replyWindow: TimeInterval = 8

    /// When the comment box last lost the keyboard: closing the iPhone Duo, or half folding it upright, takes the
    /// keyboard away a moment before the screen is rebuilt.
    @ObservationIgnored private var composingEndedAt: Date?
    /// A screen made now gives the comment box the keyboard: it has it, or had it until a moment ago.
    var returnsToComposer: Bool {
        if let replyAskedAt, Date().timeIntervalSince(replyAskedAt) < Self.replyWindow { return true }
        return isComposing || composingEndedAt.map { Date().timeIntervalSince($0) < PulseScreenRebuilds.window } ?? false
    }

    /// The post is being opened to reply (a card's Reply, or its reply preview): its screen opens with the comment
    /// box ready to type in.
    func openedToReply() {
        replyAskedAt = Date()
    }

    /// A rebuilt screen is still giving the comment box the keyboard back: a screen made in the next moment (a second
    /// rebuild on the way) gives it back too.
    func composerReturnPending() {
        if !isComposing { composingEndedAt = Date() }
    }

    /// The post's screens: a screen rebuilt by a fold or a turn reads nothing again (`load()`).
    let screens = PulseScreenRebuilds()
    /// The last read of the post (and of its "Nearby Providers") ran to its end; a screen that leaves mid-read
    /// cancels it, and the next screen reads again.
    @ObservationIgnored private var postRead = false
    @ObservationIgnored private var providersRead = false

    /// Inline composer's draft text. Bound from the view.
    public var composerText: String = "" {
        didSet {
            if composerText != oldValue { composerRevision &+= 1 }
            if composerText.isEmpty { pendingComment = nil }
            UnsentReplies.shared.typed(in: self)
        }
    }

    var composerRevision: UInt = 0
    var pendingComment: PostCommentRequest?

    /// "Post as" in the reply box, while the conversation hasn't fixed the name (made-up names, contract 1 and 7).
    public internal(set) var replyVoice: PenNameVoice = .own
    /// The made-up name screen, opened from the reply box.
    public var showsPenNameSetup = false
    /// The reply goes out once the name is taken (`PEN_NAME_NEEDED`).
    @ObservationIgnored var sendsReplyAfterPenName = false
    /// The small card of a made-up name tapped on this page.
    var penNameCard: PenNameCardTarget?

    var conversationReadAt: Date?
    /// The Pulse conversation route doesn't serve this post (a household,
    /// home or persona post, or an older server): the existing post page
    /// shows it instead, as before Pulse. Always while the Pulse redesign is
    /// off (launch cut #11): the October 13 post page, never `/api/pulse`.
    var usesPostPage = !LaunchFeatures.pulseRedesign
    var conversationGeneration = 0
    var conversationMutationRevision = 0
    var conversationWaitingReplies: [PulseReplyDTO] = []
    var expandedConversationBranches: Set<String> = []
    var pendingConversationActions: Set<String> = []
    var conversationRefreshNotice: String?
    var offerRequestsState: PulseOfferRequestsState = .loading
    var offerRequestStatus: String?
    var isPreparingShare = false

    /// True while a comment is in flight.
    public internal(set) var isSendingComment: Bool = false

    /// Transient error string surfaced in the toast overlay.
    public var toastMessage: String? {
        // Every message is an error unless `showToast` says otherwise, and has no button unless a save says so.
        didSet {
            if toastMessage != nil { toastKind = .error }
            toastOffersSaved = false
        }
    }

    /// "Saved.": the toast offers View, which opens My posts on the Saved tab (PULSEREPOST contract §5).
    public private(set) var toastOffersSaved = false

    /// The Repost chooser is open for this post (contract §2).
    public var repostChooser: PulseRepostTarget?

    /// "Repost with your words" picked: the composer is open with this post quoted (contract §8).
    public var quoteDraft: PulseComposeQuote?

    /// How the toast reads: an error unless an action went through.
    public private(set) var toastKind: ToastKind = .error

    /// Shows "Close this question?" for the asker's open Ask (Pulse S7).
    public var showsCloseAskConfirm = false

    /// True when the entire reply thread is expanded.
    public private(set) var showingAllReplies: Bool = false

    /// Bound to the view's overflow confirmation dialog so the Edit
    /// action sheet pops when the owner taps the top-bar's
    /// more-horizontal icon.
    public var showsOverflowMenu: Bool = false

    /// Comment the composer is replying to; nil sends a top-level comment.
    public internal(set) var replyTarget: ReplyTarget? {
        didSet { composerRevision &+= 1 }
    }

    /// Set after a successful author delete so the view can pop back.
    public private(set) var didDeletePost: Bool = false

    /// "Nearby Providers" — organically matched local businesses for this
    /// post's `service_category`. Empty when the post has no category, is
    /// older than the 30-day window, or nothing matched; the card is hidden
    /// in all three cases, exactly like RN.
    public private(set) var nearbyProviders: [NearbyProviderRow] = []

    /// Wave B: verified businesses this user manages that may reply on this post.
    public private(set) var businessReplyOptions: [BusinessReplyOptionDTO] = []
    public var selectedReplyBusinessId: String?
    public var selectedReplyAttachment: BusinessReplyAttachmentRequest?

    public var selectedReplyBusiness: BusinessReplyOptionDTO? {
        guard let selectedReplyBusinessId else { return nil }
        return businessReplyOptions.first { $0.businessId == selectedReplyBusinessId }
    }

    /// Why the business picked can't answer here now; nil when it can (or none is picked).
    public var businessReplyRefusal: String? {
        guard let business = selectedReplyBusiness else { return nil }
        if replyTarget != nil {
            // Under a comment: a follow-up in its own thread, or its first reply here (one that mentions it, say).
            return business.canReplyFollowup || business.canReply ? nil : "\(business.name) can't follow up here."
        }
        if business.canReply { return nil }
        return business.alreadyReplied
            ? "\(business.name) already replied. To follow up, tap Reply under an answer to it."
            : "\(business.name) has used its replies to matched posts this week. Posts that mention it are always open."
    }

    public func loadBusinessReplyOptions() async {
        // Most people are on no business's team: only someone who is asks which of their businesses may reply here.
        // Their teams are the copy kept on the phone (asked for again once it is old), not a request with every post.
        let teams = try? await ScreenStore.store(for: client).load(
            BusinessesEndpoints.myBusinesses(),
            as: MyBusinessesResponse.self,
            kind: .you
        )
        if let teams, teams.value.businesses.isEmpty { return }
        do {
            let reply: BusinessReplyOptionsResponse = try await client.request(
                PostsEndpoints.businessReplyOptions(postId: postId)
            )
            businessReplyOptions = reply.options
            if let current = selectedReplyBusinessId,
               !reply.options.contains(where: { $0.businessId == current }) {
                selectedReplyBusinessId = nil
                selectedReplyAttachment = nil
            }
        } catch {}
    }

    public func selectReplyBusiness(_ businessId: String?) {
        selectedReplyBusinessId = businessId
        selectedReplyAttachment = nil
    }

    /// Viewer's bookmark state (`POST /:id/save` toggle).
    public internal(set) var isSaved: Bool = false

    /// Viewer's repost state (`POST /:id/share` with `shareType: repost`).
    public private(set) var isReposted: Bool = false

    /// The comment a reply is being composed against.
    public struct ReplyTarget: Sendable, Equatable {
        public let commentId: String
        public let authorName: String
    }

    let postId: String
    let currentUserId: String?
    let client: APIClient
    /// The screen store (Instant Screens): a post and its comments stay
    /// fresh for a minute; opened from the feed, the feed's card shows first.
    let store: ScreenStore
    private let logger = Logger(label: "app.pantopus.ios.PulsePostDetail")
    private let maxInitialReplies = 3
    /// The post on screen is the feed card's copy: its comments are still
    /// being read (or that read failed).
    private var commentsPending = false
    private var commentsReadFailed = false
    /// An emoji pick or toggle action is waiting for the server; duplicate taps meanwhile are ignored.
    @ObservationIgnored private var reactionInFlight = false
    @ObservationIgnored private var inFlightPostActions: Set<String> = []
    @ObservationIgnored private var inFlightCommentLikes: Set<String> = []

    init(postId: String, currentUserId: String? = nil, client: APIClient = .shared) {
        self.postId = postId
        self.currentUserId = currentUserId
        self.client = client
        store = ScreenStore.store(for: client)
        if usesPostPage {
            // The first frame (launch cut #11 off, as on October 13): the store's
            // copy of the post, else the feed card's copy while the post and its
            // comments load.
            if let copy = store.peek(endpoint, as: PostDetailResponse.self) {
                apply(copy.value.post)
            } else if let card = store.seeded(endpoint, as: FeedPostDTO.self), let post = PostDetailDTO(feedPost: card) {
                apply(post)
                commentsPending = true
            }
        } else if let copy = store.peek(conversationEndpoint, as: PulseConversationResponse.self) {
            applyConversation(copy, holdNewReplies: false)
        }
    }

    /// The thread under the post: loaded, or (opened from the feed's copy)
    /// still loading or failed, with the card's comment count.
    public var commentsState: CommentsLoadState {
        guard commentsPending, case let .loaded(content) = state else { return .loaded }
        let count = content.post.commentCount
        return commentsReadFailed ? .failed(count: count) : .loading(count: count)
    }

    /// True when the signed-in user authored the post on screen — the
    /// view uses this to gate the Edit overflow action.
    public var isOwner: Bool {
        guard let currentUserId, !currentUserId.isEmpty else { return false }
        if let conversation {
            return conversation.post.viewer?.isAuthor == true && conversation.post.author?.id == currentUserId
        }
        guard case let .loaded(content) = state else { return false }
        return content.post.userId == currentUserId
    }

    /// A plan's own post (Plans marks it `post_metadata.plan`): the author's
    /// menu opens the plan, where Change and Cancel tell everyone, instead of
    /// Edit post and Delete post (the server refuses both for a plan's post).
    public var isPlanPost: Bool {
        guard case let .loaded(content) = state else { return false }
        return content.post.isPlanPost
    }

    /// Opens this post's plan on the Plans tab (the `/plans/<id>` link path).
    public func openPlan() {
        DeepLinkRouter.shared.handle(path: "/plans/\(postId)")
    }

    /// The asker's own open Ask (contract §2.12): "Close" is offered. Never
    /// while the Pulse redesign is off (launch cut #11).
    public var canCloseAsk: Bool {
        if let conversation { return isOwner && conversation.post.pageCard().isOpenAsk }
        guard LaunchFeatures.pulseRedesign, isOwner, case let .loaded(content) = state else { return false }
        let post = content.post
        return PulsePostStatus.askIsOpen(
            postType: post.postType,
            state: post.state,
            resolution: post.resolution,
            expiresAt: post.expiresAt,
            createdAt: post.createdAt
        )
    }

    /// …and "Keep open 7 more days", once per Ask.
    public var canKeepAskOpen: Bool {
        if let conversation { return canCloseAsk && conversation.post.viewer?.canKeepOpen == true }
        guard canCloseAsk, case let .loaded(content) = state else { return false }
        return content.post.keptOpenAt == nil
    }

    /// "Keep open 7 more days": the Ask stays up 7 more days, once.
    public func keepAskOpen() async {
        let isConversation = conversation != nil
        if isConversation {
            guard beginConversationAction("keepOpen") else { return }
        } else {
            guard inFlightPostActions.insert("keepOpen").inserted else { return }
        }
        defer {
            if isConversation { finishConversationAction("keepOpen") } else { inFlightPostActions.remove("keepOpen") }
        }
        do {
            _ = try await client.request(PulseEndpoints.keepAskOpen(postId: postId), as: PulseAskActionResponse.self)
            showToast("Kept open for 7 more days.", kind: .success)
            PulsePostsRefresh.notifyPostsDidChange()
        } catch {
            showToast((error as? APIError)?.errorDescription ?? "Couldn't keep it open.")
        }
        // The post's end and its keep-open mark come back with it (and a refusal's reason).
        if isConversation {
            await refreshConversationAfterMutation()
        } else {
            await refresh()
        }
    }

    /// "Close", after "Close this question?": the Ask ends and leaves Pulse;
    /// the asker still sees it here and can restore it from My posts.
    public func closeAsk() async {
        let isConversation = conversation != nil
        if isConversation {
            guard beginConversationAction("close") else { return }
        } else {
            guard inFlightPostActions.insert("close").inserted else { return }
        }
        defer {
            if isConversation { finishConversationAction("close") } else { inFlightPostActions.remove("close") }
        }
        do {
            _ = try await client.request(PulseEndpoints.closeAsk(postId: postId), as: PulseAskActionResponse.self)
            showToast("Question closed.", kind: .success)
            PulsePostsRefresh.notifyPostsDidChange()
        } catch {
            showToast((error as? APIError)?.errorDescription ?? "Couldn't close it.")
        }
        if isConversation {
            await refreshConversationAfterMutation()
        } else {
            await refresh()
        }
    }

    func showToast(_ text: String, kind: ToastKind = .error) {
        toastMessage = text
        toastKind = kind
    }

    /// Opening the post: what's on screen stays (the store's or the feed's
    /// copy); the post is read when that copy is over a minute old. A screen
    /// rebuilt by a fold or a turn reads nothing: the post was on screen all along.
    public func load() async {
        if postRead, screens.isRebuilding { return }
        postRead = false
        defer { postRead = !Task.isCancelled }
        if !usesPostPage {
            if conversation == nil { state = .loading }
            await fetchConversation(force: false)
            guard usesPostPage else { return }
        }
        if case .loaded = state {} else { state = .loading }
        await fetch(force: false)
    }

    /// Pull-to-refresh: always asks the server.
    public func refresh() async {
        if !usesPostPage {
            await fetchConversation(force: true)
            guard usesPostPage else { return }
        }
        await fetch(force: true)
    }

    /// Expand the truncated reply list. The reactions on screen stay: they
    /// may be newer than the post read (a pick since).
    public func showMoreReplies() {
        guard case let .loaded(content) = state else { return }
        showingAllReplies = true
        state = .loaded(rebuildContent(from: content.post).replacing(reactions: content.reactions))
    }

    /// Tap an Event's Going: the like toggle, optimistic, reconciled with the
    /// server's answer.
    public func tapReaction() async {
        guard !reactionInFlight, case var .loaded(content) = state, content.reactions.kind == .going else { return }
        reactionInFlight = true
        defer { reactionInFlight = false }

        var optimistic = content.reactions
        let wasOn = optimistic.isOn
        optimistic.likeCount = wasOn ? max(0, optimistic.likeCount - 1) : optimistic.likeCount + 1
        optimistic.isOn = !wasOn
        content = content.replacing(reactions: optimistic)
        state = .loaded(content)

        do {
            let response = try await client.request(
                PostsEndpoints.toggleLike(id: postId, liked: !wasOn),
                as: PostLikeResponse.self
            )
            // Reconcile with server truth.
            var reconciled = optimistic
            reconciled.likeCount = response.likeCount
            reconciled.isOn = response.liked
            state = .loaded(content.replacing(reactions: reconciled))
            postChanged()
            // Lists showing this post (the Pulse feed) change its card, so it isn't left stale.
            var change = PulsePostChange(postId: postId)
            change.isGoing = response.liked
            change.goingCount = response.likeCount
            PulsePostsRefresh.notifyPostChanged(change)
        } catch {
            logger.warning("Reaction toggle failed: \(error)")
            toastMessage = "Couldn't update your reaction"
            // Rollback.
            var rolled = optimistic
            rolled.likeCount = wasOn ? rolled.likeCount + 1 : max(0, rolled.likeCount - 1)
            rolled.isOn = wasOn
            state = .loaded(content.replacing(reactions: rolled))
        }
    }

    /// An emoji tapped (a chip) or picked under the post: sets it, switches to
    /// it, or takes it away when it's already the viewer's. Shown at once,
    /// sent as `{"reaction": …}`, then the server's counts replace the guess;
    /// rolled back on failure. Taps wait while one is on its way.
    public func pickReaction(_ emoji: PostReactionEmoji) async {
        guard !reactionInFlight, case let .loaded(content) = state, content.reactions.kind == .emoji else { return }
        reactionInFlight = true
        defer { reactionInFlight = false }
        let before = content.reactions.emoji
        let wanted = before.request(picking: emoji)
        let shown = before.setting(wanted)
        showReactions(shown)
        do {
            let response = try await client.request(
                PostsEndpoints.setReaction(id: postId, reaction: wanted),
                as: PostLikeResponse.self
            )
            let confirmed = shown.confirmed(by: response)
            showReactions(confirmed)
            postChanged()
            // Lists showing this post (the Pulse feed) change its card, so it isn't left stale.
            var change = PulsePostChange(postId: postId)
            change.reactions = confirmed
            PulsePostsRefresh.notifyPostChanged(change)
        } catch {
            logger.warning("Reaction failed: \(error)")
            toastMessage = "Couldn't update your reaction"
            showReactions(before)
        }
    }

    /// The emoji reactions on whatever post is on screen now (a read may have
    /// replaced it while a pick was on its way).
    private func showReactions(_ reactions: PostReactions) {
        guard case let .loaded(current) = state else { return }
        state = .loaded(current.replacing(reactions: PostReactionCounts(emoji: reactions)))
    }

    /// Heart toggle on a single comment — optimistic, reconciled with
    /// the server's `{liked, likeCount}`, rolled back on failure.
    public func toggleCommentLike(commentId: String) async {
        guard inFlightCommentLikes.insert(commentId).inserted else { return }
        defer { inFlightCommentLikes.remove(commentId) }
        guard case let .loaded(content) = state else { return }
        guard let index = content.comments.firstIndex(where: { $0.id == commentId }) else { return }
        let original = content.comments[index]
        var rows = content.comments
        rows[index] = original.withReaction(
            count: max(0, original.reactionCount + (original.userReacted ? -1 : 1)),
            userReacted: !original.userReacted
        )
        state = .loaded(content.replacing(comments: rows))

        do {
            let response = try await client.request(
                PostsEndpoints.toggleCommentLike(postId: postId, commentId: commentId, liked: !original.userReacted),
                as: CommentLikeResponse.self
            )
            guard case let .loaded(current) = state,
                  let liveIndex = current.comments.firstIndex(where: { $0.id == commentId }) else { return }
            var reconciled = current.comments
            reconciled[liveIndex] = reconciled[liveIndex].withReaction(
                count: response.likeCount,
                userReacted: response.liked
            )
            state = .loaded(current.replacing(comments: reconciled))
            postChanged()
        } catch {
            logger.warning("Comment like toggle failed: \(error)")
            toastMessage = "Couldn't update your reaction"
            guard case let .loaded(current) = state,
                  let liveIndex = current.comments.firstIndex(where: { $0.id == commentId }) else { return }
            var rolled = current.comments
            rolled[liveIndex] = original
            state = .loaded(current.replacing(comments: rolled))
        }
    }

    /// Arm the composer to reply to a specific comment.
    public func beginReply(to comment: PostCommentRow) {
        replyTarget = ReplyTarget(commentId: comment.id, authorName: comment.authorName)
    }

    /// Drop back to top-level commenting.
    public func cancelReply() {
        replyTarget = nil
    }

    /// Author-only comment delete; re-fetches so counts stay in sync.
    public func deleteComment(commentId: String) async {
        let isConversation = conversation != nil
        if isConversation {
            guard beginConversationAction("deleteReply") else { return }
        } else {
            guard inFlightPostActions.insert("deleteComment:\(commentId)").inserted else { return }
        }
        defer {
            if isConversation { finishConversationAction("deleteReply") } else { inFlightPostActions.remove("deleteComment:\(commentId)") }
        }
        do {
            _ = try await client.request(
                PostsEndpoints.deleteComment(postId: postId, commentId: commentId),
                as: PostActionAckResponse.self
            )
            if replyTarget?.commentId == commentId { replyTarget = nil }
            if conversation != nil {
                await refreshConversationAfterMutation()
            } else {
                await fetch(force: true)
            }
            // A business's reply taken down frees its one reply here.
            if !businessReplyOptions.isEmpty { await loadBusinessReplyOptions() }
            // The feed's card and My posts take the new comment count.
            PulsePostsRefresh.notifyPostChanged(commentCountChange)
        } catch {
            logger.warning("Comment delete failed: \(error)")
            toastMessage = "Couldn't delete the comment"
        }
    }

    /// Author-only post delete. Sets `didDeletePost` so the view pops.
    public func deletePost() async {
        guard inFlightPostActions.insert("deletePost").inserted else { return }
        defer { inFlightPostActions.remove("deletePost") }
        do {
            _ = try await client.request(
                PostsEndpoints.deletePost(id: postId),
                as: PostActionAckResponse.self
            )
            didDeletePost = true
            store.remove(endpoint)
            store.remove(conversationEndpoint)
            // The feed drops its card; My posts refetches.
            var change = PulsePostChange(postId: postId)
            change.removed = true
            PulsePostsRefresh.notifyPostChanged(change)
        } catch {
            logger.warning("Post delete failed: \(error)")
            toastMessage = "Couldn't delete the post"
        }
    }

    /// File a report against the post.
    public func reportPost(reason: String) async {
        guard inFlightPostActions.insert("reportPost").inserted else { return }
        defer { inFlightPostActions.remove("reportPost") }
        do {
            _ = try await client.request(
                PostsEndpoints.report(id: postId, reason: reason),
                as: PostActionAckResponse.self
            )
            showToast("Report submitted. Thanks for flagging.", kind: .success)
        } catch {
            logger.warning("Post report failed: \(error)")
            toastMessage = "Couldn't submit the report"
        }
    }

    /// File a report against someone else's reply, with the post's reasons.
    public func reportComment(commentId: String, reason: String) async {
        guard inFlightPostActions.insert("reportComment:\(commentId)").inserted else { return }
        defer { inFlightPostActions.remove("reportComment:\(commentId)") }
        do {
            _ = try await client.request(
                PostsEndpoints.reportComment(postId: postId, commentId: commentId, reason: reason),
                as: PostActionAckResponse.self
            )
            showToast("Report submitted. Thanks for flagging.", kind: .success)
        } catch {
            logger.warning("Reply report failed: \(error)")
            toastMessage = "Couldn't submit the report"
        }
    }

    /// Save toggle — optimistic, reconciled with `{saved}`. "Saved." offers
    /// View (contract §5).
    public func toggleSave() async {
        let isConversation = conversation != nil
        if isConversation {
            guard beginConversationAction("save") else { return }
        } else {
            guard inFlightPostActions.insert("save").inserted else { return }
        }
        defer {
            if isConversation { finishConversationAction("save") } else { inFlightPostActions.remove("save") }
        }
        let original = isSaved
        isSaved.toggle()
        do {
            let response = try await client.request(
                PostsEndpoints.toggleSave(id: postId, saved: !original),
                as: PostSaveResponse.self
            )
            isSaved = response.saved
            postChanged()
            // A stale card's next tap would undo this save: lists showing the post change its card.
            var change = PulsePostChange(postId: postId)
            change.isSaved = response.saved
            SavedChange.tell("post", postId, saved: response.saved)
            PulsePostsRefresh.notifyPostChanged(change)
            showToast(response.saved ? "Saved." : "Removed from Saved.", kind: .success)
            toastOffersSaved = response.saved
        } catch {
            logger.warning("Save toggle failed: \(error)")
            toastMessage = "Couldn't update Saved. Try again."
            isSaved = original
        }
    }

    /// Repost toggle — optimistic, reconciled with `{reposted}`. Reached
    /// from the Repost chooser (contract §2); says what it did as the feed
    /// does (contract §1).
    public func toggleRepost() async {
        guard inFlightPostActions.insert("repost").inserted else { return }
        defer { inFlightPostActions.remove("repost") }
        let original = isReposted
        isReposted.toggle()
        do {
            let response = try await client.request(
                PostsEndpoints.share(id: postId, shareType: "repost", reposted: !original),
                as: PostShareResponse.self
            )
            isReposted = response.reposted ?? !original
            postChanged()
            // Lists showing the post change its card, which would otherwise keep the old repost and count.
            var change = PulsePostChange(postId: postId)
            change.isReposted = isReposted
            change.shareCount = response.shareCount
            PulsePostsRefresh.notifyPostChanged(change)
            showToast(isReposted ? PulseFeedViewModel.repostedToast : "Repost removed.", kind: .success)
        } catch {
            logger.warning("Repost toggle failed: \(error)")
            toastMessage = "Couldn't update your repost"
            isReposted = original
        }
    }

    /// Public web URL handed to the system share sheet.
    public var shareURL: URL? {
        URL(string: "https://www.pantopus.com/posts/\(postId)")
    }

    /// Submit the composer's current text — top-level, or as a reply
    /// when `replyTarget` is armed. On success we re-fetch the post so
    /// the comment list, count, and any backend-side mutations
    /// (rate-limit windows, derived fields) stay in sync.
    public func sendComment() async {
        if conversation != nil {
            await sendConversationReply()
            return
        }
        let body = composerText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty, case .loaded = state, !isSendingComment else { return }
        let bizId = selectedReplyBusiness?.businessId
        if bizId != nil {
            if let refusal = businessReplyRefusal {
                toastMessage = refusal
                return
            }
            if body.count > 600 {
                toastMessage = "Business replies can be up to 600 characters."
                return
            }
            if Self.containsExternalURL(body) {
                toastMessage = Self.noLinksMessage
                return
            }
        }
        let submittedRevision = composerRevision
        isSendingComment = true
        defer { isSendingComment = false }
        let parentId = replyTarget?.commentId
        let postAs = bizId != nil ? "business" : (effectiveReplyVoice == .penName ? "pen_name" : nil)
        let attachment = bizId != nil ? selectedReplyAttachment : nil
        if pendingComment?.comment != body || pendingComment?.parentCommentId != parentId
            || pendingComment?.postAs != postAs || pendingComment?.businessId != bizId
            || pendingComment?.attachment != attachment {
            pendingComment = PostCommentRequest(
                comment: body,
                parentCommentId: parentId,
                clientRequestId: UUID().uuidString,
                postAs: postAs,
                businessId: bizId,
                attachment: attachment
            )
        }
        guard let req = pendingComment else { return }
        do {
            _ = try await client.request(
                PostsEndpoints.createComment(id: postId, body: req),
                as: PostCommentCreateResponse.self
            )
            pendingComment = nil
            if submittedRevision == composerRevision {
                composerText = ""
                replyTarget = nil
                selectedReplyAttachment = nil
            } else {
                UnsentReplies.shared.went(body, from: self)
            }
            await fetch(force: true)
            if bizId != nil {
                await loadBusinessReplyOptions()
            }
            PulsePostsRefresh.notifyPostChanged(commentCountChange)
        } catch {
            logger.warning("Comment send failed: \(error)")
            // No made-up name yet: the name screen opens, and the reply goes out once a name is kept.
            if PenNameRefusal.from(error)?.needsName == true {
                sendsReplyAfterPenName = true
                showsPenNameSetup = true
                return
            }
            // A refusal says why in the server's words (contract §0); the draft stays.
            toastMessage = Self.refusal(in: error) ?? "Couldn't post your comment"
        }
    }

    /// The server's sentence for a refused request (403 or another 4xx);
    /// nil for a failure that isn't a refusal (offline, 5xx).
    static func refusal(in error: any Error) -> String? {
        // A made-up-name refusal shows its sentence as it is, a 503 (the check can't run, the brake) included.
        if let refusal = PenNameRefusal.from(error) { return refusal.message }
        return switch error as? APIError {
        case let .forbidden(message): message
        case let .clientError(_, message): APIError.friendlyClientMessage(message)
        default: nil
        }
    }

    // MARK: - Internal helpers

    private var endpoint: Endpoint {
        PostsEndpoints.detail(id: postId)
    }

    private func apply(_ post: PostDetailDTO) {
        isSaved = post.userHasSaved
        isReposted = post.userHasReposted
        state = .loaded(rebuildContent(from: post))
    }

    /// An action here changed the post: the next opening reads it again.
    private func postChanged() {
        store.markStale(topics: [ScreenTopic.post(postId)])
    }

    /// For lists showing the post: its comment count as just read.
    private var commentCountChange: PulsePostChange {
        var change = PulsePostChange(postId: postId)
        if case let .loaded(content) = state { change.commentCount = content.post.commentCount }
        return change
    }

    private func fetch(force: Bool) async {
        do {
            try await store.show(
                endpoint,
                as: PostDetailResponse.self,
                kind: .post,
                topics: [ScreenTopic.post(postId)],
                force: force
            ) { snapshot in
                commentsPending = false
                commentsReadFailed = false
                apply(snapshot.value.post)
            }
        } catch is CancellationError {
            return
        } catch let error as APIError {
            logger.warning("Post detail load failed: \(error)")
            // A failed refresh keeps the post on screen; gone or hidden shows the server's answer.
            if case .loaded = state, isRetryable(error) {
                commentsReadFailed = commentsPending
                if force { toastMessage = "Couldn't refresh this post" }
                return
            }
            commentsPending = false
            state = .error(message: friendlyMessage(for: error), retryable: isRetryable(error))
            // Gone (deleted, or no longer visible to you): a list still showing its card drops it.
            if !isRetryable(error) {
                var change = PulsePostChange(postId: postId)
                change.removed = true
                PulsePostsRefresh.notifyPostChanged(change)
            }
        } catch {
            logger.warning("Post detail load failed: \(error)")
            if case .loaded = state {
                commentsReadFailed = commentsPending
                if force { toastMessage = "Couldn't refresh this post" }
                return
            }
            state = .error(message: "Something went wrong", retryable: true)
        }
    }

    /// `GET /api/posts/:id/matched-businesses?cached=true`
    /// (`backend/routes/posts.js:2550`). Best-effort — a failure just hides
    /// the card rather than failing the post. Kicked from its own `.task`
    /// so the card never blocks (or fails) the post itself.
    public func loadNearbyProviders() async {
        // Launch cuts #6/#4 hide the card (business discovery and broad provider search): nothing is asked for it.
        guard LaunchFeatures.businessDirectory, LaunchFeatures.openGigs else { return }
        if providersRead, screens.isRebuilding { return }
        providersRead = false
        defer { providersRead = !Task.isCancelled }
        await fetchNearbyProviders()
    }

    private func fetchNearbyProviders() async {
        do {
            // Kept beside the post (fresh for a minute), so reopening it is free.
            let response = try await store.load(
                MatchedBusinessesEndpoints.matchedBusinesses(postId: postId),
                as: MatchedBusinessesResponse.self,
                kind: .post,
                topics: [ScreenTopic.post(postId)]
            ).value
            nearbyProviders = response.businesses.compactMap(Self.providerRow(from:))
        } catch {
            logger.warning("Matched businesses load failed: \(error)")
            nearbyProviders = []
        }
    }

    /// Rows need a username to route to `/business/:username`; a payload
    /// without one is dropped rather than rendered as a dead tap target.
    static func providerRow(from dto: MatchedBusinessDTO) -> NearbyProviderRow? {
        guard let username = dto.username, !username.isEmpty else { return nil }
        return NearbyProviderRow(
            id: dto.businessUserId,
            username: username,
            name: dto.name?.isEmpty == false ? (dto.name ?? username) : username,
            avatarURL: dto.profilePictureUrl.flatMap(URL.init(string:)),
            category: dto.categories?.first,
            ratingLabel: NearbyProviderFormat.ratingLabel(dto.averageRating),
            reviewCountLabel: (dto.reviewCount ?? 0) > 0 ? "\(dto.reviewCount ?? 0)" : nil,
            distanceLabel: NearbyProviderFormat.distanceLabel(dto.distanceMiles),
            neighborLabel: NearbyProviderFormat.neighborLabel(dto.neighborCount),
            isNew: dto.isNewBusiness ?? false
        )
    }

    private func rebuildContent(from post: PostDetailDTO) -> PulsePostDetailContent {
        let creatorName = post.creator?.displayName ?? "Pantopus user"
        // A made-up name: the writer alone sees "Night Gardener (you)".
        let displayName = post.penNameId != nil && post.viewerIsAuthor ? "\(creatorName) (you)" : creatorName
        let avatarURL = post.creator?.profilePictureURL.flatMap(URL.init(string:))
        let media = PostMediaItem.items(
            urls: post.mediaURLs,
            types: post.mediaTypes,
            thumbnails: post.mediaThumbnails,
            liveURLs: post.mediaLiveURLs
        )
        let identity: IdentityPillar = mapAccountType(post.creator?.accountType)
        var timeAndLocality = formatTimeAndLocality(
            createdAt: post.createdAt,
            // The post's own place label wins (A10.4 meta line); creator
            // locality and home city are fallbacks for legacy rows.
            locality: post.locationName ?? post.creator?.locality ?? post.home?.city
        )
        // A made-up name shows a verified home nearby, never a distance; its writer reads that only they know.
        if post.penNameId != nil {
            timeAndLocality = (post.viewerIsAuthor ? "Only you can see this is you" : "Verified home nearby")
                + " · " + timeAndLocality
        }
        let intent = PostIntent.from(purpose: post.purpose, postType: post.postType)
        var reactions = PostReactionKind(postType: post.postType) == .going
            ? PostReactionCounts(goingCount: post.likeCount, isGoing: post.userHasLiked)
            : PostReactionCounts(emoji: post.emojiReactions)
        if reactions.kind == .emoji { reactions.signals = PulseReinventedFlags.postSignals(post) }
        let (rows, hidden) = buildCommentRows(post.comments)
        return PulsePostDetailContent(
            post: post,
            authorDisplayName: displayName,
            authorAvatarURL: avatarURL,
            authorIdentity: identity,
            // TODO(backend): backend `CREATOR_SELECT` for posts does not
            // include the `verified` column today, so the post header
            // can never show a verified badge. Wire this up once
            // feedService.js#CREATOR_SELECT joins `verified`.
            authorVerified: false,
            timeAndLocality: timeAndLocality,
            postedWithinHour: Date().timeIntervalSince(postDate(post.createdAt)) < 3600,
            intent: intent,
            media: media,
            reactions: reactions,
            comments: rows,
            hiddenReplyCount: hidden
        )
    }

    private func mapAccountType(_ accountType: String?) -> IdentityPillar {
        switch accountType {
        case "business": .business
        case "home": .home
        default: .personal
        }
    }

    /// A reply this screen shows: not deleted or removed, and with words or a
    /// file to show (a reply whose text was taken down arrives empty).
    private static func isShown(_ comment: PostCommentDTO) -> Bool {
        !comment.isDeleted && !(comment.comment.isEmpty && (comment.attachments ?? []).isEmpty)
    }

    /// How far a thread of replies steps in: a reply to a reply to a reply sits
    /// three steps in, and anything deeper stays there (as the web's does).
    private static let maxReplyIndent = 4

    private func buildCommentRows(_ comments: [PostCommentDTO]) -> (rows: [PostCommentRow], hidden: Int) {
        // Group by parent → each reply under the one it answers, stepped in by its depth (founder 2026-11-15:
        // threads of threads read as threads).
        let topLevel = comments.filter { $0.parentCommentId == nil && Self.isShown($0) }
        let repliesByParent = Dictionary(
            grouping: comments.filter { $0.parentCommentId != nil && Self.isShown($0) }
        ) { $0.parentCommentId ?? "" }

        var rows: [PostCommentRow] = []
        var visibleReplyCount = 0
        var totalReplyCount = 0

        for parent in topLevel {
            rows.append(row(from: parent, indent: 0))
            // Reply is available on every row. Each reply follows the one it
            // answers, oldest first, one step further in.
            var replies: [(reply: PostCommentDTO, depth: Int)] = []
            var pending = (repliesByParent[parent.id] ?? [])
                .sorted { $0.createdAt < $1.createdAt }.reversed().map { (reply: $0, depth: 1) }
            var visited: Set<String> = [parent.id]
            while let next = pending.popLast() {
                guard visited.insert(next.reply.id).inserted else { continue }
                replies.append(next)
                pending.append(contentsOf: (repliesByParent[next.reply.id] ?? [])
                    .sorted { $0.createdAt < $1.createdAt }.reversed().map { (reply: $0, depth: next.depth + 1) })
            }
            totalReplyCount += replies.count
            let cap = showingAllReplies ? replies.count : min(maxInitialReplies, replies.count)
            for item in replies.prefix(cap) {
                rows.append(row(from: item.reply, indent: min(item.depth, Self.maxReplyIndent)))
                visibleReplyCount += 1
            }
        }

        let hidden = showingAllReplies ? 0 : max(0, totalReplyCount - visibleReplyCount)
        return (rows, hidden)
    }

    private func row(from comment: PostCommentDTO, indent: Int) -> PostCommentRow {
        let authorName = comment.author?.displayName ?? "Pantopus user"
        let penNameId = comment.penNameId
        let name = penNameId != nil && comment.viewerIsAuthor ? "\(authorName) (you)" : authorName
        let attachments = (comment.attachments ?? []).compactMap { URL(string: $0.fileURL) }
        let isBusiness = comment.identityContextType == "business"
            || comment.author?.kind == "business"
            || comment.author?.identityType == "business"
        let bizId = isBusiness ? (comment.author?.id ?? comment.userId) : nil
        return PostCommentRow(
            id: comment.id,
            authorName: name,
            authorAvatarURL: comment.author?.profilePictureURL.flatMap(URL.init(string:)),
            authorIdentity: isBusiness ? .business : mapAccountType(comment.author?.accountType),
            body: comment.comment,
            timestamp: relativeTimestamp(comment.createdAt),
            reactionCount: comment.likeCount ?? 0,
            userReacted: comment.userHasLiked ?? false,
            indentLevel: indent,
            authorUserId: comment.author?.id.isEmpty == false ? comment.author?.id : nil,
            attachmentURLs: attachments,
            isOwn: (currentUserId != nil && comment.userId == currentUserId) || comment.canDelete,
            penNameId: penNameId,
            isVerifiedBusiness: isBusiness && comment.author?.verified == true,
            businessAuthorId: bizId,
            businessAttachment: comment.attachment
        )
    }

    static let noLinksMessage = "Business replies can't have links. Attach an action instead."

    static func containsExternalURL(_ text: String) -> Bool {
        text.range(of: #"(https?://|www\.)"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    private func formatTimeAndLocality(createdAt: String, locality: String?) -> String {
        let ts = relativeTimestamp(createdAt)
        if let locality, !locality.isEmpty {
            return "\(ts) · \(locality)"
        }
        return ts
    }

    private static let fractionalISO: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    private static let plainISO = ISO8601DateFormatter()

    private static let mediumDateFormatter: DateFormatter = {
        let display = DateFormatter()
        display.dateStyle = .medium
        display.timeStyle = .none
        return display
    }()

    /// An unreadable date counts as now, as the "Just now" header shows it.
    private func postDate(_ iso: String) -> Date {
        Self.fractionalISO.date(from: iso) ?? Self.plainISO.date(from: iso) ?? Date()
    }

    private func relativeTimestamp(_ iso: String) -> String {
        let date = postDate(iso)
        let elapsed = Date().timeIntervalSince(date)
        switch elapsed {
        case ..<60: return "Just now"
        case ..<3600: return "\(Int(elapsed / 60))m ago"
        case ..<86400: return "\(Int(elapsed / 3600))h ago"
        case ..<604_800: return "\(Int(elapsed / 86400))d ago"
        default:
            return Self.mediumDateFormatter.string(from: date)
        }
    }

    private func friendlyMessage(for error: APIError) -> String {
        switch error {
        case .notFound: "We couldn't find this post."
        case .forbidden: "You don't have access to this post."
        case .transport: "Check your connection and try again."
        default: "Something went wrong. Try again."
        }
    }

    /// A post that's gone or hidden stays that way, so its error offers no Try again (as on Android).
    private func isRetryable(_ error: APIError) -> Bool {
        switch error {
        case .notFound, .forbidden: false
        default: true
        }
    }
}

// MARK: - Pin to profile

extension PulsePostDetailViewModel {
    /// "Pin to profile" / "Unpin from profile" on your own post (PRF SRV-3);
    /// nil hides it.
    var profilePinTitle: String? {
        guard isOwner, case let .loaded(content) = state else { return nil }
        return ProfilePins.shared.menuTitle(
            content.post.id,
            server: content.post.profilePinned,
            canShowOnProfile: content.post.showOnProfile != false
        )
    }

    func toggleProfilePin() async {
        guard case let .loaded(content) = state else { return }
        let toast = await ProfilePins.shared.toggle(content.post.id, server: content.post.profilePinned, client: client)
        showToast(toast.text, kind: toast.kind)
    }
}
