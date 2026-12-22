//
//  ReinventedPulsePanel.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 6 (PHASE-6 §2 E and §8 M, the founder's points 8 and 9 and his words of 16:35): on a
//  screen 660 pt wide or more (an iPad either way up, the open iPhone Duo) the map is the whole screen and the list is a
//  window floating on it: 380 pt wide (340 on an iPad upright under 800 pt), rounded and frosted, from 12 pt under the
//  top line to 12 pt above the bottom, at the left to begin with. Its header is its handle: dragged, the window follows
//  the finger anywhere over the map and stays where it is let go (`ReinventedPulseWindowArea` holds it on the screen
//  and settles it against an edge it was dropped near); a double tap sends it home. A handle at its bottom makes it
//  shorter or full again. Where it was left is kept for upright and for sideways apart. Scrolling inside it never moves
//  it. In and out by a swipe (§8 N): a swipe in from the screen's left edge brings it back to where it was; a fling of
//  its header toward an edge, a swipe from inside the left 24 pt back out, its put-away button or ⌘L put it away, and a
//  28 pt tab with the count stays at that edge (a tap brings it back). A swipe in from the right edge brings Filters
//  (`onFilters`). The rail of round buttons stays at the right; only the part of the map the window leaves uncovered
//  counts as "on the map". Narrower (a phone upright, an
//  iPad window beside another app under 660 pt) Pulse keeps the phone's sheet (`ReinventedPulseSheet`). Only drawn
//  while `pulse_reinvented` is on.
//

import SwiftUI

/// From what width the list is a window over the map.
enum ReinventedPulseColumns {
    /// A Moment or post opened from the new Pulse plays in its own window over the map from here (its card needs a
    /// phone's 375 pt beside or over its column); the Business map's panel uses it too.
    static let panelFrom: CGFloat = 700
    /// The new Pulse's list as a window over the map: from 660 pt, set from the measured widths (big screens build,
    /// 2026-12-20), so the open iPhone Duo held upright (669 pt) and a 13-inch iPad's half of the screen held sideways
    /// (683 pt) get it as wider screens do; narrower iPad windows (600 pt and under) and phones keep the phone's sheet.
    /// Moments there still open in today's viewer (`panelFrom`).
    static let listWindowFrom: CGFloat = 660
    static let margin: CGFloat = 12
    static let peek: CGFloat = 28

    static func fits(width: CGFloat) -> Bool {
        width >= panelFrom
    }

    /// The new Pulse's list floats as a window over the map (`listWindowFrom`).
    static func listWindowFits(width: CGFloat) -> Bool {
        width >= listWindowFrom
    }

    /// From what screen width the tab's reading column leaves the new Pulse the whole width.
    static var widensFrom: CGFloat {
        listWindowFrom
    }
}

struct ReinventedPulsePanel<Header: View, Accessory: View, Content: View, Add: View, Rail: View>: View {
    @Binding var folded: Bool
    /// The Pulse view's size, and where the window's top goes highest (12 pt under the top line and its pills).
    let size: CGSize
    let top: CGFloat
    /// The top line and its pills, at the top left (they stay when the window folds: the side menu is always there).
    let header: Header
    /// "23 here · Live", the window's handle.
    let line: String
    /// Dimmed while the list's new read is out (PHASE-6 H).
    var lineDimmed = false
    /// "Couldn’t refresh · Try again", beside the line.
    let accessory: Accessory
    /// The list, or My Atlas.
    let content: Content
    let add: Add
    /// The rail of round buttons at the map's right edge.
    let rail: Rail
    let place: ReinventedPulseWindowPlace
    /// A swipe in from the screen's right edge: Filters as a card at the right (PHASE-6 §8 N).
    let onFilters: () -> Void

    /// Where the window was left for this way up (nil: home, full height), and which way up that was read for.
    @State private var kept: ReinventedPulseWindowPlace.Kept?
    @State private var keptWide: Bool?
    /// The finger on the header (moving the window) or on the bottom handle (its height); zero at rest.
    @State private var moved: CGSize = .zero
    @State private var moving = false
    @State private var stretched: CGFloat = 0
    @State private var stretching = false
    /// The header's last tap, for the double tap that sends the window home (counted by hand: no recogniser waits).
    @State private var lastTap: Date?
    /// How the iPhone Duo is held, read as the Moments tab reads it (today's `MomentsDuoScreen`, unedited): the
    /// window rests off the fold while it is open.
    @State private var duo = MomentsDuoScreen()
    /// Put away at the right edge (else the left).
    @State private var awayRight = false
    /// Made with the panel, so it hears the keyboard's first show.
    private let keyboard = ReinventedPulseKeyboard.shared
    @Environment(\.appSceneID) private var sceneID

