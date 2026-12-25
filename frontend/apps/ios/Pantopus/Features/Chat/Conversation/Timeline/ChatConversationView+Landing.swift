//
//  ChatConversationView+Landing.swift
//  Pantopus
//
//  Where the conversation opens and stays: the latest message, a search match, the
//  reader's place, and what they have read.
//

import SwiftUI

extension ChatConversationView {
    /// The rendered rows just changed: go to the bottom once they have laid
    /// out. Scrolling in the same pass resolves the bottom in the old layout
    /// and can leave the viewport short of the new end.
    func scrollToBottomAfterLayout(_ proxy: ScrollViewProxy) async {
        for delayMs: UInt64 in [16, 120] {
            try? await Task.sleep(nanoseconds: delayMs * 1_000_000)
            guard !Task.isCancelled else { return }
            proxy.scrollTo(Self.bottomAnchorId, anchor: .bottom)
        }
        // The lazy stack's height can still lag its newest rows: the end itself.
        timelinePlace.followEnd(animated: false)
    }

    /// A search match, a brief, or the latest message after a jump back.
    func scrollToPendingTarget(_ target: String, proxy: ScrollViewProxy) {
        if target == Self.bottomAnchorId {
            // Back at the latest message: the bottom, once its rows have laid out.
            landingTargetId = nil
            viewModel.isReadingLatest = true
            Task {
                await scrollToBottomAfterLayout(proxy)
                viewModel.consumePendingScroll()
            }
            return
        }
        // A brief or nudge opens at its start, its cards below it;
        // a searched message sits in the middle.
        let anchor: UnitPoint = mode == .aiAssistant ? .top : .center
        // Where the reader is now, for a screen a fold or a turn puts up next.
        viewModel.readingPlace = ChatReadingPlace(rowId: target, isCentered: anchor == .center)
        viewModel.isReadingLatest = false
        landingTargetId = target
        scrollMetrics.isLanding = true
        Task {
            await land(on: target, centered: anchor == .center, animated: !reduceMotion, proxy: proxy)
            viewModel.consumePendingScroll()
        }
    }

    /// Lands the timeline on a row: a search match, a brief or nudge, or the reader's row after a fold or a turn.
    /// A row that is laid out (one of the newest rows, or one near the viewport) is scrolled to where it really is
    /// and held there while the rows around it settle (`ChatTimelinePlace.holdRow`). A row far from the viewport
    /// comes in first, on a `ScrollViewProxy` scroll: that one goes by the lazy stack's estimated heights, so it only
    /// brings the row and its neighbors in, and the next pass puts the row exactly in place.
    ///
    /// The rows stay grouped as they are. Taking the row out of the newest rows laid out together, for the proxy to
    /// find it on iOS 17, turned every one of them into a row of the lazy stack at an estimated height: in a long
    /// Pantopus AI thread opened at a notification's message (tall replies), the stack's height came out many
    /// screens too tall, the scroll went to its end, and the timeline stayed blank until the reader dragged it.
    func land(on rowId: String, centered: Bool, animated: Bool, proxy: ScrollViewProxy) async {
        for delayMs: UInt64 in [16, 32, 80, 250] {
            try? await Task.sleep(nanoseconds: delayMs * 1_000_000)
            guard !Task.isCancelled else { return }
            if timelinePlace.holdRow(rowId, centered: centered, animated: animated) { return }
            proxy.scrollTo(rowId, anchor: centered ? .center : .top)
        }
    }

    @ViewBuilder
    func readBoundaryTracker(row: ChatTimelineRow, acceptedIds: Set<String>, viewportHeight: CGFloat) -> some View {
        let messageId: String? = switch row {
        case let .bubble(bubble): bubble.id
        case let .broadcastReference(reference): reference.id
        case let .systemLine(line): line.id
        case let .moneyCard(card): card.id
        case let .voiceCall(call): call.id
        case let .quoteCard(card): card.id
        case .dayDivider, .topicDivider: nil
        }
        if let messageId, acceptedIds.contains(messageId) {
            GeometryReader { geometry in
                let frame = geometry.frame(in: .named(Self.scrollSpaceName))
                Color.clear
                    .onAppear { updateReadBoundary(messageId, frame: frame, viewportHeight: viewportHeight) }
                    .onChange(of: frame) { _, frame in
                        updateReadBoundary(messageId, frame: frame, viewportHeight: viewportHeight)
                    }
                    .onChange(of: viewportHeight) { _, height in
                        updateReadBoundary(messageId, frame: frame, viewportHeight: height)
                    }
                    .onDisappear {
                        visibleReadMessageIds.remove(messageId)
                        readsWhatShows()
                    }
            }
        }
    }

    /// What is on the screen is read; nothing in a chat that isn't showing.
    func readsWhatShows() {
        viewModel.setVisibleReadBoundaries(scenePhase == .active && viewModel.isOnScreen ? visibleReadMessageIds : [])
    }

