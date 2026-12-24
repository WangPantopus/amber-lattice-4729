//
//  MomentsViewer+Duo.swift
//  Pantopus
//
//  Watching on the iPhone Duo (the founder's Duo boards, approved
//  2026-11-11). Closed (C3–C5): the picture fills the column beside the side
//  strip, which is a phone photo's shape, and Close, More and Sound move into
//  the strip under the clock, with the reaction button at its bottom. Open
//  upright (U2): the Moment shows whole in its tall shape over a blurred copy
//  of itself, the header below the clock corner. Opened out or turned sideways
//  while a Moment is watched full screen (one opened there plays beside the
//  map instead): the Moment in the left half, its words, signals and replies
//  in the right.
//

import SwiftUI

extension MomentsViewer {
    /// The Moment's shape: 9 wide by 16 tall.
    static let tallShape: CGFloat = 9.0 / 16.0

    // MARK: - Closed

    /// Board C3: the column, rounded where it meets the strip, and the strip's buttons. Typing (C4), the column ends
    /// at the keyboard, which runs under the strip too.
    var closedLayout: some View {
        GeometryReader { geo in
            let column = CGSize(width: duo.column.width, height: geo.size.height)
            ZStack(alignment: .topLeading) {
                ZStack(alignment: .bottom) {
                    duoStage(size: column, barsTop: barsTop(from: 0, to: column.width), headerButtons: false)
                    bottomColumn(floating: true, showsReact: false)
                    if session.showsSeenBy {
                        // Board C5: the phone's sheet, kept in the column so Close stays in view in the strip.
                        MomentsColumnSheet(
                            systemScheme: systemScheme,
                            onClose: { session.showsSeenBy = false },
                            content: { MomentsSeenBySheet(model: model) { session.showsSeenBy = false } }
                        )
                    }
                }
                .frame(width: column.width, height: column.height)
                .clipShape(UnevenRoundedRectangle(bottomTrailingRadius: 24, topTrailingRadius: 24, style: .continuous))
                MomentsStripButtons(screen: duo, height: geo.size.height, top: stripButtons, bottom: stripReactButton)
            }
        }
        .ignoresSafeArea(.container)
    }

    /// Close, then More (someone else's Moment) and Sound (a video). While typing a reply only Close shows (C4).
    private var stripButtons: [MomentsStripButtons.Item] {
        let close = MomentsStripButtons.Item(id: "moments.viewer.close", icon: .x, label: "Close") { model.close() }
        guard !isReplying else { return [close] }
        var items = [close]
        if model.isMine || model.ring?.author != nil {
            items.append(MomentsStripButtons.Item(id: "moments.viewer.more", icon: .moreHorizontal, label: "More") {
                showsMenu = true
            })
        }
        if model.moment?.kind == .video, model.moment?.loopSpan == nil {
            let label = model.muted ? "Sound off. Turn on" : "Sound on. Mute"
            items.append(MomentsStripButtons.Item(id: "moments.viewer.sound", icon: model.muted ? .volumeX : .volume2, label: label) {
                model.muted.toggle()
            })
        }
        return items
    }

    /// The reaction button, at the strip's bottom: someone else's Moment, not while replying.
    private var stripReactButton: MomentsStripButtons.Item? {
        guard !isReplying, !model.isMine, model.ring?.author != nil else { return nil }
        // "Pulse, reinvented": the signal given, in the emoji's place, while the switch is on for you.
        if signalsOn {
            let signal = model.mySignal.flatMap(MomentSignal.init(rawValue:))
            let label = signal.map { "Your signal \($0.title). Change" } ?? "React"
            return MomentsStripButtons.Item(id: "moments.viewer.react", icon: signal?.icon ?? .smile, label: label) {
                session.showsReactions = true
            }
        }
        let label = model.myReaction.map { "Your reaction \($0). Change" } ?? "React"
        return MomentsStripButtons.Item(id: "moments.viewer.react", icon: .smile, label: label, emoji: model.myReaction) {
            session.showsReactions = true
        }
    }

    // MARK: - Upright, and open sideways