    private var area: ReinventedPulseWindowArea {
        ReinventedPulseWindowArea(size: size, top: top, hinge: fold)
    }

    var body: some View {
        let area = area
        ZStack(alignment: .topLeading) {
            // Under the rail and the window: each takes its own touches, the edges take the rest of theirs.
            edgeSwipes(in: area)
            rail
                .padding(.top, Spacing.s16)
                .padding(.trailing, Spacing.s3)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
            window(in: area)
                .offset(x: shownOrigin(in: area).x, y: shownOrigin(in: area).y)
            if folded { awayTab(in: area) }
            header
                .frame(width: area.topLineWidth, alignment: .leading)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .readsMomentsDuoScreen($duo)
        .onAppear { readKept(in: area) }
        // Turned, or the pills under the top line came or went: this way up's place, held in the new room.
        .onChange(of: area) { was, now in readKept(in: now, shorterOnly: was.size.width == now.size.width) }
        .onChange(of: kept) { _, _ in report(in: self.area) }
        .onChange(of: folded) { _, _ in report(in: self.area) }
        .onDisappear { place.rested(nil) }
        // ⌘L on an iPad with a keyboard: the list in and out.
        .unseenShortcut("Show or put away the list", KeyboardShortcut("l")) { folded ? bringIn() : putAway(right: awayRight) }
    }

    // MARK: - Where it is

    /// The open Duo's fold in this view's points (the screen's, less the safe area's corner); nil elsewhere.
    private var fold: CGRect? {
        guard duo.pose.isOpen, let fold = duo.fold else { return nil }
        return fold.offsetBy(dx: -duo.insets.leading, dy: -duo.insets.top)
    }

    /// The height the person gave it (full at first).
    private func wantedHeight(in area: ReinventedPulseWindowArea) -> CGFloat {
        area.height(for: CGFloat(kept?.height ?? 1))
    }

    private func restOrigin(in area: ReinventedPulseWindowArea) -> CGPoint {
        guard let kept else { return area.home }
        return area.offFold(area.clamp(area.origin(of: CGPoint(x: kept.x, y: kept.y))), wanted: wantedHeight(in: area))
    }

    /// The height it has where it rests: what it wants, as far as the room under it allows.
    private func restHeight(in area: ReinventedPulseWindowArea) -> CGFloat {
        area.height(wanted: wantedHeight(in: area), at: restOrigin(in: area).y)
    }

    /// The room under the window's top, to the bottom margin.
    private func room(in area: ReinventedPulseWindowArea) -> CGFloat {
        area.size.height - ReinventedPulseWindowArea.margin - restOrigin(in: area).y
    }

    private func shownHeight(in area: ReinventedPulseWindowArea) -> CGFloat {
        let rest = restHeight(in: area)
        guard stretching else { return rest }
        return min(max(rest + stretched, ReinventedPulseWindowArea.shortest), room(in: area))
    }

    private func shownOrigin(in area: ReinventedPulseWindowArea) -> CGPoint {
        let rest = restOrigin(in: area)
        // Put away: wholly off the screen at its edge (its shadow too, and past the open Duo's side strip, which lies
        // outside this view's safe area); the tab stays.
        if folded { return CGPoint(x: awayRight ? area.size.width + area.width : -area.width - 16, y: rest.y) }
        guard moving else { return rest }
        return area.clamp(CGPoint(x: rest.x + moved.width, y: rest.y + moved.height))
    }

    private func readKept(in area: ReinventedPulseWindowArea, shorterOnly: Bool = false) {
        if keptWide != area.wide {
            keptWide = area.wide
            kept = place.kept(wide: area.wide)
        }
        report(in: area, shorterOnly: shorterOnly)
    }

    /// The window's frame at rest, for the list that follows the map and for a post's window to open beside it.
    private func report(in area: ReinventedPulseWindowArea, shorterOnly: Bool = false) {
        let origin = restOrigin(in: area)
        let height = restHeight(in: area)
        let frame = folded
            ? CGRect(
                x: awayRight ? area.size.width - ReinventedPulseColumns.peek : 0,
                y: tabTop(in: area),
                width: ReinventedPulseColumns.peek,
                height: ReinventedPulseWindowArea.tab
            )
            : CGRect(origin: origin, size: CGSize(width: area.width, height: height))
        // A turn later, as the keyboard's shorter room can be laid out before it is announced: while it is up the window
        // rests where it was, so the list beside it keeps its place; when it goes, the room and the frame are as before.
        // While another of the app's windows is typed in, only a shorter room isn't noted: that keyboard can lie here too.
        Task { @MainActor [place, keyboard, sceneID] in
            let elsewhere = AppScenes.windowScenes.count > 1 && !TextEditingState.shared.isEditing(in: sceneID)
            if !keyboard.up || (elsewhere && !shorterOnly) { place.rested(frame) }
        }
    }

    /// Let go at `origin`, wanting `wanted` high: settled, kept for this way up, and moved there on the system's spring.
    private func rest(at origin: CGPoint, wanted: CGFloat, in area: ReinventedPulseWindowArea) {
        let settled = area.settle(origin, wanted: wanted)
        let share = area.share(of: settled)
        let next = ReinventedPulseWindowPlace.Kept(
            x: Double(share.x), y: Double(share.y), height: Double(wanted / max(area.fullHeight, 1))
        )
        withAnimation(.interpolatingSpring(duration: 0.35, bounce: 0.14)) {
            kept = next
            moving = false
            moved = .zero
            stretching = false
            stretched = 0
        }
        place.keep(next, wide: area.wide)
    }

    // MARK: - The window

    private func window(in area: ReinventedPulseWindowArea) -> some View {
        let atRest = restHeight(in: area)
        let shape = RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
        return VStack(spacing: Spacing.s0) {
            handle(in: area)
            content
                .opacity(folded ? 0 : 1)
                .allowsHitTesting(!folded)
                .accessibilityHidden(folded)
                .keysRest(while: folded)
                // Laid out at its rest height only: while the bottom handle is dragged the window's edge moves over it,
                // and the list is laid out again once, when it is let go.
                .frame(
                    height: max(atRest - ReinventedPulseWindowArea.header - ReinventedPulseWindowArea.footer, 0),
                    alignment: .top
                )
            Spacer(minLength: 0)
        }
        .frame(width: area.width, height: shownHeight(in: area), alignment: .top)
        .background(shape.fill(.regularMaterial))
        .overlay(alignment: .bottom) { footer }
        .clipShape(shape)
        .shadow(color: .black.opacity(0.16), radius: 12, y: 3)
        .overlay(alignment: .topTrailing) { putAwayButton(in: area) }
        .overlay(alignment: .bottomTrailing) {
            if !folded {
                add
                    .padding(.trailing, Spacing.s4)
                    .padding(.bottom, ReinventedPulseWindowArea.footer + Spacing.s2)
            }
        }
        .overlay(alignment: .bottom) {
            if !folded { stretchArea(in: area) }
        }
        .accessibilityIdentifier("reinventedPulse.panel")
    }

    /// The header: the grabber and the line, the window's only handle (PHASE-6 §8 M). A tap is a tap; two close
    /// together send the window home.
    private func handle(in area: ReinventedPulseWindowArea) -> some View {
        VStack(spacing: 1) {
            Capsule()
                .fill(Theme.Color.appBorder)
                .frame(width: 36, height: 5)
                .padding(.top, 6)
            HStack(spacing: Spacing.s2) {
                Text(line)
                    .pulseFont(sized: 13, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .opacity(lineDimmed ? 0.45 : 1)
                    .lineLimit(1)
                    .accessibilityIdentifier("reinventedPulse.panel.line")
                Spacer(minLength: 0)
                accessory
            }
            .padding(.leading, Spacing.s4)
            .padding(.trailing, ReinventedPulseColumns.peek + Spacing.s1)
            .frame(minHeight: 44)
        }
        .frame(height: ReinventedPulseWindowArea.header, alignment: .top)
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
        .gesture(move(in: area))
        .accessibilityElement(children: .contain)
        .accessibilityAction(named: "Move the list back to the left") { home(in: area) }
        .accessibilityIdentifier("reinventedPulse.panel.handle")
    }

    private func move(in area: ReinventedPulseWindowArea) -> some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .global)
            .onChanged { value in
                guard !folded else { return }
                if !moving, hypot(value.translation.width, value.translation.height) < 4 { return }
                moving = true
                moved = value.translation
            }
            .onEnded { value in
                guard moving else {
                    tapped(in: area)
                    return
                }
                let origin = restOrigin(in: area)
                // Flung toward an edge, sideways and fast: put away at that edge (PHASE-6 §8 N) once the fling would carry
                // at least half the window past it.
                let flungTo = origin.x + value.predictedEndTranslation.width + area.width / 2
                if abs(value.velocity.width) > 700, abs(value.translation.width) > abs(value.translation.height),
                   flungTo < 0 || flungTo > area.size.width {
                    putAway(right: flungTo > area.size.width)
                    return
                }
                let dropped = area.clamp(CGPoint(x: origin.x + value.translation.width, y: origin.y + value.translation.height))
                rest(at: dropped, wanted: wantedHeight(in: area), in: area)
            }
    }