    func updateReadBoundary(_ messageId: String, frame: CGRect, viewportHeight: CGFloat) {
        guard viewModel.latestAcceptedMessageIds.contains(messageId) else { return }
        // The message's trailing edge must be on-screen. A tall message can
        // still be read at its end; typing and padding below it do not count.
        let visible = frame.maxY > 0 && frame.maxY <= viewportHeight + 4 && frame.minY < viewportHeight
        // Every scrolled frame lands here; only a change in what is visible
        // is news for this view's state and the view model.
        guard visible != visibleReadMessageIds.contains(messageId) else { return }
        if visible { visibleReadMessageIds.insert(messageId) } else { visibleReadMessageIds.remove(messageId) }
        readsWhatShows()
    }

    /// Force the thread to open at the latest message. The bottom anchor
    /// positions the first frame, but row content that resolves a beat
    /// later (remote images, link previews) can still nudge the layout —
    /// re-pin across a few passes.
    func landAtLatestMessage(_ proxy: ScrollViewProxy, rows: [ChatTimelineRow]) async {
        // A fold or a turn rebuilt the screen with the reader away from the
        // latest message (at a search match or in earlier messages too): back
        // to their row instead.
        if let place = returnPlace {
            returnPlace = nil
            if !viewModel.hasPendingSearchTarget, rows.contains(where: { $0.id == place.rowId }) {
                await returnToReadingPlace(place, proxy: proxy)
                hasLandedAtLatest = true
                return
            }
        }
        // Opened from Chat Search → the pendingScrollTargetId path
        // positions on the matched message instead.
        guard !viewModel.hasPendingSearchTarget, !viewModel.isViewingEarlierHistory, !hasLandedAtLatest else { return }
        proxy.scrollTo(Self.bottomAnchorId, anchor: .bottom)
        for delayMs: UInt64 in [80, 250, 600] {
            try? await Task.sleep(nanoseconds: delayMs * 1_000_000)
            guard !Task.isCancelled else { return }
            proxy.scrollTo(Self.bottomAnchorId, anchor: .bottom)
        }
        timelinePlace.followEnd(animated: false)
        hasLandedAtLatest = true
        viewModel.isReadingLatest = true
    }

    /// Puts the reader's row back where it was: at the top of the viewport, or
    /// in its middle for a search match (`land`). Older pages wait (`isLanding`)
    /// until the reader scrolls, as after a search match.
    func returnToReadingPlace(_ place: ChatReadingPlace, proxy: ScrollViewProxy) async {
        landingTargetId = place.rowId
        scrollMetrics.isLanding = true
        await land(on: place.rowId, centered: place.isCentered, animated: false, proxy: proxy)
    }

    /// The timeline changed width (a fold or a turn of the iPhone Duo, the split
    /// view settling its columns): the rows re-wrap while the offset stays, so a
    /// reader away from the latest message would drift. Back to their row.
    func keepReadingPlace(rows: [ChatTimelineRow], proxy: ScrollViewProxy) {
        guard !viewModel.hasPendingSearchTarget else { return }
        if viewModel.isReadingLatest {
            // At the latest message: its end again, once the rows have wrapped anew. The scroll for the new height runs
            // in the same pass and stopped short of it, with the newest message partly under the message box.
            guard !viewModel.isViewingEarlierHistory else { return }
            widthChange?.cancel()
            widthChange = Task { await scrollToBottomAfterLayout(proxy) }
            return
        }
        guard let place = viewModel.readingPlace, rows.contains(where: { $0.id == place.rowId }) else { return }
        Task { await returnToReadingPlace(place, proxy: proxy) }
    }

    /// Keep the viewport pinned to the newest message: always follow the
    /// user's own outgoing send; otherwise only when they're already
    /// reading the latest messages (never yank them out of history).
    func pinToBottomIfNeeded(oldLast: ChatTimelineRow?, newLast: ChatTimelineRow?, proxy: ScrollViewProxy) {
        guard let newLast, !viewModel.isViewingEarlierHistory else { return }
        let isNewRow = oldLast?.id != newLast.id
        let isOwnSend: Bool = {
            guard isNewRow else { return false }
            switch newLast {
            case let .bubble(bubble): return bubble.side == .outgoing
            case let .quoteCard(quote): return quote.side == .outgoing
            default: return false
            }
        }()
        guard isAtBottom || isOwnSend else { return }
        viewModel.isReadingLatest = true
        // Reading far back, an animated scroll would lay out every row on the
        // way: go straight to the bottom, and again once its rows have laid out.
        if scrollMetrics.contentMaxY - scrollMetrics.viewportHeight > scrollMetrics.viewportHeight * 2 {
            proxy.scrollTo(Self.bottomAnchorId, anchor: .bottom)
            Task { await scrollToBottomAfterLayout(proxy) }
            return
        }
        // Same row growing in place (streamed AI reply): track the bottom
        // without animating every delta.
        timelinePlace.followEnd(animated: isNewRow && !reduceMotion)
    }

    /// Fetch the next older page. It joins above the rows on screen in one
    /// layout, and the reader's place stays (`takeRows`).
    func loadOlderPreservingPosition() {
        guard !isLoadingOlder, !scrollMetrics.isLanding, viewModel.canLoadOlder else { return }
        isLoadingOlder = true
        Task {
            await viewModel.loadOlder()
            isLoadingOlder = false
        }
    }
}
