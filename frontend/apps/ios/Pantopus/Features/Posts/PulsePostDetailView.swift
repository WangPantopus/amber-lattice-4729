// Pulse detail uses ContentDetailShell, PostAuthorHeader, BodyReactionsBody
// and InlineReplyCTA.

import SwiftUI

// swiftlint:disable file_length

/// Pulse post detail entry point.
@MainActor
public struct PulsePostDetailView: View {
    /// A toast with a button (View on "Saved.") stays long enough to reach with VoiceOver.
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOverEnabled
    @State private var viewModel: PulsePostDetailViewModel
    @State private var showsShareSheet = false
    @State private var sendingInChat: ChatItemRef?
    @State private var shareSessionId: String?
    @State private var showsReportDialog = false
    @State private var showsDeleteConfirm = false
    @State private var commentPendingDelete: String?
    /// The October 13 page's reply being reported (its id), for the reasons dialog.
    @State private var commentPendingReport: String?
    @State private var replyMenu: PulseReplyDTO?
    @State private var replyPendingReport: PulseReplyDTO?
    @State private var isVisible = false
    @State private var showsOfferRequests = false
    @State private var showsFollowSettings = false
    @State private var showsReadScopeConfirm = false
    @State private var showsWhy = false
    @State private var privateMessage: PulsePrivateMessageDestination?
    /// A chat with a business, from the "Message for a quote" chip on its reply.
    @State private var businessChat: MomentsViewerProfile?
    @Environment(\.colorScheme) private var colorScheme
    /// The assistant, opened under the reactions about this post.
    @State private var askTopic: AIAskTopic?
    @Environment(\.scenePhase) private var scenePhase
    /// The screen that opens the photos and links of the posts under it (Today's Around you); nil on a page of its own.
    @Environment(\.postPresentationHost) private var postHost
    private let onBack: @MainActor () -> Void
    private let onOpenProfile: @MainActor (String) -> Void
    private let onEdit: @MainActor (String) -> Void
    private let onContentLoaded: @MainActor () -> Void
    /// Opens a business's page: a "Nearby Providers" row passes its
    /// *username*, a business author its id (`/business/:key` takes either).
    private let onOpenBusiness: @MainActor (String) -> Void
    /// Opens another post's page in this stack (a quote's original); nil hands the link to the router.
    private let onOpenPost: (@MainActor (String) -> Void)?
    /// Opens My posts on the Saved tab ("View" on "Saved."); nil leaves the toast without it.
    private let onOpenSaved: (@MainActor () -> Void)?

    public init(
        postId: String,
        currentUserId: String? = nil,
        viewModel: PulsePostDetailViewModel? = nil,
        onBack: @escaping @MainActor () -> Void,
        onOpenProfile: @escaping @MainActor (String) -> Void = { _ in },
        onEdit: @escaping @MainActor (String) -> Void = { _ in },
        onOpenBusiness: @escaping @MainActor (String) -> Void = { _ in },
        onOpenSaved: (@MainActor () -> Void)? = nil,
        onOpenPost: (@MainActor (String) -> Void)? = nil,
        onContentLoaded: @escaping @MainActor () -> Void = {}
    ) {
        _viewModel = State(initialValue: viewModel ?? UnsentReplies.shared.page(postId: postId, viewerId: currentUserId))
        self.onBack = onBack
        self.onOpenProfile = onOpenProfile
        self.onEdit = onEdit
        self.onOpenBusiness = onOpenBusiness
        self.onOpenPost = onOpenPost
        self.onOpenSaved = onOpenSaved
        self.onContentLoaded = onContentLoaded
    }

