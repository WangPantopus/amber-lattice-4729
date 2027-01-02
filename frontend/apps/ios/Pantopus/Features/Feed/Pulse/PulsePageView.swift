//
//  PulsePageView.swift
//  Pantopus
//
//  The Pulse page (Pulse S6; build spec §3, wireframes 1 and 4 of
//  `docs/product/pulse-screens/`): "Pulse" and its area, the Nearby and
//  Following views, the topic chips, the quiet-state card, the groups under
//  their headers, "↑ N new conversations", and the end ("You're caught up",
//  "Show earlier"). Nothing loads by itself. The header scrolls with the
//  posts, so large text never leaves them a sliver of the screen. Every
//  text uses the Pulse scalable type. Same page as Android
//  (`PulsePageScreen.kt`).
//

import SwiftUI

public struct PulsePageView: View {
    @Environment(\.scenePhase) private var scenePhase
    @State private var viewModel: PulsePageViewModel
    @State private var menuCardId: String?
    @State private var reportingCardId: String?
    @State private var deletingCardId: String?
    @State private var mutingCardId: String?
    @State private var whyCardId: String?
    @State private var showsPreferences = false
    @State private var showsAreas = false
    @State private var viewportHeight: CGFloat = 0
    @State private var endVisibleForRead: Date?
    private let isActive: Bool
    private let onOpenPost: @MainActor (String) -> Void
    private let onCompose: @MainActor () -> Void
    private let onEdit: @MainActor (String) -> Void
    private let topMenu: FeedTopMenu?
    private let quietCard: AnyView?
    private let onRefresh: (@MainActor () async -> Void)?

    private static let topID = "pulsePageTop"

    public init(
        onOpenPost: @escaping @MainActor (String) -> Void,
        onCompose: @escaping @MainActor () -> Void,
        onEdit: @escaping @MainActor (String) -> Void,
        topMenu: FeedTopMenu? = nil,
        quietCard: AnyView? = nil,
        onRefresh: (@MainActor () async -> Void)? = nil,
        isActive: Bool = true
    ) {
        _viewModel = State(initialValue: PulsePageViewModel())
        self.onOpenPost = onOpenPost
        self.onCompose = onCompose
        self.onEdit = onEdit
        self.topMenu = topMenu
        self.quietCard = quietCard
        self.onRefresh = onRefresh
        self.isActive = isActive
    }