    private func tapped(in area: ReinventedPulseWindowArea) {
        let now = Date()
        if let lastTap, now.timeIntervalSince(lastTap) < 0.35 {
            self.lastTap = nil
            home(in: area)
        } else {
            lastTap = now
        }
    }

    /// Home: the left, under the top line, at the height it has.
    private func home(in area: ReinventedPulseWindowArea) {
        guard !folded else { return }
        rest(at: area.home, wanted: wantedHeight(in: area), in: area)
    }

    /// The bottom handle, drawn: a grabber in a thin band.
    private var footer: some View {
        Capsule()
            .fill(Theme.Color.appBorder)
            .frame(width: 36, height: 4)
            .frame(maxWidth: .infinity)
            .frame(height: ReinventedPulseWindowArea.footer)
            .background(.regularMaterial)
            .accessibilityHidden(true)
    }

    /// The bottom handle to the finger: 160 by 44 over the band (a little over the last row's middle).
    private func stretchArea(in area: ReinventedPulseWindowArea) -> some View {
        Color.clear
            .frame(width: 160, height: 44)
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0, coordinateSpace: .global)
                    .onChanged { value in
                        if !stretching, abs(value.translation.height) < 4 { return }
                        stretching = true
                        stretched = value.translation.height
                    }
                    .onEnded { value in
                        guard stretching else { return }
                        let space = room(in: area)
                        var height = min(
                            max(restHeight(in: area) + value.translation.height, ReinventedPulseWindowArea.shortest),
                            space
                        )
                        // Pulled to the bottom: it wants the full height again (and has what the room gives).
                        if space - height < ReinventedPulseWindowArea.snap { height = area.fullHeight }
                        rest(at: restOrigin(in: area), wanted: height, in: area)
                    }
            )
            .accessibilityElement()
            .accessibilityLabel("The list's height")
            .accessibilityAdjustableAction { direction in
                let step = ReinventedPulseWindowArea.row * 2
                let now = restHeight(in: area)
                let next = direction == .increment ? now + step : now - step
                let wanted = min(max(next, ReinventedPulseWindowArea.shortest), area.fullHeight)
                rest(at: restOrigin(in: area), wanted: wanted, in: area)
            }
            .accessibilityIdentifier("reinventedPulse.panel.height")
    }
}