    public var body: some View {
        @Bindable var bindable = viewModel
        return overflowDialogs(commentReportDialog(replyDialogs(baseContent, at: .screen), at: .screen), at: .screen)
            .alert("Close this question?", isPresented: $bindable.showsCloseAskConfirm) {
                Button("Close", role: .destructive) {
                    Task { await viewModel.closeAsk() }
                }
                .accessibilityIdentifier("pulseAskCloseConfirm")
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("It leaves Pulse. You can restore it from My posts.")
            }
            .alert("Delete this post?", isPresented: $showsDeleteConfirm) {
                Button("Delete", role: .destructive) {
                    Task { await viewModel.deletePost() }
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("This can't be undone.")
            }
            .alert(
                "Delete this reply?",
                isPresented: Binding(
                    get: { commentPendingDelete != nil },
                    set: { if !$0 { commentPendingDelete = nil } }
                )
            ) {
                Button("Delete", role: .destructive) {
                    if let id = commentPendingDelete {
                        commentPendingDelete = nil
                        Task { await viewModel.deleteComment(commentId: id) }
                    }
                }
                Button("Cancel", role: .cancel) { commentPendingDelete = nil }
            }
            .sendsInChat($sendingInChat)
            // On an iPad the button that asked for it opens it (`shareDialogs`).
            .sheet(isPresented: WideLayout.isPad ? .constant(false) : $showsShareSheet) { shareSheet }
            .sheet(isPresented: $showsOfferRequests) {
                PulseOfferRequestsSheet(viewModel: viewModel)
            }
            .sheet(item: $privateMessage) { destination in
                PulsePrivateMessageSheet(destination: destination)
            }
            .momentsProfileSheet($businessChat, systemScheme: colorScheme)
            .sheet(isPresented: $showsWhy) {
                PulseWhySheet(postId: viewModel.postId, view: nil, topic: nil, areaId: nil)
            }
            .modifier(PulsePostDetailPenNameSurfaces(viewModel: viewModel))
            .askPantopus($askTopic)
            .sheet(isPresented: $showsReadScopeConfirm) {
                PulseAudiencePickerView(viewModel: viewModel)
            }
            .sheet(isPresented: $showsFollowSettings) {
                PulseFollowSettingsView(
                    postId: viewModel.postId,
                    canFollowUntilEnd: viewModel.canFollowConversationUntilEnd,
                    untilEndLabel: viewModel.conversationFollowEndLabel
                ) {
                    // Keep the replies in place; only the follow state changed.
                    _ = await viewModel.refreshConversationAfterMutation(reportFailure: false)
                }
            }
            .modifier(PulsePostDetailRepostSurfaces(viewModel: viewModel))
            // Opens out of its card in the feed; drag it down to close it back in.
            .itemZoomDestination(.post, id: viewModel.postId)
            // What opens over the page (a chat, a profile, another post) opens its own photos: a screen under it can't.
            .environment(\.postPresentationHost, nil)
    }

    private var baseContent: some View {
        ZStack(alignment: .bottom) {
            content
                .modifier(PulsePostPagePresentations(outer: postHost))
            if let toast = viewModel.toastMessage {
                let action = savedToastAction
                ToastView(message: ToastMessage(text: toast, kind: viewModel.toastKind), action: action)
                    .padding(.bottom, Spacing.s10)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .dismissToast(after: toast, minimum: action == nil ? 2.5 : (voiceOverEnabled ? 12 : 5)) {
                        viewModel.toastMessage = nil
                    }
            }
        }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityIdentifier("pulsePostDetail")
        .task { await viewModel.load() }
        .task { await viewModel.loadNearbyProviders() }
        .task { await viewModel.loadBusinessReplyOptions() }
        .refreshesAfterAssistant(postId: viewModel.postId) { await viewModel.refresh() }
        .hearsSaved { if $0.kind == "post", $0.id == viewModel.postId { viewModel.isSaved = $0.saved } }
        .onAppear {
            isVisible = true
            viewModel.screens.screenDidAppear()
        }
        .onDisappear {
            isVisible = false
            showsShareSheet = false
            viewModel.screens.screenDidDisappear()
            UnsentReplies.shared.left(viewModel)
        }
        .task(id: canPollReplies) {
            guard canPollReplies else { return }
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(60)) } catch { return }
                await viewModel.pollConversationReplies()
            }
        }
        .onChange(of: viewModel.state) { _, state in
            if !viewModel.canSharePost { showsShareSheet = false }
            switch state {
            case .loaded, .conversation: onContentLoaded()
            // Gone, or not theirs to see: opening it again at the next launch wouldn't help.
            case .error(message: _, retryable: false): onContentLoaded()
            default: break
            }
        }
        .onChange(of: viewModel.didDeletePost) { _, deleted in
            if deleted { onBack() }
        }
    }

    /// A reply's options and its report reasons: over the page on phones, from the reply's own ⋯ on a big screen.
    private func replyDialogs(_ view: some View, at place: DialogPlace) -> some View {
        view
            .confirmationDialog(
                "Reply options",
                isPresented: place.isPresented($replyMenu),
                titleVisibility: .hidden,
                presenting: replyMenu
            ) { reply in
                if let id = reply.author?.id, id == viewModel.currentUserId {
                    Button("Delete reply", role: .destructive) { commentPendingDelete = reply.id }
                } else {
                    Button("Report reply", role: .destructive) { replyPendingReport = reply }
                    if let id = reply.author?.id, !id.isEmpty {
                        Button("Mute \(reply.author?.displayName ?? "this person")") {
                            Task { await viewModel.muteConversationAuthor(id) }
                        }
                    }
                }
                Button("Cancel", role: .cancel) {}
            }
            .confirmationDialog(
                "Why are you reporting this reply?",
                isPresented: place.isPresented($replyPendingReport),
                titleVisibility: .visible,
                presenting: replyPendingReport
            ) { reply in
                ForEach(Self.reportReasons, id: \.token) { reason in
                    Button(reason.label) { Task { await viewModel.reportConversationReply(reply, reason: reason.token) } }
                }
                Button("Cancel", role: .cancel) {}
            }
    }

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case .loading:
            PulsePostPageLoading(onBack: onBack)
        case let .loaded(detail):
            loadedLayout(detail)
        case let .conversation(detail):
            PulseConversationDetailContent(
                viewModel: viewModel,
                content: detail,
                onBack: onBack,
                onOpenProfile: onOpenProfile,
                onMenu: { replyMenu = $0 },
                menuDialogs: WideLayout.mayBeBigScreen
                    ? { reply in AnyView(replyDialogs(Color.clear, at: .button(reply.id))) }
                    : nil,
                optionsDialogs: optionsDialogs,
                onOfferRequests: { showsOfferRequests = true },
                onPrivateMessage: {
                    Task {
                        let destination = await viewModel.prepareLostFoundMessage()
                        if isVisible, scenePhase == .active { privateMessage = destination }
                    }
                },
                onFollowSettings: { if isVisible, scenePhase == .active { showsFollowSettings = true } }
            )
        case let .error(message, retryable):
            if retryable {
                ErrorLayout(message: message, onBack: onBack) {
                    Task { await viewModel.refresh() }
                }
            } else {
                ErrorLayout(message: message, onBack: onBack, onRetry: nil)
            }
        }
    }
}