    public var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: Spacing.s3) {
                    PulsePageHeader(
                        areaName: viewModel.areaName,
                        topMenu: topMenu,
                        onOpenPreferences: { showsPreferences = true },
                        onOpenAreas: { showsAreas = true }
                    )
                    .id(Self.topID)
                    PulsePageModePicker(selected: viewModel.mode) { mode in
                        Task { await viewModel.selectMode(mode) }
                    }
                    PulseTopicChipRow(activeTopic: viewModel.activeTopic) { topic in
                        Task { await viewModel.selectTopic(topic) }
                    }
                    stateBody
                }
                // The end of the page scrolls clear of the compose button.
                .padding(.bottom, Spacing.s16 + Spacing.s5)
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { viewportHeight = $0 }
            .background(Theme.Color.appBg)
            .refreshable {
                await viewModel.refresh()
                await onRefresh?()
            }
            .overlay(alignment: .top) {
                if viewModel.newCount > 0 {
                    NewItemsPill(
                        text: Self.newConversationsText(viewModel.newCount),
                        direction: .up,
                        identifier: "pulseNewConversations"
                    ) {
                        withAnimation(.easeOut(duration: 0.2)) { proxy.scrollTo(Self.topID, anchor: .top) }
                        Task { await viewModel.refresh() }
                    }
                    .padding(.top, Spacing.s2)
                    .transition(.move(edge: .top).combined(with: .opacity))
                }
            }
        }
        .overlay(alignment: .bottomTrailing) {
            FeedComposeFAB(action: onCompose)
                .padding(Spacing.s4)
        }
        .overlay(alignment: .bottom) { toast }
        .animation(.easeOut(duration: 0.2), value: viewModel.newCount > 0)
        .accessibilityIdentifier("pulsePage")
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task(id: pageIsActive) {
            guard pageIsActive else { return }
            await viewModel.load()
            await pollNewConversations()
        }
        .task(id: visibleEndRead) {
            guard visibleEndRead != nil else { return }
            await viewModel.endShown()
        }
        .alert("Close this question?", isPresented: closingAsk) {
            Button("Close", role: .destructive) {
                guard let id = viewModel.closingAskCardId else { return }
                viewModel.closingAskCardId = nil
                Task { await viewModel.closeAsk(cardId: id) }
            }
            .accessibilityIdentifier("pulseAskCloseConfirm")
            Button("Cancel", role: .cancel) { viewModel.closingAskCardId = nil }
        } message: {
            Text("It leaves Pulse. You can restore it from My posts.")
        }
        .sheet(isPresented: $showsPreferences) {
            FeedPreferencesSheet(
                onClose: { showsPreferences = false },
                onPrefsChanged: { Task { await viewModel.refresh() } }
            )
            .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
        }
        .sheet(isPresented: presenting($whyCardId)) {
            if let id = whyCardId {
                PulseWhySheet(
                    postId: id,
                    view: viewModel.mode.rawValue,
                    topic: viewModel.activeTopic?.queryValue,
                    areaId: viewModel.selectedAreaId
                )
            }
        }
        .sheet(isPresented: $showsAreas) {
            PulseAreaPickerView(selectedAreaId: viewModel.displayedAreaId) { area in
                Task { await viewModel.selectArea(area) }
            }
        }
    }

    // MARK: - States

    @ViewBuilder private var stateBody: some View {
        switch viewModel.state {
        case .loading:
            VStack(spacing: Spacing.s3) {
                ForEach(0..<3, id: \.self) { _ in FeedSkeletonCard() }
            }
            .padding(.horizontal, Spacing.s4)
            .accessibilityIdentifier("pulsePageLoading")
        case let .error(message):
            PulsePageErrorCard(message: message) {
                Task { await viewModel.refresh() }
            }
        case let .loaded(content):
            if let notice = viewModel.refreshNotice {
                RefreshNotice(text: notice) { Task { await viewModel.refresh() } }
            }
            if content.quietCard != nil, let quietCard {
                quietCard.padding(.horizontal, Spacing.s4)
            }
            if content.isEmpty {
                PulsePageQuietDay(
                    areaName: content.areaName,
                    following: viewModel.mode == .following,
                    topic: viewModel.activeTopic,
                    onCompose: onCompose
                ) {
                    Task { await viewModel.selectTopic(nil) }
                }
            }
            ForEach(content.groups) { group in
                groupSection(group)
            }
            PulsePageEndCard(
                content: content,
                showsEarlierButton: viewModel.earlierPhase == .idle && content.end.canShowEarlier
            ) {
                Task { await viewModel.showEarlier() }
            }
            .onGeometryChange(for: Date?.self) { proxy in
                let middle = proxy.frame(in: .scrollView).midY
                return viewportHeight > 0 && middle >= 0 && middle <= viewportHeight ? content.readAt : nil
            } action: { endVisibleForRead = $0 }
            .onDisappear { endVisibleForRead = nil }
            if let earlier = viewModel.earlierGroup {
                groupSection(earlier)
            }
            PulsePageEarlierFooter(phase: viewModel.earlierPhase) {
                Task { await viewModel.showEarlier() }
            }
        }
    }

    private func groupSection(_ group: PulsePageGroup) -> some View {
        Section {
            ForEach(group.cards) { card in
                PulsePageCardView(
                    card: card,
                    isPending: viewModel.pending.contains(card.id),
                    onOpen: { onOpenPost(card.id) },
                    onAction: {
                        Task {
                            // Going and Seen it toggle here; the others live in the conversation.
                            let handled = await viewModel.tapAction(cardId: card.id)
                            if !handled { onOpenPost(card.id) }
                        }
                    },
                    onMenu: { menuCardId = card.id },
                    menuDialogs: AnyView(cardDialogs(for: card))
                )
                .padding(.horizontal, Spacing.s4)
            }
        } header: {
            if !group.title.isEmpty {
                Text(group.title)
                    .pulseFont(.overline)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.horizontal, Spacing.s4)
                    .padding(.vertical, Spacing.s2)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.Color.appSurfaceSunken)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("pulseGroup_\(group.key)")
            }
        }
    }

    // MARK: - Helpers

    @ViewBuilder private var toast: some View {
        if let text = viewModel.toastMessage {
            ToastView(message: ToastMessage(text: text, kind: viewModel.toastKind))
                .padding(.bottom, Spacing.s16 + Spacing.s5)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .dismissToast(after: text, minimum: 2.5) {
                    viewModel.toastMessage = nil
                }
        }
    }

    private var pageIsActive: Bool {
        isActive && scenePhase == .active && !showsPreferences && !showsAreas && whyCardId == nil
    }

    private var visibleEndRead: Date? {
        guard pageIsActive, case let .loaded(content) = viewModel.state,
              content.end.caughtUp, endVisibleForRead == content.readAt else { return nil }
        return content.readAt
    }

    /// Poll only while this tab's root is visible and the app is active.
    private func pollNewConversations() async {
        while !Task.isCancelled {
            try? await Task.sleep(nanoseconds: 60_000_000_000)
            guard !Task.isCancelled else { return }
            await viewModel.pollNewCount()
            if visibleEndRead != nil, !Task.isCancelled { await viewModel.endShown() }
        }
    }

    private func presenting(_ id: Binding<String?>) -> Binding<Bool> {
        Binding(get: { id.wrappedValue != nil }, set: { if !$0 { id.wrappedValue = nil } })
    }

    private var closingAsk: Binding<Bool> {
        Binding(
            get: { viewModel.closingAskCardId != nil },
            set: { if !$0 { viewModel.closingAskCardId = nil } }
        )
    }

    /// "1 new conversation", "3 new conversations".
    static func newConversationsText(_ count: Int) -> String {
        count == 1 ? "1 new conversation" : "\(count) new conversations"
    }
}

