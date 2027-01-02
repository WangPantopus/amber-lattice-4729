//
//  ChatConversationView.swift
//  Pantopus
//
//  Chat conversation screen (T2.2). One skeleton, three counterparty
//  types (person / group / ai), three frames (populated / empty / AI
//  welcome). Optimistic send with retry, debounced markRead, cursor
//  pagination on scroll-up, socket subscriptions in the VM.
//

// swiftlint:disable file_length

import GameController
import PhotosUI
import QuickLook
import SwiftUI
import UIKit
import UniformTypeIdentifiers

// swiftlint:disable type_body_length

/// A photo message's photos for the full-screen viewer, opened at the
/// one tapped.
struct ChatPhotoViewerItem: Identifiable {
    let id = UUID()
    let items: [PostMediaItem]
    let startIndex: Int
}

/// Chat conversation screen.
public struct ChatConversationView: View {
    @State var viewModel: ChatConversationViewModel
    @State private var attachmentsPresented = false
    @State private var photosPickerSelection: [PhotosPickerItem] = []
    @State var photosPickerPresented = false
    @State var chatMediaPickerPresented = false
    @State var cameraPresented = false
    @State var documentImporterPresented = false
    @State var sendItemPresented = false
    @State var askPresented = false
    @State var upgradePromptPresented = false
    /// A15.4 — "Not now" on the upgrade-fan card hides it for the rest of
    /// this visit. There is no server-side dismissal to persist to yet.
    @State private var upgradeCardDismissed = false
    @State private var emojiPickerPresented = false
    @State private var emojiDragOffset: CGFloat = 0
    @FocusState private var composerFocused: Bool
    @State var isSelecting = false
    @State var selectedMessageIds: Set<String> = []
    @State private var bulkDeleteConfirmPresented = false
    /// Message awaiting the single-delete confirm.
    @State var pendingDeleteId: String?
    /// The assistant's "Delete conversation" awaiting its confirm.
    @State private var aiDeleteConfirmPresented = false
    /// Photos shown in the full-screen viewer.
    @State var viewerPhotos: ChatPhotoViewerItem?
    /// The location open on the map.
    @State var shownLocation: ChatLocationCard?
    /// Gates the scroll-to-top pagination trigger: armed ~0.5s after the
    /// populated frame first lays out, so the initial layout passes
    /// (which briefly report near-top geometry before the bottom anchor
    /// settles) can't fetch an older page unprompted.
    @State var isLoadOlderArmed = false
    /// True while an older-page fetch is in flight — the near-top
    /// geometry check fires continuously during a scroll, and must not
    /// stack requests.
    @State var isLoadingOlder = false
    /// Scroll metrics held by reference: they update on every scrolled
    /// frame, and a per-frame @State write would re-render the whole
    /// conversation at scroll rate.
    @State var scrollMetrics = ChatScrollMetrics()
    /// Whether the viewport is at (or within ~120pt of) the newest
    /// message. Gates stay-pinned-on-new-rows scrolling. Only flips on
    /// actual boundary crossings, so it stays a cheap @State.
    @State var isAtBottom = false
    @State var visibleReadMessageIds: Set<String> = []
    /// The thread opened at its latest message once; coming back (a pushed
    /// profile, a tab switch) keeps the reading position (Instant Screens).
    @State var hasLandedAtLatest = false
    /// Where the last screen for this view model left the reader, away from the latest message: a fold or a turn
    /// rebuilt the conversation, which goes back to that row (`returnToReadingPlace`). Read once, as the screen is
    /// made.
    @State var returnPlace: ChatReadingPlace?
    /// The composer had the keyboard as the last screen for this view model left (a fold or a turn), so this one gives
    /// it back. Read once, as the screen is made.
    @State private var returnsToComposer = false
    /// For one pass after the view model's rows changed both above and below
    /// the rows on screen, the rows the timeline shows instead: the change
    /// below only (`takeRows`). Empty otherwise.
    @State var timelineRows: [ChatTimelineRow] = []
    /// The first of the newest rows, which lay out together as one item of the
    /// lazy stack (`timelineStack`, `keepTailSplit`).
    @State var tailFirstId: String?
    /// The row a search match, a brief or the reader's place lands on (`land`): it hands its
    /// UIKit view to the timeline's place (`ChatTimelineRowProbe`).
    @State var landingTargetId: String?
    /// Keeps the rows on screen in place when rows change above them, and the
    /// latest message in view while the viewport changes height.
    @State var timelinePlace = ChatTimelinePlace()
    /// Counts the scroll views this timeline has had: a new one replaces one that came to rest with none of its rows
    /// laid out (`ChatTimelinePlace.onLostRows`).
    @State var timelineGeneration = 0
    /// Brings a conversation that was at its latest message back to its end after its width changed.
    @State var widthChange: Task<Void, Never>?
    /// Debug builds note missed frames while the thread is on screen.
    @State private var frameGapMonitor = ChatFrameGapMonitor()
    /// Photos dropped on the conversation are on their way in: Send waits for them.
    @State private var isAddingDrops = false
    @Environment(\.appSceneID) private var sceneID
    @Environment(\.scenePhase) var scenePhase
    @Environment(\.accessibilityReduceMotion) var reduceMotion
    @Environment(\.closesChatSheet) private var closesChatSheet
    /// A Nearby Plan's chat (board A4): the plan above the messages.
    @Environment(\.chatPlanContext) var planContext
    /// Opens a screen in the app from the assistant (closing the Ask sheet first).
    @Environment(\.openPantopusLink) var openPantopusLink
    /// The tabs, for the Christmas card flow in the Mail tab; nil outside them.
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    /// A Christmas card can go to this chat's person now.
    @State private var canSendCard = false
    /// Invoices and requests: the send sheet, the toast, the cards' Pay.
    var money: ChatMoneyPresenter {
        viewModel.money
    }

    /// Quotes: the quote sheet, the whole quote, the final bill.
    var quoting: ChatQuotePresenter {
        viewModel.quoting
    }