extension PulsePostDetailView {
    private func loadedLayout(_ detail: PulsePostDetailContent) -> some View {
        PulsePostDetailLoadedContent(
            detail: detail,
            commentsState: viewModel.commentsState,
            composerText: Binding(
                get: { viewModel.composerText },
                set: { viewModel.composerText = $0 }
            ),
            isSendingComment: viewModel.isSendingComment,
            replyingToName: viewModel.replyTarget?.authorName,
            topBarAction: overflowAction,
            topBarSecondaryAction: viewModel.canSendInChat ? shareAction : nil,
            scrollPlace: viewModel.scrollPlace,
            returnsToComposer: viewModel.returnsToComposer,
            onComposerFocusChange: { [viewModel] focused in viewModel.isComposing = focused },
            onComposerReturnPending: { [viewModel] in viewModel.composerReturnPending() },
            nearbyProviders: viewModel.nearbyProviders,
            onOpenBusiness: onOpenBusiness,
            onBack: onBack,
            onOpenProfile: onOpenProfile,
            onReactionTap: { Task { await viewModel.tapReaction() } },
            onReactionPick: { emoji in Task { await viewModel.pickReaction(emoji) } },
            onSendTap: { Task { await viewModel.sendComment() } },
            onShowMoreReplies: { viewModel.showMoreReplies() },
            onCancelReply: { viewModel.cancelReply() },
            onCommentReply: { comment in viewModel.beginReply(to: comment) },
            onCommentLike: { id in Task { await viewModel.toggleCommentLike(commentId: id) } },
            onCommentDelete: { id in commentPendingDelete = id },
            onCommentReport: { id in commentPendingReport = id },
            reportDialogs: reportDialogs,
            onRefresh: { [viewModel] in await viewModel.refresh() },
            onAsk: askAction(detail.post),
            onOpenQuotedPost: openQuotedPost,
            onOpenPenName: { id, onPost in viewModel.openPenNameCard(id, onPost: onPost) },
            onBusinessAction: openBusinessAction,
            aboveComposer: replyPostAs
        )
        // "Pulse, reinvented": what was placed on the first photo is drawn in today's viewer (off: today's screen).
        .modifier(ReinventedPostScreenCover(post: detail.post))
        .task(id: viewModel.threadReplyVoiceState) { await viewModel.loadReplyPostAs() }
    }
}