// MARK: - The card's "…"

private extension PulsePageView {
    @ViewBuilder
    func cardDialogs(for card: PulsePageCard) -> some View {
        let place = DialogPlace.button(card.id)
        Color.clear
            .confirmationDialog(
                "Post options",
                isPresented: place.isPresented(menuCardId) { menuCardId = nil },
                titleVisibility: .hidden
            ) {
                cardMenu
            }
            .confirmationDialog(
                "Report this post?",
                isPresented: place.isPresented(reportingCardId) { reportingCardId = nil },
                titleVisibility: .visible
            ) {
                ForEach(pulseReportReasons, id: \.key) { reason in
                    Button(reason.label) {
                        guard let id = reportingCardId else { return }
                        reportingCardId = nil
                        Task { await viewModel.reportPost(cardId: id, reason: reason.key) }
                    }
                    .accessibilityIdentifier("pulsePageReportReason_\(reason.key)")
                }
                Button("Cancel", role: .cancel) { reportingCardId = nil }
            } message: {
                Text("Reports are reviewed by the Pantopus team. The author isn't told who reported.")
            }
            .confirmationDialog(
                "Delete post?",
                isPresented: place.isPresented(deletingCardId) { deletingCardId = nil },
                titleVisibility: .visible
            ) {
                Button("Delete", role: .destructive) {
                    guard let id = deletingCardId else { return }
                    deletingCardId = nil
                    Task { await viewModel.deletePost(cardId: id) }
                }
                .accessibilityIdentifier("pulsePageDeleteConfirm")
                Button("Cancel", role: .cancel) { deletingCardId = nil }
            } message: {
                Text("This will permanently remove your post.")
            }
            .confirmationDialog(
                muteTitle,
                isPresented: place.isPresented(mutingCardId) { mutingCardId = nil },
                titleVisibility: .visible
            ) {
                Button("Mute", role: .destructive) {
                    guard let id = mutingCardId else { return }
                    mutingCardId = nil
                    Task { await viewModel.muteAuthor(cardId: id) }
                }
                .accessibilityIdentifier("pulsePageMuteConfirm")
                Button("Cancel", role: .cancel) { mutingCardId = nil }
            } message: {
                Text("You won't see their posts in any feed. You can undo this from their profile.")
            }
    }

