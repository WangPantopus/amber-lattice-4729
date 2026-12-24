//
//  ChatConversationView+Timeline.swift
//  Pantopus
//
//  The conversation's rows: laying them out, and taking new ones without moving
//  what is on screen.
//

import SwiftUI

extension ChatConversationView {
    func populatedFrame(_ rows: [ChatTimelineRow]) -> some View {
        // Resolve the accepted room tails once per rendered snapshot, not per row.
        let readBoundaryIds = viewModel.latestAcceptedMessageIds
        // For one pass after rows changed on both sides of the reader, the rows
        // below the change first (`takeRows`).
        let shown = timelineRows.isEmpty ? rows : timelineRows
        let tailStart = Self.tailStart(in: shown, firstId: tailFirstId)
        // Gig context strip is loaded by `ChatConversationViewModel.loadGigContextIfNeeded`.
        return GeometryReader { geo in
            ScrollViewReader { proxy in
                ScrollView {
                    timelineStack(shown, tailStart: tailStart, geo: geo, readBoundaryIds: readBoundaryIds)
                        .padding(.horizontal, 12)
                        .padding(.top, Spacing.s3)
                        .background(alignment: .topLeading) {
                            ChatScrollViewProbe(place: timelinePlace)
                                .frame(width: 0, height: 0)
                        }
                        .background(
                            // Scroll tracking: the pagination trigger and the
                            // at-bottom state read the content frame.
                            GeometryReader { contentGeo in
                                let frame = contentGeo.frame(in: .named(Self.scrollSpaceName))
                                Color.clear
                                    .onAppear {
                                        handleScrollGeometry(frame: frame, viewportHeight: geo.size.height)
                                    }
                                    .onChange(of: frame) { _, newFrame in
                                        handleScrollGeometry(frame: newFrame, viewportHeight: geo.size.height)
                                    }
                            }
                        )
                }
                .coordinateSpace(name: Self.scrollSpaceName)
                .onAppear {
                    ChatPerformance.mark("ThreadRows", rows: rows.count)
                }
                // Threads open at the latest message (rows project
                // oldest-first), and the bottom stays anchored when new
                // rows land while the user is already at the bottom.
                .defaultScrollAnchor(.bottom)
                // Dragged down in a short thread, the keyboard pulls the
                // content as it goes and starts a refresh, and SwiftUI cancels
                // the refresh as the keyboard resizes the timeline. Ended in
                // mid-flight, the control leaves its spinner animating, hidden
                // (iOS 26). The refresh runs on, and the control ends once the
                // timeline is at rest.
                .refreshable {
                    await Task { await viewModel.refresh(retryRoomSubscriptions: true) }.value
                    await timelinePlace.settled()
                }
                .accessibilityIdentifier("chatConversationContent")
                .task {
                    guard !isLoadOlderArmed else { return }
                    try? await Task.sleep(nanoseconds: 500_000_000)
                    isLoadOlderArmed = true
                    // A thread too short to scroll never changes its
                    // scroll geometry, so the near-top check never
                    // re-fires — kick one fetch so backward pagination
                    // still works there.
                    if scrollMetrics.distanceFromTop < 200 {
                        loadOlderPreservingPosition()
                    }
                }
                .task { await landAtLatestMessage(proxy, rows: rows) }
                .onChange(of: rows, initial: true) { oldRows, newRows in
                    timelinePlace.rowsChanged()
                    takeRows(from: oldRows, to: newRows)
                    keepTailSplit(newRows)
                }
                // The second pass of a change on both sides: the rows above.
                .onChange(of: timelineRows.isEmpty) { _, isEmpty in
                    if isEmpty { timelinePlace.keepPlace() }
                }
                .onChange(of: rows.last) { oldLast, newLast in
                    pinToBottomIfNeeded(oldLast: oldLast, newLast: newLast, proxy: proxy)
                }
                // A notice, the typing line or the keyboard takes room from
                // below: the latest message stays in view when it was. When
                // the room comes back, the viewport never stays past the end
                // of the content, blank: a fresh scroll view stops at the end
                // by itself, but once rows have joined above it keeps its
                // offset as it grows.
                .onChange(of: geo.size.height) { oldHeight, newHeight in
                    // Where the content ended below the viewport before this
                    // change, from the bottom anchor: on iOS 17 the at-bottom
                    // state has been read with the new height by now.
                    let toEnd = timelinePlace.distanceToEnd(viewportHeight: oldHeight)
                        ?? scrollMetrics.contentMaxY - oldHeight
                    // Given room back at the latest message, iOS 26 has moved
                    // to the end by now, and puts the old offset back after
                    // this layout (the lazy stack keeps its rows on screen in
                    // place): the end holds all the same.
                    let pastEnd = oldHeight + toEnd < newHeight - 1
                        || timelinePlace.distanceToEnd().map { $0 < 1 } == true
                    // A search match or brief on its way lands where it is: the
                    // notice that opens with it takes room too, and a scroll to
                    // the end under the landing left the first pages joining
                    // above it thousands of points off on iOS 26.
                    guard newHeight < oldHeight ? toEnd < 120 : pastEnd, !isLoadingOlder,
                          !viewModel.hasPendingSearchTarget else { return }
                    proxy.scrollTo(Self.bottomAnchorId, anchor: .bottom)
                    timelinePlace.holdEnd()
                }
                .onChange(of: geo.size.width) { oldWidth, newWidth in
                    if abs(oldWidth - newWidth) > 0.5 { keepReadingPlace(rows: rows, proxy: proxy) }
                }
                // `initial`: a target published before this frame appeared
                // (a slow first layout) still scrolls.
                .onChange(of: viewModel.pendingScrollTargetId, initial: true) { _, target in
                    guard let target else { return }
                    scrollToPendingTarget(target, proxy: proxy)
                }
                // After the passes above, so that a new scroll view runs them again: it lands at the latest message.
                .id(timelineGeneration)
                // Only while the timeline is on screen: the closure holds this view's state, which holds the place.
                .onAppear { timelinePlace.onLostRows = showRowsAgain }
                .onDisappear { timelinePlace.onLostRows = nil }
            }
        }
    }