extension PulsePostDetailView {
    /// Over the reply box: Wave B verified business switcher when eligible, plus made-up-name voice chooser.
    private var replyPostAs: AnyView? {
        let hasBiz = !viewModel.businessReplyOptions.isEmpty
        let hasPen = viewModel.replyVoiceState != .ownOnly && viewModel.selectedReplyBusiness == nil
        guard hasBiz || hasPen else { return nil }
        return AnyView(
            VStack(alignment: .leading, spacing: Spacing.s2) {
                if hasBiz {
                    businessReplyBar
                }
                if hasPen {
                    switch viewModel.replyVoiceState {
                    case .free:
                        PostAsRow(
                            voice: viewModel.effectiveReplyVoice,
                            me: PenNameStore.shared.me,
                            onSelect: { viewModel.selectReplyVoice($0) },
                            idPrefix: "pulseReply"
                        )
                    case .fixedPenName:
                        if let penName = viewModel.replyPenName {
                            PostingAsBanner(penName: penName, identifier: "pulseReplyPostingAs")
                        }
                    case .ownOnly:
                        EmptyView()
                    }
                }
            }
        )
    }

    private var businessReplyBar: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Spacing.s2) {
                    businessVoicePill(title: "Personal", selected: viewModel.selectedReplyBusinessId == nil, verified: false) {
                        viewModel.selectReplyBusiness(nil)
                    }
                    ForEach(viewModel.businessReplyOptions) { option in
                        businessVoicePill(
                            title: option.name,
                            selected: viewModel.selectedReplyBusinessId == option.businessId,
                            verified: option.verified
                        ) {
                            viewModel.selectReplyBusiness(option.businessId)
                        }
                    }
                }
            }
            if let biz = viewModel.selectedReplyBusiness {
                businessReplyControls(for: biz)
            }
        }
        .accessibilityIdentifier("pulsePostDetail-businessReplyBar")
    }

    private func businessVoicePill(title: String, selected: Bool, verified: Bool, action: @escaping () -> Void) -> some View {
        // The person's own name in the app's blue, a business in its violet.
        let tint = verified ? Theme.Color.businessSolid : Theme.Color.primarySolid
        return Button(action: action) {
            HStack(spacing: 4) {
                if verified {
                    Icon(.checkCircle, size: 12, color: selected ? .white : Theme.Color.business)
                }
                Text(title)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(selected ? .white : Theme.Color.appText)
                    .lineLimit(1)
            }
            .padding(.horizontal, 10)
            .frame(height: 30)
            .background(Capsule().fill(selected ? tint : Theme.Color.appSurfaceSunken))
            .overlay(Capsule().stroke(selected ? tint : Theme.Color.appBorder, lineWidth: 1))
            .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }

    private func businessReplyControls(for biz: BusinessReplyOptionDTO) -> some View {
        let isFollowup = viewModel.replyTarget != nil
        return VStack(alignment: .leading, spacing: 6) {
            if let refusal = viewModel.businessReplyRefusal {
                Text(refusal)
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.Color.warning)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("pulsePostDetail-businessReplyNote")
            } else {
                HStack(spacing: Spacing.s2) {
                    if let basis = basisWords(biz, isFollowup: isFollowup) {
                        Text(basis)
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(Theme.Color.business)
                    }
                    Spacer(minLength: 0)
                    Text("\(viewModel.composerText.count)/600")
                        .font(.system(size: 11))
                        .foregroundStyle(viewModel.composerText.count > 600 ? Theme.Color.error : Theme.Color.appTextMuted)
                }
                businessAttachRow(for: biz)
            }
        }
    }

    private func businessAttachRow(for biz: BusinessReplyOptionDTO) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                let noneSelected = viewModel.selectedReplyAttachment == nil
                businessAttachPill("No link", selected: noneSelected) {
                    viewModel.selectedReplyAttachment = nil
                }
                let msgRef = BusinessReplyAttachmentRequest(type: "message_quote")
                businessAttachPill("Message for a quote", selected: viewModel.selectedReplyAttachment == msgRef) {
                    viewModel.selectedReplyAttachment = msgRef
                }
                let pageRef = BusinessReplyAttachmentRequest(type: "business_page")
                businessAttachPill("Business page", selected: viewModel.selectedReplyAttachment == pageRef) {
                    viewModel.selectedReplyAttachment = pageRef
                }
                ForEach(biz.attachmentChoices.catalogItems.prefix(6)) { item in
                    let ref = BusinessReplyAttachmentRequest(type: "catalog_item", id: item.id)
                    businessAttachPill(item.label, selected: viewModel.selectedReplyAttachment == ref) {
                        viewModel.selectedReplyAttachment = ref
                    }
                }
                ForEach(biz.attachmentChoices.plans.prefix(4)) { plan in
                    let ref = BusinessReplyAttachmentRequest(type: "plan", planId: plan.planId)
                    businessAttachPill(plan.title, selected: viewModel.selectedReplyAttachment == ref) {
                        viewModel.selectedReplyAttachment = ref
                    }
                }
                ForEach(biz.attachmentChoices.bookingLinks.prefix(4)) { booking in
                    let ref = BusinessReplyAttachmentRequest(type: "booking_link", eventTypeId: booking.eventTypeId)
                    businessAttachPill(booking.name, selected: viewModel.selectedReplyAttachment == ref) {
                        viewModel.selectedReplyAttachment = ref
                    }
                }
            }
        }
    }

    /// Why this business may answer here, and how many replies it has left for posts that only match its category.
    private func basisWords(_ biz: BusinessReplyOptionDTO, isFollowup: Bool) -> String? {
        if isFollowup { return nil }
        switch biz.replyBasis {
        case "organic_match": return "\(biz.weeklyReplies.remaining) of \(biz.weeklyReplies.limit) replies to matched posts left this week"
        case "mention": return "This post mentions you"
        case "place_tag": return "This post is tagged at your place"
        default: return nil
        }
    }

    private func businessAttachPill(_ title: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 11.5, weight: selected ? .semibold : .medium))
                .foregroundStyle(selected ? Theme.Color.business : Theme.Color.appTextSecondary)
                .lineLimit(1)
                .padding(.horizontal, 9)
                .frame(height: 26)
                .background(Capsule().fill(selected ? Theme.Color.businessBg : Theme.Color.appSurface))
                .overlay(Capsule().stroke(selected ? Theme.Color.business : Theme.Color.appBorder, lineWidth: 1))
                .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
    }
}

