//
//  FeedBesidePost.swift
//  Pantopus
//
//  The October 13 feed pushed on a tab's stack on a big screen (Discover's "See all" posts, Beacon updates), as the
//  Pulse tab shows it (`PulseSplitView`): the post it opens goes beside it, and with Map picked the map goes there
//  while the feed keeps its list. Where the two don't fit the feed is the page it was, and a post is pushed over it.
//

import SwiftUI

/// A pushed feed with its open post, or its map, beside it.
struct FeedBesidePost<Page: View>: View {
    let feed: PulseFeedViewModel
    let map: FeedMapViewModel
    /// Map is picked in the feed's header.
    let mapPicked: Bool
    /// The tab root's own post page.
    let openBeside: OpenBeside
    /// Pushes a post on the stack.
    let onOpenPost: @MainActor (String) -> Void
    /// Leaves the feed; nil where it draws no Back.
    let onBack: (@MainActor () -> Void)?
    /// The feed itself, given where its posts open and what its Back does.
    @ViewBuilder let page: (_ onOpenPost: @escaping @MainActor (String) -> Void, _ onBack: (@MainActor () -> Void)?) -> Page

    @Environment(\.dismiss) private var dismiss
    @State private var openedPostId: String?
    @State private var isBeside = false
    /// Map was picked with a post open: the map lies over the post, which List shows again, a reply being written with it.
    @State private var mapCoversPost = false

    var body: some View {
        ListBesideDetail(opened: $openedPostId) { beside in
            page(beside ? open : onOpenPost, onBack == nil ? nil : leave)
                // The page itself now, not two columns again.
                .environment(\.openBeside, nil)
                .environment(\.pulseMapBeside, beside)
                // The open post's card is tinted.
                .environment(\.selectedPulsePostId, isCovered ? nil : openedPostId)
                .onChange(of: beside, initial: true) { _, now in isBeside = now }
        } detail: { postId in
            ZStack {
                openBeside(HubRoute.pulsePost(postId: postId), YouRoute.pulsePost(postId: postId))
                    // Beside its list the post needs no Back. In the map's place it has one, to the map.
                    .environment(\.isOpenedBesideList, !(isBeside && mapPicked))
                    .opacity(isCovered ? 0 : 1)
                    // Its reply box gives up the keyboard too.
                    .disabled(isCovered)
                    .accessibilityHidden(isCovered)
                if isCovered { mapPage }
            }
        } placeholder: {
            if mapPicked {
                mapPage
            } else {
                PulsePostPlaceholder(message: "Tap a post to read it and its comments here.")
            }
        }
        .onChange(of: mapPicked) { _, picked in mapCoversPost = picked && openedPostId != nil }
        .onChange(of: openCard) { before, now in cardChanged(from: before, to: now) }
    }

    /// The open post's card in the list.
    private var openCard: OpenCard {
        OpenCard(postId: openedPostId, actions: openedPostId.map { feed.cardActions(on: $0) } ?? PulseCardActions())
    }

    /// The person can use the card while its post is open: a post deleted, closed, hidden or muted there closes, and one
    /// reacted to, saved, reposted or solved there reads itself again, so its buttons match the card's.
    private func cardChanged(from before: OpenCard, to now: OpenCard) {
        guard let postId = now.postId, postId == before.postId else { return }
        if now.actions.isTakenOff {
            if !before.actions.isTakenOff { openedPostId = nil }
        } else if (before.actions.isSending && !now.actions.isSending)
            || before.actions.isSolved != now.actions.isSolved
            || before.actions.isKeptOpen != now.actions.isKeptOpen {
            NotificationCenter.default.post(
                name: .screenStoreChanged,
                object: nil,
                userInfo: ["topics": Set([ScreenTopic.post(postId)])]
            )
        }
    }

    private var isCovered: Bool {
        isBeside && mapCoversPost
    }

    private var mapPage: some View {
        FeedMapBeside(feed: feed, map: map, onOpenPost: open)
    }

    @MainActor
    private func open(_ postId: String) {
        mapCoversPost = false
        openedPostId = postId
    }

    /// The feed's own Back. The tab root has the open post on its stack after the feed (`OpenBeside`), so `onBack` would
    /// only close the post; this leaves the feed, as the navigation bar's Back does for a list that has the bar.
    @MainActor
    private func leave() {
        if openedPostId == nil {
            onBack?()
        } else {
            dismiss()
        }
    }
}

private struct OpenCard: Equatable {
    let postId: String?
    let actions: PulseCardActions
}