    /// Board U2: the Moment whole, as tall as the screen, over a blurred copy of itself. The picture never moves
    /// for the keyboard; the reply rides above it. Both layers are GeometryReaders, which take exactly the space
    /// they're offered: a fixed frame bigger than that (the screen, while the keyboard is up) would grow the viewer
    /// and feed a wrong screen back to the reader. On a big window (an iPad) the frame shares the screen with a column
    /// beside it (`framedPlacement`).
    var framedLayout: some View {
        ZStack {
            GeometryReader { geo in
                let size = geo.size
                let place = framedPlacement(in: size)
                let frame = place.frame
                ZStack(alignment: .topLeading) {
                    MomentsBlurredBackdrop(model: model)
                        .frame(width: size.width, height: size.height)
                    duoStage(
                        size: frame.size,
                        // In the frame's own points: under the status bar where the frame reaches the top.
                        barsTop: max(Spacing.s3, barsTop(from: frame.minX, to: frame.maxX) - frame.minY),
                        headerButtons: true
                    )
                    .clipShape(RoundedRectangle(cornerRadius: frame.height < size.height - 1 ? 28 : 0, style: .continuous))
                    .shadow(color: .black.opacity(0.5), radius: 30)
                    .offset(x: frame.minX, y: frame.minY)
                }
            }
            .ignoresSafeArea()
            // The layer that rides above the keyboard: the reply box under the frame and, on a big window, the column
            // (its own reply box stays in view while typing).
            GeometryReader { geo in
                let place = framedPlacement(in: duo.size)
                let frame = place.frame
                ZStack(alignment: .topLeading) {
                    if let column = place.column {
                        MomentBesideColumn(session: session)
                            .frame(width: column.width, height: max(min(column.maxY, geo.size.height - Spacing.s3) - column.minY, 0))
                            .clipShape(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous))
                            .shadow(color: .black.opacity(0.32), radius: 22, x: 0, y: 12)
                            .offset(x: column.minX, y: column.minY)
                    }
                    // Under the frame: its width, its bottom (or the keyboard's top, whichever is higher).
                    bottomColumn(floating: true, showsReact: true)
                        .frame(width: frame.width, height: min(geo.size.height, frame.maxY))
                        .offset(x: frame.minX)
                }
                .frame(width: geo.size.width, height: geo.size.height, alignment: .topLeading)
            }
            .ignoresSafeArea(.container)
        }
    }

    /// The Moment's tall frame on a screen this big: as tall as the screen, never wider than it.
    private func framedWidth(in size: CGSize) -> CGFloat {
        min(size.width, (size.height * Self.tallShape).rounded())
    }

    // MARK: - A big window: the frame with a column beside it

    /// The column's width beside the frame on a big window: the new Pulse's window's (`ReinventedPostWindow.column`).
    static let besideColumnWidth: CGFloat = 360

    /// A big window with no fold (an iPad window wide enough for two columns, `MomentsDuoScreen.onBigWindow`): the
    /// Moment's frame with a column beside it, as the new Pulse's window has (founder, 2026-12-20: big screens "not the
    /// same as iPhone simply"). The column holds the Moment's words, signals and public replies with their reply box
    /// (`ReinventedPostWindowColumn`), and on your own Moment Seen by while it is open, so neither covers the Moment as
    /// a sheet. Shown while there is something for it: the signals (`pulse_reinvented` on), shown replies, or Seen by.
    /// So has the open Duo held sideways, one on each side of its fold (`placementAtFold`). Held upright it keeps its
    /// approved board (U2), and so does a card beside the map.
    var columnBeside: Bool {
        guard holdsColumn else { return false }
        return signalsOn || model.shownReplies != nil || (session.showsSeenBy && model.isMine)
            || MomentPlayStore.shared.answered(on: model.moment?.id) != nil
    }

    /// The window is one a column can stand in, whether there is something for it now or not.
    var holdsColumn: Bool {
        !isCard && duo.pose.isWide
    }

    /// Where the frame and the column go, in the screen's points. Without a column: the frame as tall as the screen in
    /// the middle. With one: frame and column side by side in the middle, the frame in its 9:16 shape as big as the room
    /// beside the column allows (as tall as the screen when held sideways), the column level with it, clear of the
    /// status bar and the home indicator.
    func framedPlacement(in size: CGSize) -> (frame: CGRect, column: CGRect?) {
        if let place = placementAtFold(in: size) { return place }
        guard columnBeside else {
            let width = framedWidth(in: size)
            return (CGRect(x: ((size.width - width) / 2).rounded(), y: 0, width: width, height: size.height), nil)
        }
        let column = Self.besideColumnWidth
        let gap = Spacing.s4
        let room = max(size.width - column - gap - 2 * Spacing.s6, 200)
        let width = min(room, (size.height * Self.tallShape).rounded())
        let height = min(size.height, (width / Self.tallShape).rounded())
        let left = ((size.width - width - gap - column) / 2).rounded()
        let frame = CGRect(x: left, y: ((size.height - height) / 2).rounded(), width: width, height: height)
        let columnLeft = frame.maxX + gap
        let top = max(frame.minY, duo.insets.top + Spacing.s3, duo.occludedBottom(from: columnLeft, to: columnLeft + column) + Spacing.s2)
        let bottom = min(frame.maxY, size.height - max(duo.insets.bottom, Spacing.s3))
        return (frame, CGRect(x: columnLeft, y: top, width: column, height: max(bottom - top, 0)))
    }

    /// The open Duo held sideways: the Moment in its 9:16 shape in the middle of the left half, where the camera's picture
    /// is (board O7), and the column where the card beside the map is (board O2), so half folded like a book the picture, the
    /// name and the reply box keep off the crease. With nothing for the column the Moment stands in the middle of the screen
    /// while the Duo lies flat. Nil on every other screen.
    private func placementAtFold(in size: CGSize) -> (frame: CGRect, column: CGRect?)? {
        guard duo.fold != nil, duo.pose.isWide, columnBeside || duo.pose == .wide(book: true) else { return nil }
        let half = duo.leftHalf.width
        let room = CGSize(width: max(half - 2 * Spacing.s3, 0), height: duo.card.height)
        let width = min(room.width, (room.height * Self.tallShape).rounded())
        let height = min(room.height, (width / Self.tallShape).rounded())
        let frame = CGRect(
            x: ((half - width) / 2).rounded(), y: ((size.height - height) / 2).rounded(), width: width, height: height
        )
        return (frame, columnBeside ? duo.card : nil)
    }

    // MARK: - The Moment in a column or a frame

    /// Where the progress bars start: 12 pt from the top, below the top inset and below anything the system keeps over
    /// these columns of the screen (upright, the clock corner).
    private func barsTop(from minX: CGFloat, to maxX: CGFloat) -> CGFloat {
        max(12, duo.insets.top, duo.occludedBottom(from: minX, to: maxX))
    }

    /// The picture filling `size`, with the bars and the header over its top and the caption over its bottom. Closed
    /// the header's buttons are in the side strip. The caption sits above the reply box floating over the picture,
    /// or (the card beside the map, where the box is under the picture) 63 pt off the picture's bottom, as on the phone.
    func duoStage(size: CGSize, barsTop: CGFloat, headerButtons: Bool, captionBottom: CGFloat = 70) -> some View {
        ZStack(alignment: .top) {
            Color.black
            media
                .frame(width: size.width, height: size.height)
                .clipped()
                .overlay { if isReplying { Color.black.opacity(0.55) } }
                .overlay(alignment: .top) {
                    LinearGradient(colors: [Color.black.opacity(0.55), .clear], startPoint: .top, endPoint: .bottom)
                        .frame(height: 170)
                        .allowsHitTesting(false)
                }
                .overlay(alignment: .bottom) {
                    if let caption = model.moment?.caption, !caption.isEmpty, model.moment?.kind != .text, !isReplying, !wordsBeside {
                        MomentsMentionCaption(caption: caption, moment: model.moment, onPerson: openMention).padding(.bottom, captionBottom)
                    }
                }
                .overlay {
                    if let pop = model.reactionPop {
                        MomentsReactionPop(emoji: pop.emoji).id(pop.id)
                    }
                }
                .contentShape(Rectangle())
                .readsLeftEdge { pressLeft = $0 }
                .gesture(pressGesture(width: size.width))
                .accessibilityAction(named: "Next Moment") { model.next() }
                .accessibilityAction(named: "Previous Moment") { model.previous() }
                .accessibilityAction(named: "Next person") { model.nextRing() }
            VStack(spacing: 0) {
                MomentsPlayingBars(model: model)
                    .padding(.horizontal, 10)
                    .padding(.top, barsTop)
                MomentsViewerHeader(
                    author: model.ring?.author,
                    isMine: model.isMine,
                    place: model.metaPlace,
                    times: model.metaTimes,
                    isVideo: model.moment?.kind == .video && model.moment?.loopSpan == nil,
                    muted: model.muted,
                    compact: isReplying,
                    showsButtons: headerButtons,
                    onBack: isCard ? onBack : nil,
                    onPlace: model.restsAtEnd ? placeAction : nil,
                    onAuthor: authorAction,
                    onSound: { model.muted.toggle() },
                    onMore: { showsMenu = true },
                    onClose: { model.close() }
                )
                .padding(.top, 9)
                MomentsViewerPills(model: model)
                // The Duo's layouts show the height as a tag under the name, without the phone's rail.
                if let height = model.shownHeight {
                    MomentsViewerHeightLine(height: height)
                }
            }
            .opacity(model.holding ? 0 : 1)
            .animation(.easeOut(duration: 0.15), value: model.holding)
        }
        .frame(width: size.width, height: size.height)
    }
}

extension MomentsViewer {
    // MARK: - The keyboard through a fold

    /// Remembers whether the reply box has the keyboard; losing it without a close (a fold) is noted with the time.
    func noteReplyFocus(_ focused: Bool) {
        if focused {
            session.replyFocused = true
            session.replyFocusDropped = nil
        } else if session.replyFocused {
            session.replyFocused = false
            session.replyFocusDropped = Date()
        }
    }

    /// A fold took the keyboard a moment ago: the reply box asks for it again, a few times while the new screen
    /// settles (closing or half folding the Duo drops it just before the screen is laid out again; lifting it off a
    /// table drops it just after). On the open Duo the card and the cover trade places: the screen that had the
    /// keyboard goes without saying it lost it, so the session still says the box has it.
    func giveReplyFocusBack() {
        guard session.wantsReplyFocusBack || session.replyFocused else { return }
        for delay in [80, 250, 500, 1000] {
            Task {
                try? await Task.sleep(for: .milliseconds(delay))
                guard session.replyFocusDropped != nil || session.replyFocused, !replyFocused else { return }
                replyFocused = true
            }
        }
    }
}