extension PulsePostDetailView {
    /// The post's ⋯: its options, why it is being reported, and the Repost chooser. Over the page on phones, from the ⋯
    /// itself on a big screen.
    private func overflowDialogs(_ view: some View, at place: DialogPlace) -> some View {
        view
            .confirmationDialog(
                "Post options",
                isPresented: place.isPresented(viewModel.showsOverflowMenu ? viewModel.postId : nil) {
                    viewModel.showsOverflowMenu = false
                },
                titleVisibility: .hidden
            ) {
                overflowOptions
            }
            .confirmationDialog(
                "Why are you reporting this post?",
                isPresented: place.isPresented(showsReportDialog ? viewModel.postId : nil) { showsReportDialog = false },
                titleVisibility: .visible
            ) {
                ForEach(Self.reportReasons, id: \.token) { reason in
                    Button(reason.label) {
                        Task { await viewModel.reportPost(reason: reason.token) }
                    }
                }
                Button("Cancel", role: .cancel) {}
            }
            .pulseRepostChooser(
                Binding(
                    get: { place.shows(viewModel.repostChooser?.id) ? viewModel.repostChooser : nil },
                    set: { shown in
                        if shown == nil, place.shows(viewModel.repostChooser?.id) { viewModel.repostChooser = nil }
                    }
                ),
                onToggle: { _ in Task { await viewModel.toggleRepost() } },
                onQuote: { _ in viewModel.beginQuote() }
            )
    }

    /// Those dialogs for the ⋯ itself; nil on phones, where the page has them.
    private var optionsDialogs: (@MainActor @Sendable () -> AnyView)? {
        guard WideLayout.mayBeBigScreen else { return nil }
        return {
            AnyView(
                overflowDialogs(Color.clear, at: .button(viewModel.postId))
                    // A conversation has no Share button: its "Share post" is one of these options.
                    .background { if viewModel.conversation != nil { shareDialogs?() } }
            )
        }
    }