    @ViewBuilder var cardMenu: some View {
        if let id = menuCardId, let card = viewModel.card(id) {
            if let saved = card.saved {
                Button(saved ? "Remove from Saved" : "Save post") {
                    menuCardId = nil
                    Task { await viewModel.toggleSave(cardId: id) }
                }
                .accessibilityIdentifier("pulsePageMenuSave")
            }
            Button("Why am I seeing this?") {
                menuCardId = nil
                whyCardId = id
            }
            .accessibilityIdentifier("pulsePageMenuWhy")
            if !card.isAuthor, !card.following {
                Button("Follow this conversation") {
                    menuCardId = nil
                    Task { await viewModel.followConversation(cardId: id) }
                }
                .accessibilityIdentifier("pulsePageMenuFollow")
            }
            if card.topic != nil, card.areaId != nil {
                Button("See more of this topic") {
                    menuCardId = nil
                    Task { await viewModel.followTopic(cardId: id) }
                }
                .accessibilityIdentifier("pulsePageMenuSeeMoreTopic")
            }
            if card.isAuthor {
                if card.canKeepOpen {
                    Button("Keep open 7 more days") {
                        menuCardId = nil
                        Task { await viewModel.keepAskOpen(cardId: id) }
                    }
                    .accessibilityIdentifier("pulseAskKeepOpen")
                }
                if card.isOpenAsk {
                    Button("Close") {
                        menuCardId = nil
                        viewModel.closingAskCardId = id
                    }
                    .accessibilityIdentifier("pulseAskClose")
                }
                Button("Edit post") {
                    menuCardId = nil
                    onEdit(id)
                }
                .accessibilityIdentifier("pulsePageMenuEdit")
                Button("Delete post", role: .destructive) {
                    menuCardId = nil
                    deletingCardId = id
                }
                .accessibilityIdentifier("pulsePageMenuDelete")
            } else {
                if card.topic != nil, card.areaId != nil {
                    Button("Mute this topic in this area") {
                        menuCardId = nil
                        Task { await viewModel.muteTopic(cardId: id) }
                    }
                    .accessibilityIdentifier("pulsePageMenuMuteTopic")
                }
                Button("Hide post") {
                    menuCardId = nil
                    Task { await viewModel.hidePost(cardId: id) }
                }
                .accessibilityIdentifier("pulsePageMenuHide")
                if card.authorId != nil {
                    Button("Mute this person") {
                        menuCardId = nil
                        mutingCardId = id
                    }
                    .accessibilityIdentifier("pulsePageMenuMuteAuthor")
                }
                Button("Report a problem", role: .destructive) {
                    menuCardId = nil
                    reportingCardId = id
                }
                .accessibilityIdentifier("pulsePageMenuReport")
            }
            Button("Cancel", role: .cancel) { menuCardId = nil }
        }
    }

    var muteTitle: String {
        let name = mutingCardId.flatMap { viewModel.card($0)?.authorName } ?? "this author"
        return "Mute \(name)?"
    }
}
