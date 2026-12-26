//
//  FeedPostDialogs.swift
//  Pantopus
//
//  A Pulse card's ⋯ menu and the questions it leads to: the report reasons, "Delete post?" and "Mute …?". Each card's ⋯
//  shows its own, so they point at the post they are about (`DialogPlace`). Split out of `FeedPostActionSurfaces`, and
//  with it the share list its "Share…" opens.
//

import SwiftUI

@MainActor
struct FeedPostDialogs: ViewModifier {
    let viewModel: PulseFeedViewModel
    @Binding var shareTarget: FeedShareTarget?
    /// The card these dialogs hang on.
    let row: PulsePostCardContent
    @State private var sendingInChat: ChatItemRef?

    private var place: DialogPlace {
        .button(row.id)
    }

    func body(content: Content) -> some View {
        content
            .sendsInChat($sendingInChat)
            .confirmationDialog(
                "Post options",
                isPresented: place.isPresented(viewModel.overflowPostId) { viewModel.overflowPostId = nil },
                titleVisibility: .visible
            ) {
                overflowMenu
            }
            .confirmationDialog(
                "Report this post?",
                isPresented: place.isPresented(viewModel.reportingPostId) { viewModel.reportingPostId = nil },
                titleVisibility: .visible
            ) {
                ForEach(pulseReportReasons, id: \.key) { reason in
                    Button(reason.label) {
                        guard let id = viewModel.reportingPostId else { return }
                        viewModel.reportingPostId = nil
                        run { await viewModel.reportPost(postId: id, reason: reason.key) }
                    }
                    .accessibilityIdentifier("pulseFeedReportReason_\(reason.key)")
                }
                Button("Cancel", role: .cancel) { viewModel.reportingPostId = nil }
            } message: {
                Text("Reports are reviewed by the Pantopus team. The author isn't told who reported.")
            }
            .confirmationDialog(
                "Delete post?",
                isPresented: place.isPresented(viewModel.deletingPostId) { viewModel.deletingPostId = nil },
                titleVisibility: .visible
            ) {
                Button("Delete", role: .destructive) {
                    guard let id = viewModel.deletingPostId else { return }
                    viewModel.deletingPostId = nil
                    run { await viewModel.deletePost(postId: id) }
                }
                .accessibilityIdentifier("pulseFeedDeleteConfirm")
                Button("Cancel", role: .cancel) { viewModel.deletingPostId = nil }
            } message: {
                Text("This will permanently remove your post.")
            }
            .confirmationDialog(
                muteTitle,
                isPresented: place.isPresented(viewModel.mutingPostId) { viewModel.mutingPostId = nil },
                titleVisibility: .visible
            ) {
                Button("Mute", role: .destructive) {
                    guard let id = viewModel.mutingPostId else { return }
                    viewModel.mutingPostId = nil
                    run { await viewModel.muteAuthor(postId: id) }
                }
                .accessibilityIdentifier("pulseFeedMuteConfirm")
                Button("Cancel", role: .cancel) { viewModel.mutingPostId = nil }
            } message: {
                Text("You won't see their posts in any feed. You can undo this in Settings → Blocked users.")
            }
    }