    /// "How was it?" under a paid bill.
    var reviewing: ChatReviewPresenter {
        viewModel.reviewing
    }

    @Environment(\.openMoneyInvoice) private var openMoneyInvoice
    /// Presentation mode — drives the AI chrome (avatar, welcome card,
    /// reply bubbles). Default `.dm`.
    let mode: ChatConversationMode
    /// The other person of a room of two, when the place it was opened from knows them.
    private let roomPersonUserId: String?
    private let creatorContext: ChatCreatorThreadContext?
    private let onOpenAudienceProfile: @MainActor () -> Void
    let onUseAIDraft: @MainActor (ChatAIDraftCard) -> Void
    private let onContentLoaded: @MainActor () -> Void
    let onOpenProfile: @MainActor (String) -> Void
    private let onBack: @MainActor () -> Void

    public init(
        viewModel: ChatConversationViewModel,
        mode: ChatConversationMode = .dm,
        roomPersonUserId: String? = nil,
        creatorContext: ChatCreatorThreadContext? = nil,
        onOpenAudienceProfile: @escaping @MainActor () -> Void = {},
        onUseAIDraft: @escaping @MainActor (ChatAIDraftCard) -> Void = { _ in },
        onContentLoaded: @escaping @MainActor () -> Void = {},
        onOpenProfile: @escaping @MainActor (String) -> Void = { _ in },
        onBack: @escaping @MainActor () -> Void = {}
    ) {
        _viewModel = State(initialValue: viewModel)
        _returnPlace = State(initialValue: viewModel.isReadingLatest ? nil : viewModel.readingPlace)
        _returnsToComposer = State(initialValue: viewModel.isComposing)
        self.mode = mode
        self.roomPersonUserId = roomPersonUserId
        self.creatorContext = creatorContext
        self.onOpenAudienceProfile = onOpenAudienceProfile
        self.onUseAIDraft = onUseAIDraft
        self.onContentLoaded = onContentLoaded
        self.onOpenProfile = onOpenProfile
        self.onBack = onBack
    }