    /// The share sheet as a popover from its button, on an iPad; nil where the page opens it as a sheet.
    private var shareDialogs: (@MainActor @Sendable () -> AnyView)? {
        guard WideLayout.isPad else { return nil }
        return {
            let sessionId = shareSessionId
            return AnyView(
                Color.clear.systemShareSheet(
                    isPresented: $showsShareSheet,
                    onCompleted: { Task { await viewModel.recordCompletedShare(sessionId: sessionId) } },
                    items: { viewModel.shareURL.map { [$0] } ?? [] }
                )
            )
        }
    }

    @ViewBuilder private var overflowOptions: some View {
        Button(viewModel.isSaved ? "Remove from Saved" : "Save post") {
            Task { await viewModel.toggleSave() }
        }
        if viewModel.conversation != nil {
            Button("Why am I seeing this?") { showsWhy = true }
                .accessibilityIdentifier("pulseConversationWhy")
        }
        if viewModel.conversation != nil {
            SendInChatRow(ref: ChatItemRef(kind: "post", id: viewModel.postId), sending: $sendingInChat)
            if viewModel.canShareConversation {
                Button("Share post", action: requestShare)
                    .disabled(viewModel.isPreparingShare)
            }
        } else if viewModel.canSharePost {
            // Opens the Repost chooser (contract §2).
            Button(viewModel.isReposted ? "Undo repost" : "Repost") { viewModel.openRepostChooser() }
        }
        if viewModel.isOwner {
            authorOptions
        } else {
            // Build spec §7's words on a Pulse conversation; the older post page keeps its own.
            Button(viewModel.conversation != nil ? "Report a problem" : "Report post", role: .destructive) {
                showsReportDialog = true
            }
        }
        Button("Cancel", role: .cancel) {}
    }

    /// "Report" under someone else's reply on the October 13 page: the post's reasons, for that reply. Over the page on
    /// phones, from the reply's own Report on a big screen.
    private func commentReportDialog(_ view: some View, at place: DialogPlace) -> some View {
        view.confirmationDialog(
            "Why are you reporting this reply?",
            isPresented: place.isPresented(commentPendingReport) { commentPendingReport = nil },
            titleVisibility: .visible,
            presenting: commentPendingReport
        ) { commentId in
            ForEach(Self.reportReasons, id: \.token) { reason in
                Button(reason.label) { Task { await viewModel.reportComment(commentId: commentId, reason: reason.token) } }
            }
            Button("Cancel", role: .cancel) {}
        }
    }

    /// That dialog for a reply's own Report; nil on phones, where the page has it.
    private var reportDialogs: (@MainActor (String) -> AnyView)? {
        guard WideLayout.mayBeBigScreen else { return nil }
        return { id in AnyView(commentReportDialog(Color.clear, at: .button(id))) }
    }

    /// The author's "Post options". A plan's own post opens its plan, where
    /// Change and Cancel tell everyone, instead of Edit post and Delete post
    /// (the server refuses both for a plan's post).
    @ViewBuilder
    private var authorOptions: some View {
        if viewModel.canNarrowAudience {
            Button("Who can read") { showsReadScopeConfirm = true }
                .accessibilityIdentifier("pulseConversationReadScope")
        }
        if viewModel.isPlanPost {
            Button("Open plan") { viewModel.openPlan() }
                .accessibilityIdentifier("pulsePostDetail-openPlan")
        } else {
            Button("Edit post") {
                if case let .loaded(detail) = viewModel.state {
                    onEdit(detail.post.id)
                } else if let detail = viewModel.conversation {
                    onEdit(detail.post.id)
                }
            }
        }
        if let pinTitle = viewModel.profilePinTitle {
            Button(pinTitle) { Task { await viewModel.toggleProfilePin() } }
                .accessibilityIdentifier("pulsePostProfilePin")
        }
        if viewModel.canKeepAskOpen {
            Button("Keep open 7 more days") {
                Task { await viewModel.keepAskOpen() }
            }
            .accessibilityIdentifier("pulseAskKeepOpen")
        }
        if viewModel.canCloseAsk {
            Button("Close") { viewModel.showsCloseAskConfirm = true }
                .accessibilityIdentifier("pulseAskClose")
        }
        if !viewModel.isPlanPost {
            Button("Delete post", role: .destructive) { showsDeleteConfirm = true }
        }
    }