    @ViewBuilder private var overflowMenu: some View {
        if viewModel.overflowPostId == row.id {
            let actions = row.actions
            if actions.canOpenPlan {
                Button("Open plan") {
                    dismissOverflow()
                    viewModel.openPlan(postId: row.id)
                }
                .accessibilityIdentifier("pulseFeedOverflowOpenPlan")
            }
            Button(actions.isSaved ? "Remove from Saved" : "Save post") {
                dismissOverflow()
                run { await viewModel.toggleSave(postId: row.id) }
            }
            .accessibilityIdentifier("pulseFeedOverflowSave")
            // One item, which opens the Repost chooser (contract §2).
            if row.canRepost {
                Button(actions.isReposted ? "Undo repost" : "Repost") {
                    dismissOverflow()
                    viewModel.openRepostChooser(postId: row.id)
                }
                .accessibilityIdentifier("pulseFeedOverflowRepost")
            }
            Button("Send in a chat") {
                dismissOverflow()
                sendingInChat = ChatItemRef(kind: "post", id: row.id)
            }
            .accessibilityIdentifier("pulseFeedOverflowSendInChat")
            if viewModel.shareURL(postId: row.id) != nil {
                Button("Share…") {
                    dismissOverflow()
                    run {
                        if let url = await viewModel.authorizeShare(postId: row.id) {
                            shareTarget = FeedShareTarget(id: row.id, url: url, sessionId: AuthManager.shared.sessionId)
                        }
                    }
                }
                .accessibilityIdentifier("pulseFeedOverflowShare")
            }
            if let pinTitle = viewModel.profilePinTitle(postId: row.id) {
                Button(pinTitle) {
                    dismissOverflow()
                    run { await viewModel.toggleProfilePin(postId: row.id) }
                }
                .accessibilityIdentifier("pulseFeedOverflowProfilePin")
            }
            Button("Hide this post") {
                dismissOverflow()
                run { await viewModel.hidePost(postId: row.id) }
            }
            .accessibilityIdentifier("pulseFeedOverflowHide")
            if actions.canFlagNotHelpful {
                Button("Not helpful here") {
                    dismissOverflow()
                    run { await viewModel.markNotHelpful(postId: row.id) }
                }
                .accessibilityIdentifier("pulseFeedOverflowNotHelpful")
            }
            // Pulse S4: everywhere until areas exist (S5 adds "in this area").
            // Not on your own post, which a topic mute never hides.
            if !actions.isSeeded, !actions.isOwner, row.pulseTopic != nil {
                Button("Mute this topic") {
                    dismissOverflow()
                    run { await viewModel.mutePulseTopic(postId: row.id) }
                }
                .accessibilityIdentifier("pulseFeedOverflowMuteThisTopic")
            }
            if actions.canMuteAuthor {
                Button("Mute \(actions.muteEntityName)") {
                    viewModel.overflowPostId = nil
                    viewModel.mutingPostId = row.id
                }
                .accessibilityIdentifier("pulseFeedOverflowMuteAuthor")
            }
            if actions.canMuteTopic, let topic = actions.topicLabel, !topic.isEmpty {
                Button("Mute \(topic) posts") {
                    dismissOverflow()
                    run { await viewModel.muteTopic(postId: row.id) }
                }
                .accessibilityIdentifier("pulseFeedOverflowMuteTopic")
            }
            if actions.canMarkSolved {
                Button("Mark solved") {
                    dismissOverflow()
                    run { await viewModel.markSolved(postId: row.id) }
                }
                .accessibilityIdentifier("pulseFeedOverflowMarkSolved")
            }
            if actions.canKeepAskOpen {
                Button("Keep open 7 more days") {
                    dismissOverflow()
                    run { await viewModel.keepAskOpen(postId: row.id) }
                }
                .accessibilityIdentifier("pulseAskKeepOpen")
            }
            if actions.canCloseAsk {
                Button("Close") {
                    viewModel.overflowPostId = nil
                    viewModel.closingAskPostId = row.id
                }
                .accessibilityIdentifier("pulseAskClose")
            }
            if actions.canReport {
                Button("Report post", role: .destructive) {
                    viewModel.overflowPostId = nil
                    viewModel.reportingPostId = row.id
                }
                .accessibilityIdentifier("pulseFeedOverflowReport")
            }
            if actions.canDelete {
                Button("Delete post", role: .destructive) {
                    viewModel.overflowPostId = nil
                    viewModel.deletingPostId = row.id
                }
                .accessibilityIdentifier("pulseFeedOverflowDelete")
            }
            Button("Cancel", role: .cancel) { dismissOverflow() }
        }
    }

    private var muteTitle: String {
        "Mute \(overflowMuteName)?"
    }

    private var overflowMuteName: String {
        guard let id = viewModel.mutingPostId,
              case let .loaded(rows) = viewModel.state,
              let row = rows.first(where: { $0.id == id }) else { return "this author" }
        return row.actions.muteEntityName
    }

    @MainActor
    private func dismissOverflow() {
        viewModel.overflowPostId = nil
    }

    @MainActor
    private func run(_ operation: @escaping @MainActor () async -> Void) {
        let _: Task<Void, Never> = Task(priority: nil) { @MainActor in
            await operation()
        }
    }
}

/// A post's share: on an iPad Apple's list, from the card's own ⋯; on phones, the iPhone Duo included, the feed's sheet.
@MainActor
struct FeedPostShare: ViewModifier {
    let viewModel: PulseFeedViewModel
    @Binding var target: FeedShareTarget?
    /// The card whose ⋯ it hangs on; nil for the feed itself.
    let cardId: String?

    func body(content: Content) -> some View {
        if let cardId {
            if WideLayout.isPad {
                content
                    .systemShareSheet(
                        isPresented: DialogPlace.button(cardId).isPresented($target),
                        // By the time it is done, nothing is being shared any more.
                        onCompleted: { [target = target] in if let target { record(target) } },
                        items: { target.map { [$0.url] } ?? [] }
                    )
                    // The card had scrolled away when its link was ready: nothing opens once it is back.
                    .onAppear { if target?.id == cardId { target = nil } }
            } else {
                content
            }
        } else {
            content.sheet(item: Binding(get: { WideLayout.isPad ? nil : target }, set: { target = $0 })) { target in
                SystemShareSheet(items: [target.url]) { record(target) }
            }
        }
    }

    private func record(_ target: FeedShareTarget) {
        Task { await viewModel.recordShare(postId: target.id, sessionId: target.sessionId) }
    }
}

/// "Filter by intent", what the feed's filter button opens.
@MainActor
struct FeedIntentPicker: ViewModifier {
    /// The id of the button it opens at (`DialogPlace`).
    static let button = "pulseFilterButton"

    @Binding var isShown: Bool
    let place: DialogPlace
    let onPick: (PulseIntent) -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(
            "Filter by intent",
            isPresented: place.isPresented(isShown ? Self.button : nil) { isShown = false },
            titleVisibility: .visible
        ) {
            ForEach(PulseIntent.filterCases, id: \.rawValue) { intent in
                Button(intent.label) { onPick(intent) }
            }
            Button("Cancel", role: .cancel) {}
        }
    }
}