// MARK: - In and out by a swipe (PHASE-6 §8 N)

extension ReinventedPulsePanel {
    /// On the header's right: puts the window away at the nearer side (PHASE-6 §8 N; also a target for VoiceOver).
    private func putAwayButton(in area: ReinventedPulseWindowArea) -> some View {
        let right = restOrigin(in: area).x + area.width / 2 > area.size.width / 2
        return Button {
            putAway(right: right)
        } label: {
            Icon(right ? .chevronRight : .chevronLeft, size: 16, strokeWidth: 2.4, color: Theme.Color.appText)
                .frame(width: ReinventedPulseColumns.peek, height: 44)
                .contentShape(Rectangle())
                .pointerHighlight(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .frame(width: 44, height: 44, alignment: .trailing)
        .padding(.top, 8)
        .accessibilityLabel("Put the list away")
        .accessibilityIdentifier("reinventedPulse.panel.fold")
    }

    /// Put away: a 28 pt tab with the count at that edge, where the window was; a tap brings it back.
    private func awayTab(in area: ReinventedPulseWindowArea) -> some View {
        let inner = Radii.lg
        let shape = UnevenRoundedRectangle(
            topLeadingRadius: awayRight ? inner : 0,
            bottomLeadingRadius: awayRight ? inner : 0,
            bottomTrailingRadius: awayRight ? 0 : inner,
            topTrailingRadius: awayRight ? 0 : inner,
            style: .continuous
        )
        return Button(action: bringIn) {
            VStack(spacing: 4) {
                Icon(awayRight ? .chevronLeft : .chevronRight, size: 14, strokeWidth: 2.4, color: Theme.Color.appText)
                if let count {
                    Text(count)
                        .pulseFont(sized: 12, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                }
            }
            .frame(width: ReinventedPulseColumns.peek, height: ReinventedPulseWindowArea.tab)
            .background(shape.fill(.regularMaterial))
            .shadow(color: .black.opacity(0.14), radius: 6, y: 2)
            // 44 to the finger: the drawing at the edge, the rest inward.
            .frame(width: 44, alignment: awayRight ? .trailing : .leading)
            .contentShape(Rectangle())
            .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .offset(x: awayRight ? area.size.width - 44 : 0, y: tabTop(in: area))
        .transition(.opacity)
        .accessibilityLabel(count.map { "Show the list, \($0) here" } ?? "Show the list")
        .accessibilityIdentifier("reinventedPulse.panel.tab")
    }

    /// The tab's top: level with the middle of where the window was, so at the right it stays clear of the rail of
    /// round buttons and, on the open Duo, of the clock at the top corner; never under the top line or the bottom.
    private func tabTop(in area: ReinventedPulseWindowArea) -> CGFloat {
        let middle = restOrigin(in: area).y + restHeight(in: area) / 2 - ReinventedPulseWindowArea.tab / 2
        let low = area.size.height - ReinventedPulseWindowArea.tab - ReinventedPulseWindowArea.margin
        return min(max(middle, area.top + ReinventedPulseWindowArea.rail * 4), max(low, area.top))
    }

    /// The count at the head of the line ("23" of "23 here · Tonight"), for the tab.
    private var count: String? {
        guard let first = line.split(separator: " ").first, first.first?.isNumber == true else { return nil }
        return String(first)
    }

    /// The screen's edges, 24 pt each, under the window and the rail (PHASE-6 §8 N): from the left a swipe in brings the
    /// list back and a swipe back out puts it away; from the right a swipe in brings Filters. Only these swipes: a touch
    /// that does not move sideways does nothing here.
    private func edgeSwipes(in area: ReinventedPulseWindowArea) -> some View {
        let edge = ReinventedPulseWindowArea.edge
        return HStack(spacing: 0) {
            Color.clear
                .frame(width: edge)
                .contentShape(Rectangle())
                .gesture(
                    // 6 pt: at home the window leaves only the edge's outer 12 pt to this strip, so a flick back out
                    // from there is short.
                    DragGesture(minimumDistance: 6, coordinateSpace: .global)
                        .onEnded { value in
                            let sideways = abs(value.translation.width) > abs(value.translation.height)
                            if sideways, value.translation.width > 40, folded {
                                bringIn()
                            } else if sideways, value.translation.width < -6, !folded {
                                putAway(right: false)
                            }
                        }
                )
                .accessibilityHidden(true)
            Spacer(minLength: 0)
                .allowsHitTesting(false)
            Color.clear
                .frame(width: edge)
                .contentShape(Rectangle())
                .gesture(
                    DragGesture(minimumDistance: 8, coordinateSpace: .global)
                        .onEnded { value in
                            if value.translation.width < -40, abs(value.translation.width) > abs(value.translation.height) {
                                onFilters()
                            }
                        }
                )
                .accessibilityHidden(true)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding(.top, area.top)
        // To the screen's own edges: on the open Duo the side tab bar keeps room at the right, and a swipe from the
        // screen's edge above or below it must still reach this strip.
        .ignoresSafeArea(.container, edges: .horizontal)
    }

    private func putAway(right: Bool) {
        withAnimation(.interpolatingSpring(duration: 0.35, bounce: 0.14)) {
            awayRight = right
            folded = true
            moving = false
            moved = .zero
        }
    }

    private func bringIn() {
        withAnimation(.interpolatingSpring(duration: 0.35, bounce: 0.14)) { folded = false }
    }
}