    @ViewBuilder
    private var shareSheet: some View {
        if let url = viewModel.shareURL {
            let sessionId = shareSessionId
            SystemShareSheet(items: [url]) {
                Task { await viewModel.recordCompletedShare(sessionId: sessionId) }
            }
        }
    }

    private func requestShare() {
        Task {
            if await viewModel.authorizeShare(), isVisible, scenePhase == .active {
                shareSessionId = AuthManager.shared.sessionId
                showsShareSheet = true
            }
        }
    }

    /// Ask Pantopus about this post; nothing to ask about one a moderator took down.
    private func askAction(_ post: PostDetailDTO) -> (@MainActor () -> Void)? {
        guard !post.isRemovedByModerator else { return nil }
        let topic = AIAskTopic.post(
            id: post.id,
            title: Self.askAbout(post),
            makesPlan: PlansFlags.shared.plans && Self.isEventAhead(post)
        )
        return { askTopic = topic }
    }

    /// An event that hasn't ended: its end, else its start, is still ahead.
    /// Composers post the poster's wall clock labelled UTC, so it compares
    /// with the phone's own wall clock read the same way (`PulseEventDetails`);
    /// a plan's own post holds real moments, which compare with now.
    private static func isEventAhead(_ post: PostDetailDTO, now: Date = Date()) -> Bool {
        guard post.postType == "event" else { return false }
        guard let last = PlanTime.parse(post.eventEndDate) ?? PlanTime.parse(post.eventDate) else { return true }
        if post.isPlanPost { return last > now }
        return last > now.addingTimeInterval(TimeInterval(TimeZone.current.secondsFromGMT(for: now)))
    }

    /// "About: …" names the post by its headline, else its first words.
    private static func askAbout(_ post: PostDetailDTO) -> String {
        if let title = post.title?.trimmingCharacters(in: .whitespacesAndNewlines), !title.isEmpty { return title }
        let words = post.content.split(whereSeparator: \.isWhitespace)
        let start = words.prefix(8).joined(separator: " ")
        return words.count > 8 ? start + "\u{2026}" : (start.isEmpty ? "This post" : start)
    }

    /// "View" on "Saved.", where the host can open My posts.
    private var savedToastAction: ToastAction? {
        guard viewModel.toastOffersSaved, let onOpenSaved else { return nil }
        return ToastAction(title: "View") {
            viewModel.toastMessage = nil
            onOpenSaved()
        }
    }

    /// The chip on a business's reply: a chat with it, its plan in Plans, or its page (which lists its items).
    private func openBusinessAction(_ comment: PostCommentRow, _ attachment: PostCommentBusinessAttachmentDTO) {
        guard let businessId = attachment.businessId ?? comment.businessAuthorId else { return }
        switch attachment.type {
        case "plan":
            guard let planId = attachment.planId else { return }
            DeepLinkRouter.shared.handle(path: "/plans/\(planId)")
        // Its own people (who may delete the reply) have no chat to start with it: they see the page.
        case "message_quote" where !comment.isOwn:
            Task {
                do {
                    businessChat = try await MomentsViewerProfile.chat(
                        with: businessId,
                        name: comment.authorName,
                        initials: String(comment.authorName.split(separator: " ").prefix(2).compactMap(\.first)).uppercased(),
                        verified: comment.isVerifiedBusiness,
                        source: .pulseReply
                    )
                } catch {
                    viewModel.toastMessage = (error as? APIError)?.errorDescription ?? "Couldn't open the chat. Try again."
                }
            }
        default:
            // The page opened from the business's Pulse reply (Wave F).
            BusinessPageOpenSource.mark(.pulseReply, businessKey: businessId)
            onOpenBusiness(businessId)
        }
    }

    /// A quote's original opens on its own page, in this stack when the host can push it.
    private func openQuotedPost(_ postId: String) {
        if let onOpenPost {
            onOpenPost(postId)
        } else {
            DeepLinkRouter.shared.handle(path: "/posts/\(postId)")
        }
    }