    /// The timeline came to rest with none of its rows laid out, which only a drag would end
    /// (`ChatTimelinePlace.checkForRows`): a new scroll view, which opens at the latest message as a thread does.
    func showRowsAgain() {
        landingTargetId = nil
        scrollMetrics.isLanding = false
        timelineRows = []
        hasLandedAtLatest = false
        timelineGeneration += 1
    }

    /// React to the content frame moving inside the scroll viewport:
    /// update the at-bottom flag and fetch the next older page when the
    /// user nears the top of the loaded history.
    func handleScrollGeometry(frame: CGRect, viewportHeight: CGFloat) {
        // The end of the latest row where the bottom anchor is laid out: the
        // lazy stack's own height counts rows not laid out at estimates.
        let toEnd = timelinePlace.distanceToEnd() ?? frame.maxY - viewportHeight
        scrollMetrics.viewportHeight = viewportHeight
        scrollMetrics.distanceFromTop = -frame.minY
        scrollMetrics.contentMaxY = viewportHeight + toEnd
        let nearBottom = toEnd < 120
        if isAtBottom != nearBottom {
            isAtBottom = nearBottom
        }
        if timelinePlace.isScrolledByReader, viewModel.isReadingLatest != nearBottom {
            viewModel.isReadingLatest = nearBottom
        }
        if scrollMetrics.isLanding, timelinePlace.isTracking {
            scrollMetrics.isLanding = false
        }
        guard isLoadOlderArmed, !isLoadingOlder,
              scrollMetrics.distanceFromTop < viewportHeight * Self.screensBeforeOlderPage else { return }
        loadOlderPreservingPosition()
    }

    /// Where the newest rows laid out together start: at `firstId` while the
    /// rows keep it, and never fewer than `laidOutTailRows` of them. A landing
    /// on one of them leaves them together (`land`).
    static func tailStart(in rows: [ChatTimelineRow], firstId: String?) -> Int {
        let newest = max(0, rows.count - laidOutTailRows)
        if let firstId, let index = rows.firstIndex(where: { $0.id == firstId }) {
            return min(index, newest)
        }
        return newest
    }

    /// The newest rows laid out together start at the same row while rows join
    /// below them, so no row leaves them under the reader: as a row of its own,
    /// the lazy stack would size it from an estimate, and the rows on screen
    /// would move by the difference. A new window (its first row gone) starts
    /// them afresh, and so do newest rows grown many while the reader is at the
    /// latest message, where the end holds.
    func keepTailSplit(_ rows: [ChatTimelineRow]) {
        if let tailFirstId, let index = rows.firstIndex(where: { $0.id == tailFirstId }),
           !(isAtBottom && rows.count - index > Self.laidOutTailRows * 5) {
            return
        }
        let newest = max(0, rows.count - Self.laidOutTailRows)
        tailFirstId = rows.indices.contains(newest) ? rows[newest].id : nil
    }

