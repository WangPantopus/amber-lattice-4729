//
//  PulsePostDetailRepost.swift
//  Pantopus
//
//  Repost on the post page (PULSEREPOST contract §2, §8): the ⋯ menu's
//  Repost opens the Repost chooser, whose "Repost with your words" opens
//  the Pulse composer with this post quoted under the text box.
//

import SwiftUI

extension PulsePostDetailViewModel {
    /// Not on the reader's own post under a made-up name, as on its card (`PulsePostCardContent.canRepost`).
    var canRepost: Bool {
        guard case let .loaded(content) = state else { return true }
        return isReposted || !(content.post.madeUpName && content.post.viewerIsAuthor)
    }

    /// Repost (or Undo repost) in the ⋯ menu: the chooser opens.
    func openRepostChooser() {
        repostChooser = PulseRepostTarget(postId: postId, isReposted: isReposted)
    }

    /// "Repost with your words": the composer opens with the post on screen quoted.
    func beginQuote() {
        guard case let .loaded(content) = state else { return }
        quoteDraft = PulseComposeQuote(card: PulseQuotedCard(detail: content.post))
    }
}

/// The composer the post page's Repost chooser opens (the chooser is the ⋯'s, `overflowDialogs`).
@MainActor
struct PulsePostDetailRepostSurfaces: ViewModifier {
    @Bindable var viewModel: PulsePostDetailViewModel

    func body(content: Content) -> some View {
        content
            .fullScreenCover(item: $viewModel.quoteDraft) { quote in
                // After posting the composer does what it always does: its toast, and lists read again. The quote
                // leaves this post's repost and count as they are.
                PulseComposeFlowView(
                    quoting: quote,
                    onCancel: { viewModel.quoteDraft = nil },
                    onPosted: { _ in viewModel.quoteDraft = nil }
                )
                .readableColumn()
            }
    }
}