    public init(
        viewModel: ChatConversationViewModel,
        mode: ChatConversationMode = .dm,
        creatorContext: ChatCreatorThreadContext? = nil,
        onBack: @escaping @MainActor () -> Void
    ) {
        self.init(
            viewModel: viewModel,
            mode: mode,
            creatorContext: creatorContext,
            onOpenAudienceProfile: {},
            onUseAIDraft: { _ in },
            onBack: onBack
        )
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            ChatConversationHeader(
                mode: mode,
                counterparty: viewModel.headerCounterparty,
                avatarURL: viewModel.counterpartyAvatarURL,
                creatorContext: resolvedCreatorContext,
                onBack: onBack,
                onOpenDetails: { viewModel.isShowingDetails = true },
                onNewAIChat: { viewModel.startNewAIConversation() },
                onDeleteAIChat: { aiDeleteConfirmPresented = true },
                isDeletingAIChat: viewModel.isDeletingAIConversation,
                onOpenProfile: headerProfileTap,
                momentsUserId: mode == .dm ? viewModel.profileUserId : nil,
                // People call as themselves, so not from a business's inbox.
                callUserId: mode == .dm && !viewModel.isBusinessReply ? viewModel.profileUserId : nil,
                groupLine: viewModel.group?.groupLine,
                onOpenGroup: openGroup
            )
            if isSelecting {
                ChatSelectionTopBar(count: selectedMessageIds.count, onCancel: exitSelection)
            }
            gigContextStrip
            if let planContext { PlanChatStrip(context: planContext) }
            // Ask on a screen: what the thread is about.
            if let topic = viewModel.aiTopic { AIAboutStrip(about: topic.about, isBusiness: topic.businessId != nil) }
            if mode == .creatorThread {
                ChatCreatorAudienceStrip(context: resolvedCreatorContext) {
                    leaveWithoutKeyboard()
                    onOpenAudienceProfile()
                }
                if let quota = resolvedCreatorContext.quota {
                    ChatCreatorQuotaMeter(quota: quota)
                    if quota.isMaxed {
                        CreatorQuotaExhaustedPill(
                            tierName: resolvedCreatorContext.fanTierName,
                            fanName: firstWord(viewModel.counterparty.displayName),
                            total: quota.total
                        )
                        if let offer = resolvedCreatorContext.upgradeOffer, !upgradeCardDismissed {
                            CreatorUpgradeFanCard(
                                fanName: firstWord(viewModel.counterparty.displayName),
                                currentTierName: resolvedCreatorContext.fanTierName,
                                offer: offer
                            ) {
                                upgradeCardDismissed = true
                            }
                        }
                    }
                }
            }
            if mode == .fanThread, let entitlement = viewModel.fanEntitlement {
                FanMembershipStripe(entitlement: entitlement) {
                    upgradePromptPresented = true
                }
            }
            if !viewModel.topics.isEmpty {
                ChatTopicStrip(
                    topics: viewModel.topics,
                    selectedTopicId: viewModel.selectedTopicId
                ) { topicId in
                    Task { await viewModel.selectTopic(topicId) }
                }
            }
            if viewModel.isViewingSearchContext || viewModel.isViewingEarlierHistory {
                HStack {
                    Text(viewModel.isViewingSearchContext ? "Showing a search match" : "Showing earlier messages")
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Spacer()
                    Button("Return to latest") {
                        hasLandedAtLatest = false
                        Task { await viewModel.returnToLatest() }
                    }
                    .pointerHighlightsWords()
                }
                .font(.footnote)
                .padding(.horizontal, Spacing.s4)
                .frame(minHeight: 44)
                .accessibilityIdentifier("chatReturnToLatest")
            }
            content
            if viewModel.isCounterpartyTyping {
                ChatTypingIndicator(
                    initials: incomingInitials ?? initials(of: viewModel.counterparty.displayName),
                    imageURL: viewModel.counterpartyAvatarURL
                )
            }
            if !viewModel.queuedAttachments.isEmpty || viewModel.isPreparingAttachments {
                AttachmentStripView(attachments: viewModel.queuedAttachments, isPreparing: viewModel.isPreparingAttachments) { id in
                    viewModel.removeQueuedAttachment(id: id)
                }
            }
            if mode == .fanThread, let entitlement = viewModel.fanEntitlement {
                FanQuotaGate(entitlement: entitlement) {
                    upgradePromptPresented = true
                }
            }
            if isSelecting {
                ChatSelectionDeleteBar(selectedCount: selectedMessageIds.count) {
                    bulkDeleteConfirmPresented = true
                }
            } else if let closed = planContext?.closedNote ?? viewModel.roomClosedNote {
                PlanChatClosedLine(text: closed)
            } else {
                actionBanner
                sendLimitBanner
                if viewModel.isBusinessReply {
                    Text("Replying as this business")
                        .font(.footnote)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .accessibilityIdentifier("chatBusinessReplyIdentity")
                }
                ChatComposerReader(viewModel: viewModel) { text, canSend in
                    ChatComposer(
                        text: text,
                        placeholder: composerPlaceholder,
                        canSend: canSend && !isCreatorQuotaLocked && !isAddingDrops,
                        // The "−1" send-cost badge is a claim about the fan's
                        // quota — only shown once the allowance is known.
                        showsSendCost: mode == .fanThread && viewModel.fanEntitlement != nil && !isFanReplyLocked,
                        isLockedAction: isFanReplyLocked || isCreatorQuotaLocked,
                        isStreaming: viewModel.isAIStreaming,
                        takesFiles: viewModel.aiBusinessId == nil,
                        onAttach: {
                            dismissComposerInput()
                            attachmentsPresented = true
                        },
                        isAttachMenuPresented: $attachmentsPresented,
                        attachActions: { attachActions },
                        onEmoji: toggleEmojiPicker,
                        isEmojiPickerPresented: emojiPickerPresented,
                        composerFocused: $composerFocused,
                        onSend: { sendOrPromptForUpgrade() },
                        onStop: { viewModel.cancelAIStream() }
                    )
                }
                if emojiPickerPresented {
                    ChatEmojiPickerSheet(
                        onPick: { viewModel.updateComposerFromField(viewModel.composerText + $0) },
                        onDismiss: dismissComposerInput,
                        dismissGesture: emojiDismissGesture
                    )
                    .frame(height: max(0, 260 - emojiDragOffset), alignment: .top)
                    .clipped()
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                }
                if isCreatorQuotaLocked {
                    CreatorQuotaLockRow(
                        tierName: resolvedCreatorContext.fanTierName,
                        fanName: firstWord(viewModel.counterparty.displayName)
                    )
                }
            }
        }
        .background(Theme.Color.appSurface)
        // Send, attach and the suggestion chips keep typing: the app-wide tap
        // that closes the keyboard (`KeyboardDismissal`) leaves this bar alone.
        .keepsKeyboardOnTap()
        // The emoji panel replaces the keyboard's space instead of stacking above it.
        .ignoresSafeArea(.keyboard, edges: emojiPickerPresented ? .bottom : [])
        .animation(reduceMotion ? nil : .easeOut(duration: 0.22), value: emojiPickerPresented)
        // A `compose` link starts the assistant's composer with the keyboard up.
        .onChange(of: viewModel.composerFocusRequest) { _, _ in composerFocused = true }
        .onChange(of: composerFocused) { _, focused in
            if focused { emojiPickerPresented = false }
            viewModel.isComposing = focused
        }
        .task { await returnToComposer() }
        .onChange(of: isSelecting) { _, selecting in
            if selecting { dismissComposerInput() }
        }
        // A chat that closes while the emoji panel is open puts it away, so it doesn't come back with the composer.
        .onChange(of: planContext?.closedNote ?? viewModel.roomClosedNote) { _, closed in
            if closed != nil { dismissComposerInput() }
        }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        // Action cards' taps and "Not now" (`AIActionCardView`). The handlers
        // hold the view-model weakly: UIKit keeps the composer's text view, and
        // the environment it was handed, after the thread closes (until another
        // field takes the keyboard), so a strong capture kept the view-model
        // and its messages alive.
        .environment(\.chatAIActions, ChatAIActionHandlers(
            run: { [weak viewModel] cardId, itemId, actionId in
                Task { await viewModel?.runAIAction(cardId: cardId, itemId: itemId, actionId: actionId) }
            },
            dismiss: { [weak viewModel] cardId in viewModel?.dismissAIAction(cardId: cardId) },
            changeAsk: { [weak viewModel] words in viewModel?.changeAsk(words) }
        ))
        .onChange(of: hasLoadedContent, initial: true) { _, loaded in
            if loaded { onContentLoaded() }
        }
        .whileShowing(
            onShow: {
                frameGapMonitor.start()
                viewModel.presentationDidAppear()
                viewModel.isInWindow(sceneID)
                readsWhatShows()
            },
            onLeave: {
                frameGapMonitor.stop()
                viewModel.presentationDidDisappear()
            },
            work: { await viewModel.load() }
        )
        .onChange(of: scenePhase) { _, phase in
            readsWhatShows()
            if phase != .active { viewModel.preserveComposerDraft() }
            if phase == .active {
                ChatPerformance.signposter.emitEvent("Foreground")
                Task { await viewModel.refresh() }
                ChatItemStore.shared.refreshShown()
            }
        }
        .fullScreenCover(isPresented: $cameraPresented) {
            SystemCameraPicker(isPresented: $cameraPresented) { image in
                handleCapturedPhoto(image)
            }
            .ignoresSafeArea()
        }
        .sheet(isPresented: $sendItemPresented) { ChatSendItemSheet(viewModel: viewModel) }
        .sheet(isPresented: $askPresented) { ChatAskSheet(viewModel: viewModel) }
        .modifier(ChatOpenings(handlers: itemHandlers, opensLinks: mode != .aiAssistant))
        .sheet(isPresented: $chatMediaPickerPresented) {
            PulseMediaPicker(limit: max(1, 5 - viewModel.queuedAttachments.count)) { results in
                // Closes at once: a long video is read while its tile waits in the composer.
                chatMediaPickerPresented = false
                if !results.isEmpty { viewModel.queuePicked { await PulseMediaPicker.load(results) } }
            }
            .interactiveDismissDisabled()
            // Pictures to choose from: page-sized on an iPad, so more of them show.
            .presentationSizingPageOnIPad()
        }
        .photosPicker(
            isPresented: $photosPickerPresented,
            selection: $photosPickerSelection,
            maxSelectionCount: 5,
            // The assistant reads photos only. `.compatible` hands over a JPEG for an
            // iPhone's HEIC photo, which neither the assistant nor Android and web can open.
            matching: mode == .aiAssistant ? PHPickerFilter.images : PHPickerFilter.any(of: [.images, .videos]),
            preferredItemEncoding: .compatible
        )
        .onChange(of: photosPickerSelection) { _, items in
            handlePickedPhotos(items)
        }
        .fileImporter(
            isPresented: $documentImporterPresented,
            // The assistant reads PDFs (photos come through Photos and Camera).
            allowedContentTypes: mode == .aiAssistant ? [.pdf] : [.item],
            allowsMultipleSelection: true
        ) { result in
            handlePickedDocuments(result)
        }
        .sheet(isPresented: $upgradePromptPresented) {
            if let entitlement = viewModel.fanEntitlement {
                FanTierUpgradePromptSheet(entitlement: entitlement)
                    .presentationDetentsFittingContentOnIPad([.medium])
            }
        }
        .modifier(ChatWindowInput(viewModel: viewModel, escape: escape, takesPhotos: takesPhotos, isAddingDrops: $isAddingDrops))
        // Over the conversation, not across it and the details beside it.
        .refreshFailureToast($viewModel.actionFailure)
        // Where the conversation has room for both (as much as a page opened beside a list needs for its panel) the
        // details open as a panel beside it, which stays readable and in use. On a big screen with less, they open at
        // the header's info button, as tall as their rows; on every phone they are the same sheet as before.
        .panelBesideOrSheet(
            isPresented: $viewModel.isShowingDetails,
            idealWidth: 360,
            popoverBelow: ListBesideDetailWidth.minimumDetailWithPanel
        ) { inPanel in
            ChatConversationDetailsSheet(
                viewModel: viewModel,
                onBlocked: {
                    // Blocked — close the drawer and pop the thread. Beside the conversation the details leave Back in
                    // use, so the person may have left the thread before the answer came: then nothing more is popped.
                    viewModel.isShowingDetails = false
                    if viewModel.isOnScreen { onBack() }
                },
                onHidden: {
                    viewModel.isShowingDetails = false
                    if viewModel.isOnScreen { onBack() }
                },
                onSendCard: sendCardAction
            )
            .modifier(DetailsSheetSizing(inPanel: inPanel))
        }
        .modifier(GroupPage(viewModel: viewModel, onOpenProfile: onOpenProfile, onLeft: onBack))
        // A one-to-one chat with a person: may a Christmas card go to them (TABCARD)?
        .task(id: "\(cardRecipientId ?? "")|\(HolidayCardDoors.shared.isOpen)") {
            guard let id = cardRecipientId else {
                canSendCard = false
                return
            }
            canSendCard = await HolidayCardDoors.shared.canSend(to: id)
        }
        .alert(bulkDeleteTitle, isPresented: $bulkDeleteConfirmPresented) {
            Button("Cancel", role: .cancel) {}
            Button("Delete", role: .destructive) {
                let ids = Array(selectedMessageIds)
                Task {
                    await viewModel.bulkDelete(ids: ids)
                    exitSelection()
                }
            }
        } message: {
            Text("Deleted messages are removed for everyone in this conversation.")
        }
        .alert(
            pendingDeleteId?.hasPrefix("client_") == true ? "Discard unsent message?" : "Delete message?",
            isPresented: Binding(
                get: { pendingDeleteId != nil },
                set: { if !$0 { pendingDeleteId = nil } }
            ),
            presenting: pendingDeleteId
        ) { messageId in
            Button("Cancel", role: .cancel) {}
            Button(messageId.hasPrefix("client_") ? "Discard" : "Delete", role: .destructive) {
                Task { await viewModel.delete(messageId: messageId) }
            }
        } message: { messageId in
            Text(messageId.hasPrefix("client_")
                ? "This stops retries. If it has already been sent, it will remain in the conversation."
                : "Deleted messages are removed for everyone in this conversation.")
        }
        .alert("Delete this conversation?", isPresented: $aiDeleteConfirmPresented) {
            Button("Cancel", role: .cancel) {}
            Button("Delete", role: .destructive) {
                Task { await viewModel.deleteAIConversations() }
            }
        } message: {
            Text(
                "Pantopus AI won\u{2019}t remember it. Any earlier chats with Pantopus AI are deleted too.\n\n"
                    + "What Pantopus remembers stays until you delete it in Settings."
            )
        }
        .fullScreenCover(item: $viewerPhotos) { photos in
            MediaViewerView(items: photos.items, startIndex: photos.startIndex, sharesItems: true)
        }
        .fullScreenCover(item: $shownLocation) { ChatLocationMapView(card: $0) }
        .quickLookPreview($viewModel.previewFileURL)
        .onReceive(NotificationCenter.default.publisher(for: ChatLocalStore.historyRetired)) { _ in
            viewerPhotos = nil
            shownLocation = nil
            viewModel.previewFileURL = nil
        }
        .modifier(ChatMoneySheets(presenter: money, chat: viewModel, onLeave: leaveWithoutKeyboard))
        .modifier(ChatReviewSheets(presenter: reviewing, target: viewModel.reviewTarget))
        .modifier(ChatQuoteSheets(presenter: quoting, chat: viewModel, openInvoice: openMoneyCard, onLeave: leaveWithoutKeyboard))
        .accessibilityIdentifier("chatConversation")
    }

    /// What the cards in this conversation do beyond opening: say where the person is, start a business's quote.
    private var itemHandlers: ChatItemHandlers {
        ChatItemHandlers(
            open: { path in
                leaveWithoutKeyboard()
                guard let rootTabs else {
                    closesChatSheet?()
                    return DeepLinkRouter.shared.handle(path: path)
                }
                guard let closesChatSheet else { return rootTabs.openFromChat(path, sheetRoomId: nil) }
                // The sheet goes; Back opens its conversation again.
                Task {
                    let roomId = try? await viewModel.ensureRoomId()
                    closesChatSheet()
                    rootTabs.openFromChat(path, sheetRoomId: roomId)
                }
            },
            place: { [weak viewModel] in await viewModel?.currentPlace() },
            sendQuote: viewModel.actingBusinessId.flatMap { businessId in
                viewModel.businessCustomer
                    .map { customer in { @MainActor in quoting.startQuote(businessId: businessId, customer: customer) } }
            },
            roomId: viewModel.itemRoomId
        )
    }

    /// A card's Pay (or the card itself, for the payer): the existing invoice pay screen.
    func openMoneyCard(_ invoiceId: String) {
        leaveWithoutKeyboard()
        if let openMoneyInvoice {
            openMoneyInvoice(invoiceId)
        } else {
            money.invoice = InvoiceSheetItem(id: invoiceId)
        }
    }

    /// Outside `body` because, inline in that long modifier chain, this title
    /// makes Xcode 26.5 give up type-checking the chain and fail the build.
    private var bulkDeleteTitle: LocalizedStringKey {
        "Delete \(selectedMessageIds.count) message\(selectedMessageIds.count == 1 ? "" : "s")?"
    }

    private func exitSelection() {
        isSelecting = false
        selectedMessageIds = []
    }

    /// A15 `.ctx-strip` — pinned gig context under the header of a
    /// gig-room thread. Tapping opens the gig detail through the same
    /// deep-link path the in-thread gig offer cards use.
    @ViewBuilder private var gigContextStrip: some View {
        if let context = viewModel.gigContext {
            Button {
                openGigDetail(gigId: context.gigId)
            } label: {
                HStack(spacing: 10) {
                    Icon(.hammer, size: 15, strokeWidth: 2.4, color: Theme.Color.appTextInverse)
                        .frame(width: 28, height: 28)
                        .background(Theme.Color.primarySolid)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
                    VStack(alignment: .leading, spacing: 1) {
                        Text(context.title)
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                            .lineLimit(1)
                        if let meta = context.meta {
                            Text(meta)
                                .font(.system(size: 10.5))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .lineLimit(1)
                        }
                    }
                    Spacer(minLength: Spacing.s0)
                    Icon(.chevronRight, size: 14, color: Theme.Color.appTextMuted)
                        .accessibilityHidden(true)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .background(Theme.Color.primary50)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .stroke(Theme.Color.primary200, lineWidth: 1)
                )
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .pointerCardHover(cornerRadius: Radii.lg)
            .padding(.horizontal, Spacing.s3)
            .padding(.top, Spacing.s2)
            .accessibilityLabel("Gig: \(context.title)")
            .accessibilityIdentifier("chatGigContextStrip")
        }
    }

    /// Dismissible banner shown when a send was rejected by the gig
    /// room's pre-bid message cap (429 `PRE_BID_LIMIT`) or refused, or the
    /// assistant's upload wouldn't take a file.
    @ViewBuilder private var sendLimitBanner: some View {
        if let notice = viewModel.sendLimitNotice {
            HStack(spacing: Spacing.s2) {
                Icon(.alertTriangle, size: 14, strokeWidth: 2.4, color: Theme.Color.warning)
                Text(notice)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s0)
                Button { viewModel.dismissSendLimitNotice() } label: {
                    Icon(.x, size: 13, strokeWidth: 2.5, color: Theme.Color.appTextSecondary)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .pointerHighlight(cornerRadius: Radii.pill)
                .accessibilityLabel("Dismiss notice")
            }
            .padding(.leading, Spacing.s3)
            .frame(minHeight: 44)
            // Into the reading column's margins too, as the message box under it.
            .background { Theme.Color.warningBg.ignoresSafeArea(edges: .horizontal).startsAtPanelEdge() }
            .overlay(alignment: .top) {
                Rectangle().fill(Theme.Color.warningLight).frame(height: 1).startsAtPanelEdge()
            }
            .accessibilityIdentifier("chatSendLimitNotice")
        }
    }

    private var resolvedCreatorContext: ChatCreatorThreadContext {
        creatorContext ?? .defaults()
    }

    /// The person of a one-to-one chat, never a group, plan, business or
    /// assistant chat: who "Send a Christmas card" would go to.
    private var cardRecipientId: String? {
        guard mode == .dm, planContext == nil, !viewModel.isBusinessReply else { return nil }
        return viewModel.profileUserId
    }

    /// The details' "Send a Christmas card": the card flow in the Mail tab with
    /// this person chosen, as "Send one back" opens it; nil while it can't go.
    private var sendCardAction: (@MainActor () -> Void)? {
        guard canSendCard, let id = cardRecipientId, let rootTabs else { return nil }
        let name = viewModel.counterparty.displayName
        return {
            leaveWithoutKeyboard()
            rootTabs.openChristmasCard(toUserId: id, toName: name)
        }
    }

    /// A person DM's header opens that person's profile, as web's does, and so does the one of a task's chat.
    private var headerProfileTap: (@MainActor () -> Void)? {
        guard mode == .dm, let userId = viewModel.profileUserId ?? roomPersonUserId else { return nil }
        let open = onOpenProfile
        return {
            leaveWithoutKeyboard()
            open(userId)
        }
    }

    private var composerPlaceholder: String {
        if mode == .aiAssistant {
            if let topic = viewModel.aiTopic, topic.businessId != nil { return "Ask about \(topic.about)…" }
            return "Ask Pantopus AI…"
        }
        if isCreatorQuotaLocked, let quota = resolvedCreatorContext.quota {
            return "Out of replies until \(quota.resetCopy.replacingOccurrences(of: "Resets ", with: ""))"
        }
        if mode == .fanThread, let entitlement = viewModel.fanEntitlement {
            let first = firstWord(viewModel.counterparty.displayName)
            if let required = entitlement.requiredReplyTier {
                return "Upgrade to \(required) to reply…"
            }
            return "Message \(first)… (uses 1 of \(entitlement.messageLimit))"
        }
        switch viewModel.counterparty {
        case let .person(name, _, _, _, _, isBusiness): return "Message \(isBusiness ? name : firstWord(name))…"
        // A group chat people started: its name's first word says little ("Message The…").
        case .group where viewModel.group != nil: return "Message the group…"
        // A business's name is said whole: its first word may be anybody's ("Message The…").
        case let .group(name, _): return "Message \(name)…"
        case .ai: return "Ask Pantopus AI…"
        }
    }

    /// Only locked once the backend has actually reported the fan's
    /// allowance. An unknown entitlement leaves the composer open rather
    /// than guessing a cap.
    private var isFanReplyLocked: Bool {
        guard mode == .fanThread, let entitlement = viewModel.fanEntitlement else { return false }
        return !entitlement.canReply
    }

    private var isCreatorQuotaLocked: Bool {
        mode == .creatorThread && (resolvedCreatorContext.quota?.isMaxed ?? false)
    }

    /// Opens a group's page. Nil for someone who left: they keep what was said, not who is in it now.
    private var openGroup: (@MainActor () -> Void)? {
        guard viewModel.group?.group?.role != nil else { return nil }
        return { viewModel.isShowingGroup = true }
    }

    /// What Esc puts away here, one thing at a time: the emoji, the messages picked, the reply or the edit (its words stay
    /// in the box), then the details beside the conversation (not while a block is on its way: only they say when it
    /// failed) or the Ask panel or sheet this is.
    private var escape: ChatEscape? {
        if emojiPickerPresented { return ChatEscape(title: "Close", whileTyping: true, perform: dismissComposerInput) }
        if isSelecting { return ChatEscape(title: "Cancel", whileTyping: true, perform: exitSelection) }
        if viewModel.replyingTo != nil || viewModel.editingMessageId != nil {
            return ChatEscape(title: "Cancel", whileTyping: true) { viewModel.cancelMessageAction() }
        }
        if viewModel.isShowingDetails, !viewModel.isBlocking {
            return ChatEscape(title: "Close") { viewModel.isShowingDetails = false }
        }
        // The group's page as a sheet hears Esc itself; beside the chat it hears it from here.
        if viewModel.isShowingGroup, let details = viewModel.groupDetails {
            return ChatEscape(title: "Close", whileTyping: details.typedName != nil) {
                if !details.stepsBack() { viewModel.isShowingGroup = false }
            }
        }
        if viewModel.aiTopic != nil { return ChatEscape(title: "Close", perform: onBack) }
        return nil
    }

    /// The composer is up and open, so a photo dropped on the conversation can go with the next message.
    private var takesPhotos: Bool {
        !isSelecting && planContext?.closedNote == nil && viewModel.roomClosedNote == nil
            && !isFanReplyLocked && !isCreatorQuotaLocked
    }

    @ViewBuilder private var actionBanner: some View {
        if let reply = viewModel.replyingTo {
            ChatComposerContextBanner(
                title: "Replying to \(reply.senderName)",
                subtitle: reply.text,
                style: .reply
            ) { viewModel.cancelMessageAction() }
        } else if viewModel.editingMessageId != nil {
            ChatComposerContextBanner(
                title: "Editing message",
                subtitle: "Make your changes, then send.",
                style: .edit
            ) { viewModel.cancelMessageAction() }
        }
    }

    private func sendOrPromptForUpgrade() {
        if isFanReplyLocked {
            upgradePromptPresented = true
            return
        }
        Task { await viewModel.send() }
    }

    private func firstWord(_ raw: String) -> String {
        raw.split(separator: " ").first.map(String.init) ?? raw
    }

    /// Camera capture → JPEG (~0.8) → the same queued-attachment path the
    /// photo picker feeds, so send/upload behavior is identical.
    private func handleCapturedPhoto(_ image: UIImage) {
        guard let data = image.jpegData(compressionQuality: 0.8) else { return }
        viewModel.queueAttachment(
            kind: .image,
            filename: "camera-\(UUID().uuidString).jpg",
            mimeType: "image/jpeg",
            data: data
        )
    }

    private func handlePickedPhotos(_ items: [PhotosPickerItem]) {
        guard !items.isEmpty else { return }
        Task {
            for item in items.prefix(5) {
                guard let data = try? await item.loadTransferable(type: Data.self) else { continue }
                // Name the file by what was handed over (a JPEG in place of a HEIC, say).
                let sniffed = ChatImageSniffer.type(of: data)
                let mimeType = sniffed?.mimeType ?? item.supportedContentTypes.first?.preferredMIMEType ?? "image/jpeg"
                let ext = sniffed?.fileExtension ?? item.supportedContentTypes.first?.preferredFilenameExtension ?? "jpg"
                await MainActor.run {
                    viewModel.queueAttachment(
                        kind: mimeType.hasPrefix("image/") ? .image : .document,
                        filename: "chat-\(UUID().uuidString).\(ext)",
                        mimeType: mimeType,
                        data: data
                    )
                }
            }
            await MainActor.run { photosPickerSelection = [] }
        }
    }

    private func handlePickedDocuments(_ result: Result<[URL], any Error>) {
        guard case let .success(urls) = result else { return }
        let generation = AuthManager.shared.requestSessionGeneration
        let isAssistant = mode == .aiAssistant
        Task {
            for url in urls.prefix(5) {
                do {
                    let document = try await Task.detached(priority: .userInitiated) {
                        try ChatMediaURL.readDocument(url, isAssistant: isAssistant)
                    }.value
                    guard !Task.isCancelled, AuthManager.shared.requestSessionGeneration == generation else { return }
                    if isAssistant {
                        viewModel.queueAIDocument(filename: document.filename, data: document.data)
                    } else {
                        viewModel.queueAttachment(
                            kind: document.mimeType.hasPrefix("image/") ? .image : .document,
                            filename: document.filename,
                            mimeType: document.mimeType,
                            data: document.data
                        )
                    }
                } catch {
                    guard AuthManager.shared.requestSessionGeneration == generation else { return }
                    viewModel.actionFailure = (error as? ChatLocalStorageError)?.localizedDescription
                        ?? "Couldn't open this file. Try choosing it again."
                }
            }
        }
    }

    func openGigDetail(gigId: String) {
        guard let url = URL(string: "pantopus://gigs/\(gigId)") else { return }
        leaveWithoutKeyboard()
        DeepLinkRouter.shared.handle(url: url)
    }

    func openListingDetail(listingId: String) {
        guard let url = URL(string: "pantopus://listings/\(listingId)") else { return }
        leaveWithoutKeyboard()
        DeepLinkRouter.shared.handle(url: url)
    }

    var incomingInitials: String? {
        guard mode == .dm else { return nil }
        switch viewModel.counterparty {
        case let .person(_, initials, _, _, _, _): return initials
        case let .group(name, _): return initials(of: name)
        case .ai: return nil
        }
    }

    /// The thread between the header and the composer. With the keyboard up,
    /// dragging the thread down pulls the keyboard away with the finger (as in
    /// Messages) and a tap on the thread puts it away, so the whole
    /// conversation shows again. Buttons and links in the thread keep their
    /// own taps: a tap there does what it did before, keyboard and all.
    var content: some View {
        Group {
            switch viewModel.state {
            case .loading: loadingFrame
            case .empty: emptyFrame
            case let .loaded(rows): populatedFrame(rows)
            case let .error(message): errorFrame(message)
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .contentShape(Rectangle())
        .onTapGesture(perform: dismissComposerInput)
        .simultaneousGesture(emojiDismissGesture)
        // The thread handles the keyboard itself (above), so the app-wide
        // closing tap leaves its buttons as they were.
        .keepsKeyboardOnTap()
    }

    private func toggleEmojiPicker() {
        if emojiPickerPresented {
            emojiPickerPresented = false
            composerFocused = true
        } else {
            composerFocused = false
            emojiDragOffset = 0
            emojiPickerPresented = true
        }
    }

    private func dismissComposerInput() {
        composerFocused = false
        emojiPickerPresented = false
        emojiDragOffset = 0
    }

    /// Leaving the thread for another screen (a profile, a draft, a gig or a listing) puts the keyboard away first.
    /// Raised again as the thread slides back in after Back, it hid the composer behind it; and coming back isn't a
    /// fold or a turn, so the composer doesn't take it back either (`returnToComposer`).
    func leaveWithoutKeyboard() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        viewModel.isComposing = false
    }

    /// A fold or a turn rebuilt the screen while the composer had the keyboard: it gets it back, once the composer is
    /// in the window.
    private func returnToComposer() async {
        guard returnsToComposer else { return }
        returnsToComposer = false
        for delayMs: UInt64 in [80, 250] {
            try? await Task.sleep(nanoseconds: delayMs * 1_000_000)
            guard !Task.isCancelled, !composerFocused else { break }
            composerFocused = true
        }
        // The Duo opened or folded with the keyboard up: a screen made meanwhile may never hear of it and leave its composer
        // underneath. Put away and called again, the keyboard is known to it.
        guard WideLayout.mayBeBigScreen else { return }
        try? await Task.sleep(for: .milliseconds(700))
        guard !Task.isCancelled, composerFocused, FirstResponder.isUnderKeyboard else { return }
        composerFocused = false
        try? await Task.sleep(for: .milliseconds(150))
        composerFocused = true
    }

    private var emojiDismissGesture: some Gesture {
        DragGesture(minimumDistance: 12)
            .onChanged { value in
                guard emojiPickerPresented, value.translation.height > abs(value.translation.width) else { return }
                emojiDragOffset = max(0, value.translation.height)
            }
            .onEnded { value in
                guard emojiPickerPresented else {
                    // Empty conversations have no scroll view to dismiss the keyboard.
                    if value.translation.height > 50, value.translation.height > abs(value.translation.width) {
                        composerFocused = false
                    }
                    return
                }
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.22)) {
                    if value.translation.height > abs(value.translation.width),
                       value.translation.height > 50 || value.predictedEndTranslation.height > 100 {
                        dismissComposerInput()
                    }
                    emojiDragOffset = 0
                }
            }
    }

    // MARK: - Frames

    private var loadingFrame: some View {
        // Alternating left/right pseudo-bubble shimmers approximate the
        // populated chat geometry so the loading state doesn't reflow when
        // messages arrive.
        VStack(spacing: Spacing.s3) {
            ForEach(0..<6, id: \.self) { index in
                HStack {
                    if index.isMultiple(of: 2) { Spacer(minLength: Spacing.s8) }
                    Shimmer(
                        width: index.isMultiple(of: 2) ? 220 : 180,
                        height: index.isMultiple(of: 3) ? 60 : 40,
                        cornerRadius: Radii.xl
                    )
                    if !index.isMultiple(of: 2) { Spacer(minLength: Spacing.s8) }
                }
            }
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading conversation")
        .accessibilityIdentifier("chatConversationLoading")
    }

    @ViewBuilder private var emptyFrame: some View {
        if mode == .aiAssistant {
            aiWelcomeFrame
        } else if mode == .fanThread {
            fanEmptyFrame
        } else {
            switch viewModel.counterparty {
            case .ai:
                aiWelcomeFrame
            case let .person(name, initials, locality, verified, _, isBusiness):
                personEmptyFrame(
                    name: name,
                    called: isBusiness ? name : nil,
                    initials: initials,
                    locality: locality,
                    verified: verified,
                    imageURL: viewModel.counterpartyAvatarURL
                )
            case let .group(name, _):
                personEmptyFrame(name: name, called: name, initials: initials(of: name), locality: nil, verified: false)
            }
        }
    }

    /// A15 / A15.2 `.empty` — 88pt avatar, "Say hi", trust pill, then
    /// full-width suggestion cards that fill the composer when tapped.
    /// The A15.2 person preview card (rating · jobs done · reply time ·
    /// mutual neighbors) is design-only for now — it needs profile-stats
    /// data the thread doesn't load today.
    private func personEmptyFrame(
        name: String,
        // What the sentence calls them: a person by their first name unless this says otherwise.
        called: String? = nil,
        initials: String,
        locality: String?,
        verified: Bool,
        imageURL: URL? = nil
    ) -> some View {
        VStack(spacing: Spacing.s0) {
            Spacer()
            ChatPersonAvatar(initials: initials, verified: verified, online: false, size: 88, imageURL: imageURL)
            Text("Say hi")
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .padding(.top, 16)
            Text(
                locality.map { "This is the start of your conversation with \(called ?? firstWord(name)) from \($0)." }
                    ?? "This is the start of your conversation with \(called ?? firstWord(name))."
            )
            .font(.system(size: 13))
            .lineSpacing(5)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.center)
            .padding(.top, 6)
            emptyTrustPill
                .padding(.top, 10)
            suggestionCards
                .padding(.top, 18)
            Spacer()
        }
        .padding(.horizontal, 28)
        // Half folded, beside the fold rather than across it.
        .centeredClearOfFold()
        .accessibilityIdentifier("chatConversationEmpty")
    }

    /// A15.5 empty fan thread. The design's "Auto-welcome · free" card is
    /// intentionally absent: personas have no welcome-message field on the
    /// wire (`backend/routes/personaDms.js` / `serializeMembershipForFan`),
    /// and the design's literal fixture ("Welcome to the Diary, Maria." —
    /// "— Wynn") would ship one creator's name to every fan.
    private var fanEmptyFrame: some View {
        ScrollView {
            VStack(spacing: 18) {
                VStack(spacing: Spacing.s3) {
                    Text("Start a conversation")
                        .font(.system(size: 20, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    Text(fanEmptyBody)
                        .font(.system(size: 12.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 280)
                    if let entitlement = viewModel.fanEntitlement {
                        FanQuotaHero(entitlement: entitlement)
                    }
                    FanOpeners { label in
                        viewModel.composerText = label
                    }
                }
                .frame(maxWidth: .infinity)
                .padding(.top, Spacing.s2)
            }
            .padding(.horizontal, 14)
            .padding(.top, 14)
            .padding(.bottom, Spacing.s4)
        }
        .accessibilityIdentifier("chatConversationFanEmpty")
    }

    private var fanEmptyBody: String {
        let name = firstWord(viewModel.counterparty.displayName)
        guard let tier = viewModel.fanEntitlement?.currentTier else {
            return "You can message \(name) directly."
        }
        return "You can message \(name) directly. Each send uses one of your monthly \(tier) replies."
    }

    /// A15 `.empty .sug` — full-width white suggestion cards. Tapping one
    /// fills the composer (the prior quick-chip behavior, restyled).
    private var suggestionCards: some View {
        VStack(spacing: Spacing.s2) {
            ForEach(viewModel.emptyChips) { chip in
                Button {
                    viewModel.composerText = chip.opening ?? chip.label
                } label: {
                    HStack(spacing: Spacing.s2) {
                        Text(chip.label)
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.Color.appText)
                            .multilineTextAlignment(.leading)
                        Spacer(minLength: Spacing.s2)
                        Icon(.arrowUpRight, size: 14, color: Theme.Color.appTextMuted)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .background(Theme.Color.appSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .shadow(color: .black.opacity(0.04), radius: 1.5, y: 1)
                }
                .buttonStyle(.plain)
                .pointerLift(cornerRadius: 14)
                .accessibilityIdentifier("chatQuickChip_\(chip.id)")
            }
        }
    }

    /// A15 `.empty .trust` pill. It doesn't claim either side is verified:
    /// the thread doesn't know the viewer's own verification.
    private var emptyTrustPill: some View {
        HStack(spacing: 5) {
            Icon(.shieldCheck, size: 11, strokeWidth: 2.5, color: Theme.Color.success)
            Text("Private conversation")
                .font(.system(size: 11))
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 4)
        .background(Theme.Color.appSurface)
        .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
        .clipShape(Capsule())
    }
}

extension ChatConversationView {
    // MARK: - Populated + error

    /// Stable id for the timeline's bottom sentinel — the target of every
    /// land-at-latest / stay-pinned scroll.
    static let bottomAnchorId = "chat_bottom_anchor"
    /// Named coordinate space of the conversation ScrollView — the frame
    /// of the content in this space drives the near-top pagination
    /// trigger and the at-bottom tracking.
    private var hasLoadedContent: Bool {
        switch viewModel.state {
        case .loaded, .empty: true
        case .loading, .error: false
        }
    }

    static let scrollSpaceName = "chatConversationScroll"

    // MARK: - Rows joining

    /// The next older page is fetched this many screens before the top of the
    /// loaded history, so that it has usually joined by the time the reader
    /// gets there and a fling up runs on through it.
    static let screensBeforeOlderPage: CGFloat = 2

    /// At least this many of the newest rows lay out together, as one item of
    /// the lazy stack: more than a screen of them, so the timeline at its
    /// latest message shows rows that have laid out.
    static let laidOutTailRows = 30

    private func errorFrame(_ message: String) -> some View {
        VStack(spacing: Spacing.s3) {
            Spacer()
            Icon(.alertCircle, size: 40, color: Theme.Color.error)
            Text("Couldn't load this conversation")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(message)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            Button { Task { await viewModel.refresh(retryRoomSubscriptions: true) } } label: {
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
            Spacer()
        }
        .padding(.horizontal, Spacing.s6)
        // Half folded, Try again beside the fold rather than on it.
        .centeredClearOfFold()
        .accessibilityIdentifier("chatConversationError")
    }

    private func initials(of name: String) -> String {
        let parts = name.split(separator: " ").prefix(2)
        return parts.compactMap { $0.first.map(String.init) }.joined().uppercased()
    }
}