    private var overflowAction: ContentDetailTopBarAction {
        ContentDetailTopBarAction(
            icon: .moreHorizontal,
            accessibilityLabel: "Post options",
            dialogs: optionsDialogs
        ) { Task { @MainActor in viewModel.showsOverflowMenu = true } }
    }

    private var shareAction: ContentDetailTopBarAction {
        ContentDetailTopBarAction(
            icon: .share,
            accessibilityLabel: "Share post",
            dialogs: shareDialogs,
            menu: { AnyView(shareChoices) },
            handler: {}
        )
    }

    @ViewBuilder private var shareChoices: some View {
        SendInChatRow(ref: ChatItemRef(kind: "post", id: viewModel.postId), sending: $sendingInChat)
        if viewModel.canSharePost {
            Button("Share link", systemImage: "square.and.arrow.up", action: requestShare)
        }
    }

    private var canPollReplies: Bool {
        isVisible && scenePhase == .active && !showsFollowSettings && !showsReadScopeConfirm && !showsWhy
            && !showsOfferRequests && !showsShareSheet && sendingInChat == nil && privateMessage == nil
    }

    /// `reportPostSchema` reasons (`backend/routes/posts.js:339`).
    static let reportReasons: [(token: String, label: String)] = [
        ("spam", "Spam"),
        ("harassment", "Harassment"),
        ("inappropriate", "Inappropriate content"),
        ("misinformation", "Misinformation"),
        ("safety", "Safety concern"),
        ("other", "Something else")
    ]
}

private struct ErrorLayout: View {
    let message: String
    let onBack: @MainActor () -> Void
    /// Nil when Try again can't help (the post is gone or hidden); Back stays.
    let onRetry: (@MainActor () -> Void)?
    @Environment(\.pulsePostShowsBack) private var showsBack

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Post", onBack: showsBack ? { onBack() } : nil, action: nil)
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load this post",
                subcopy: message,
                cta: onRetry == nil ? nil : EmptyState.CTA(title: "Try again") { await MainActor.run { onRetry?() } }
            )
            .frame(maxHeight: .infinity)
        }
        .background(Theme.Color.appBg)
    }
}

#Preview {
    @Previewable @State var composer = ""
    PulsePostDetailLoadedContent(
        detail: PulsePostDetailSampleData.populated,
        composerText: $composer,
        isSendingComment: false
    )
}

extension PostDetailDTO {
    /// Deal metadata uses the same existing detail line as Lost & Found.
    var dealDetailLine: String? {
        guard postType == "deal" else { return nil }
        var parts: [String] = []
        if let business = dealBusinessName?.trimmingCharacters(in: .whitespacesAndNewlines), !business.isEmpty {
            parts.append(business)
        }
        if let expiry = PlanTime.parse(dealExpiresAt) {
            let formatter = DateFormatter()
            formatter.dateStyle = .medium
            formatter.timeZone = TimeZone(secondsFromGMT: 0)
            parts.append("Expires \(formatter.string(from: expiry))")
        }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// An Event's when and where, matching the web post page.
    var eventDetails: PulseEventDetails? {
        PulseEventDetails(
            postType: postType,
            startsAt: eventDate,
            endsAt: eventEndDate,
            venue: eventVenue,
            isPlanPost: isPlanPost,
            long: true
        )
    }

    /// Lost & Found contact: `dm`, `comment`, `phone` or `phone|<digits>`.
    var lostFoundDetailLine: String? {
        guard postType == "lost_found" else { return nil }
        var parts: [String] = []
        switch lostFoundType {
        case "lost": parts.append("Lost")
        case "found": parts.append("Found")
        default: break
        }
        if let stored = lostFoundContactPref {
            let pieces = stored.split(separator: "|", maxSplits: 1).map(String.init)
            if let key = pieces.first, let pref = PulseLostFoundContactPref(rawValue: key) {
                let number = pieces.count > 1 ? pieces[1] : ""
                parts.append(pref == .phone && !number.isEmpty ? "Contact: \(pref.label) \(number)" : "Contact: \(pref.label)")
            }
        }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

private extension View {
    /// A reply or "solved" sent from Ask Pantopus about this post shows here
    /// (the action card's request signals the post's topic).
    func refreshesAfterAssistant(postId: String, perform: @escaping @MainActor () async -> Void) -> some View {
        refreshesOnStoreChange(affects: { $0.names(topic: ScreenTopic.post(postId)) }, perform: perform)
    }
}
