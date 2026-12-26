//
//  ProfilePostCardSurfaces.swift
//  Pantopus
//
//  The modals behind a profile's Pulse cards (`ProfilePostCardsModel`): the
//  card's "Post options" menu (Open plan on your own plan's post, Share…,
//  Pin to profile on your own posts, Hide and Mute in the new Pulse, Report
//  post), Pulse's report-reason
//  picker, the Repost chooser and the composer its "Repost with your words"
//  opens (PULSEREPOST contract §2, §8), and the system share sheet.
//  Copy and ids follow the Pulse feed's (`FeedPostActionSurfaces`).
//  Each card has its own, attached to its "Post options" button: the system
//  draws these menus as a bubble pointing at the view they are attached to
//  (`DialogPlace`). The composer is the screen's, once for all of its cards.
//

import SwiftUI

/// A post link on its way to the system share sheet.
private struct ProfilePostShareTarget: Identifiable {
    let id: String
    let url: URL
    let sessionId: String?
}

/// "Repost with your words": the composer over the screen with the card's post quoted. Once for a list of cards:
/// behind all of them, while each card has its own menus (`ProfilePostCardSurfaces`).
@MainActor
struct ProfilePostQuoteComposer: ViewModifier {
    let model: ProfilePostCardsModel

    func body(content: Content) -> some View {
        content
            .fullScreenCover(item: Binding(get: { model.quoteDraft }, set: { model.quoteDraft = $0 })) { quote in
                PulseComposeFlowView(
                    quoting: quote,
                    onCancel: { model.quoteDraft = nil },
                    onPosted: { _ in model.quoteDraft = nil }
                )
                .readableColumn()
                .sheetLeavesScreenColumn()
            }
    }
}

@MainActor
struct ProfilePostCardSurfaces: ViewModifier {
    let model: ProfilePostCardsModel
    /// The one post these menus are for.
    let postId: String
    @State private var shareTarget: ProfilePostShareTarget?

    /// One card's menus for its own ⋯ (`PulsePostCard.optionsDialogs`).
    static func behindOptions(of postId: String, model: ProfilePostCardsModel) -> AnyView {
        AnyView(Color.clear.modifier(ProfilePostCardSurfaces(model: model, postId: postId)))
    }

    private var place: DialogPlace {
        .button(postId)
    }

    func body(content: Content) -> some View {
        content
            .confirmationDialog(
                "Post options",
                isPresented: place.isPresented(model.overflowPostId) { model.overflowPostId = nil },
                titleVisibility: .visible
            ) {
                optionsMenu
            }
            .confirmationDialog(
                "Report this post?",
                isPresented: place.isPresented(model.reportingPostId) { model.reportingPostId = nil },
                titleVisibility: .visible
            ) {
                ForEach(pulseReportReasons, id: \.key) { reason in
                    Button(reason.label) {
                        guard let id = model.reportingPostId else { return }
                        model.reportingPostId = nil
                        Task { await model.report(postId: id, reason: reason.key) }
                    }
                    .accessibilityIdentifier("profilePostReportReason_\(reason.key)")
                }
                Button("Cancel", role: .cancel) { model.reportingPostId = nil }
            } message: {
                Text("Reports are reviewed by the Pantopus team. The author isn't told who reported.")
            }
            .confirmationDialog(
                "Mute \(model.mutingName)?",
                isPresented: place.isPresented(model.mutingPostId) { model.mutingPostId = nil },
                titleVisibility: .visible
            ) {
                Button("Mute", role: .destructive) {
                    guard let id = model.mutingPostId else { return }
                    model.mutingPostId = nil
                    Task { await model.muteAuthor(postId: id) }
                }
                .accessibilityIdentifier("profilePostMuteConfirm")
                Button("Cancel", role: .cancel) { model.mutingPostId = nil }
            } message: {
                Text("You won't see their posts in any feed. You can undo this in Settings → Blocked users.")
            }
            // The Repost chooser is presented by each card's ↻ (PulseCardRepostChooser).
            .systemShareSheet(
                isPresented: Binding(get: { shareTarget != nil }, set: { if !$0 { shareTarget = nil } }),
                onCompleted: recordShare(of: shareTarget)
            ) {
                shareTarget.map { [$0.url] } ?? []
            }
    }

    private func recordShare(of target: ProfilePostShareTarget?) -> (@MainActor () -> Void)? {
        guard let target else { return nil }
        return { Task { await model.recordShare(postId: target.id, sessionId: target.sessionId) } }
    }

    @ViewBuilder private var optionsMenu: some View {
        if let card = model.overflowCard {
            if card.actions.canOpenPlan {
                Button("Open plan") { model.openPlan(postId: card.id) }
                    .accessibilityIdentifier("profilePostOptionsOpenPlan")
            }
            if model.shareURL(postId: card.id) != nil {
                Button("Share…") {
                    model.overflowPostId = nil
                    Task {
                        if let url = await model.authorizeShare(postId: card.id) {
                            shareTarget = ProfilePostShareTarget(
                                id: card.id,
                                url: url,
                                sessionId: AuthManager.shared.sessionId
                            )
                        }
                    }
                }
                .accessibilityIdentifier("profilePostOptionsShare")
            }
            if let pinTitle = model.pinTitle(postId: card.id) {
                Button(pinTitle) {
                    model.overflowPostId = nil
                    Task { await model.togglePin(postId: card.id) }
                }
                .accessibilityIdentifier("profilePostOptionsPin")
            }
            if model.canHide(card) {
                Button("Hide this post") {
                    model.overflowPostId = nil
                    Task { await model.hide(postId: card.id) }
                }
                .accessibilityIdentifier("profilePostOptionsHide")
            }
            if model.canMute(card) {
                Button("Mute \(card.actions.muteEntityName)") {
                    model.overflowPostId = nil
                    model.mutingPostId = card.id
                }
                .accessibilityIdentifier("profilePostOptionsMute")
            }
            if card.actions.canReport {
                Button("Report post", role: .destructive) {
                    model.overflowPostId = nil
                    model.reportingPostId = card.id
                }
                .accessibilityIdentifier("profilePostOptionsReport")
            }
            Button("Cancel", role: .cancel) { model.overflowPostId = nil }
        }
    }
}