    /// The timeline's rows, oldest first, and the bottom anchor.
    func timelineStack(
        _ shown: [ChatTimelineRow],
        tailStart: Int,
        geo: GeometryProxy,
        readBoundaryIds: Set<String>
    ) -> some View {
        // Lazy: only the rows near the viewport lay out, so a long thread
        // scrolls, and an older page joins, without a pass over every loaded
        // row. Rows far from the viewport sit at estimated heights until they
        // come near, so the landings scroll again once their rows have laid
        // out (`landAtLatestMessage`, `scrollToPendingTarget`), rows joining
        // above keep the reader's place, and the end is read from the bottom
        // anchor (`ChatTimelinePlace`). Nothing sits below the lazy stack: with
        // content below it, a lazy stack above the viewport drew its last row
        // at the top of the viewport when the keyboard changed the viewport's
        // height, and grew by as much.
        LazyVStack(spacing: Spacing.s0) {
            // A15.5's "Auto-welcome · free" card is omitted: no persona
            // welcome-message exists on the wire, and the design's copy is
            // fixture identity.
            if mode == .aiAssistant {
                // A15.3 — the welcome card stays pinned at the top of the
                // populated AI thread.
                aiWelcomeCard
                    .padding(.bottom, 10)
            }
            ForEach(shown[..<tailStart]) { row in
                timelineEntry(row, geo: geo, readBoundaryIds: readBoundaryIds)
            }
            // The newest rows and the bottom anchor, one item of the lazy
            // stack, lay out together: opened at its end, a lazy stack whose
            // newest rows are taller than its estimate laid out no rows there
            // on iOS 17, and the timeline stayed blank until the reader
            // scrolled.
            VStack(spacing: Spacing.s0) {
                ForEach(shown[tailStart...]) { row in
                    timelineEntry(row, geo: geo, readBoundaryIds: readBoundaryIds)
                }
                Color.clear
                    .frame(height: 4)
                    .background { ChatTimelineEndProbe(place: timelinePlace) }
                    .id(Self.bottomAnchorId)
            }
        }
    }

    /// One timeline row and its read-boundary tracking.
    func timelineEntry(_ row: ChatTimelineRow, geo: GeometryProxy, readBoundaryIds: Set<String>) -> some View {
        // Row width is measured once at the list level (viewport minus the
        // 12pt side paddings) — a per-row GeometryReader made every bubble
        // lay out twice and snap from the fallback width while scrolling.
        timelineRowView(row, rowWidth: max(0, geo.size.width - 24))
            .background { readBoundaryTracker(row: row, acceptedIds: readBoundaryIds, viewportHeight: geo.size.height) }
            .background {
                if row.id == landingTargetId { ChatTimelineRowProbe(place: timelinePlace, rowId: row.id) }
            }
            // The row the reader scrolls to the top of the viewport is where they are, for a screen a fold or a turn
            // puts up next (`readingPlace`). Only a row crossing the top changes it, not every scrolled frame.
            .onGeometryChange(for: Bool.self) { proxy in
                let frame = proxy.frame(in: .named(Self.scrollSpaceName))
                return frame.minY <= 0 && frame.maxY > 0
            } action: { isAtTop in
                if isAtTop, timelinePlace.isScrolledByReader {
                    viewModel.readingPlace = ChatReadingPlace(rowId: row.id, isCentered: false)
                }
            }
    }

    static func isBubble(_ row: ChatTimelineRow) -> Bool {
        if case .bubble = row { return true }
        return false
    }

    /// The view model's rows changed. Rows that change above the rows on
    /// screen (an older page joins, the oldest rows leave) move the offset
    /// with them on the same layout, so nothing on screen moves. Rows that
    /// change on both sides at once (an older page past the retained window
    /// drops the newest rows, or new rows push out the oldest) take two
    /// passes: the rows below first, then the rows above, so that the pass
    /// that moves the offset changes nothing below the reader.
    func takeRows(from old: [ChatTimelineRow], to new: [ChatTimelineRow]) {
        guard let change = Self.rowChange(from: old, to: new), change.above else { return }
        guard change.below else {
            timelinePlace.keepPlace()
            return
        }
        timelineRows = change.belowFirst
        // The rows above on the next pass, after this one has laid out.
        Task { timelineRows = [] }
    }

    /// How the rows changed around the messages both lists keep. Nil when they
    /// share no message (a new window: the latest messages, a search match, a
    /// topic).
    static func rowChange(from old: [ChatTimelineRow], to new: [ChatTimelineRow]) -> ChatRowChange? {
        var newIndex: [String: Int] = [:]
        for (index, row) in new.enumerated() where isBubble(row) {
            newIndex[row.id] = index
        }
        guard let firstOld = old.firstIndex(where: { newIndex[$0.id] != nil }),
              let lastOld = old.lastIndex(where: { newIndex[$0.id] != nil }),
              let firstNew = newIndex[old[firstOld].id], let lastNew = newIndex[old[lastOld].id],
              firstNew <= lastNew else { return nil }
        return ChatRowChange(
            above: !old[..<firstOld].map(\.id).elementsEqual(new[..<firstNew].map(\.id)),
            below: !old[(lastOld + 1)...].map(\.id).elementsEqual(new[(lastNew + 1)...].map(\.id)),
            belowFirst: Array(old[..<firstOld] + new[firstNew...])
        )
    }
}
