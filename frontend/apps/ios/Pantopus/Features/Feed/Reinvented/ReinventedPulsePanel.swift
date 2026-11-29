//
//  ReinventedPulsePanel.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 6 (PHASE-6 §2 E and §8 M, the founder's points 8 and 9 and his words of 16:35): on a
//  screen 700 pt wide or more (an iPad either way up, the open iPhone Duo) the map is the whole screen and the list is a
//  window floating on it: 380 pt wide (340 on an iPad upright under 800 pt), rounded and frosted, from 12 pt under the
//  top line to 12 pt above the bottom, at the left to begin with. Its header is its handle: dragged, the window follows
//  the finger anywhere over the map and stays where it is let go (`ReinventedPulseWindowArea` holds it on the screen
//  and settles it against an edge it was dropped near); a double tap sends it home. A handle at its bottom makes it
//  shorter or full again. Where it was left is kept for upright and for sideways apart. Scrolling inside it never moves
//  it. A tab on its header folds it away to a 28 pt peek at the left and back. The rail of round buttons stays at the
//  right; only the part of the map the window leaves uncovered counts as "on the map". Narrower (a phone upright, an
//  iPad window beside another app under 700 pt) Pulse keeps the phone's sheet (`ReinventedPulseSheet`). Only drawn
//  while `pulse_reinvented` is on.
//

import SwiftUI

/// From what width the list is a window over the map.
enum ReinventedPulseColumns {
    static let panelFrom: CGFloat = 700
    static let margin: CGFloat = 12
    static let peek: CGFloat = 28

    static func fits(width: CGFloat) -> Bool {
        width >= panelFrom
    }

    /// From what screen width the tab's reading column leaves the new Pulse the whole width.
    static var widensFrom: CGFloat {
        panelFrom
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
    /// "No place", beside the line.
    let accessory: Accessory
    /// The list, or My Atlas.
    let content: Content
    let add: Add
    /// The rail of round buttons at the map's right edge.
    let rail: Rail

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
    private let place = ReinventedPulseWindowPlace.shared

    private var area: ReinventedPulseWindowArea {
        ReinventedPulseWindowArea(size: size, top: top, hinge: fold)
    }

    var body: some View {
        let area = area
        ZStack(alignment: .topLeading) {
            rail
                .padding(.top, Spacing.s16)
                .padding(.trailing, Spacing.s3)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
            window(in: area)
                .offset(x: shownOrigin(in: area).x, y: shownOrigin(in: area).y)
            header
                .frame(width: area.width + 2 * ReinventedPulseColumns.margin, alignment: .leading)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .readsMomentsDuoScreen($duo)
        .onAppear { readKept(in: area) }
        // Turned, or the pills under the top line came or went: this way up's place, held in the new room.
        .onChange(of: area) { _, now in readKept(in: now) }
        .onChange(of: kept) { _, _ in report(in: self.area) }
        .onChange(of: folded) { _, _ in report(in: self.area) }
        .onDisappear { place.rested(nil) }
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
        if folded { return CGPoint(x: ReinventedPulseColumns.peek - area.width, y: rest.y) }
        guard moving else { return rest }
        return area.clamp(CGPoint(x: rest.x + moved.width, y: rest.y + moved.height))
    }

    private func readKept(in area: ReinventedPulseWindowArea) {
        if keptWide != area.wide {
            keptWide = area.wide
            kept = place.kept(wide: area.wide)
        }
        report(in: area)
    }

    /// The window's frame at rest, for the list that follows the map and for a post's window to open beside it.
    private func report(in area: ReinventedPulseWindowArea) {
        let origin = restOrigin(in: area)
        let height = restHeight(in: area)
        place.rested(folded
            ? CGRect(x: 0, y: origin.y, width: ReinventedPulseColumns.peek, height: height)
            : CGRect(origin: origin, size: CGSize(width: area.width, height: height)))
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
        .overlay(alignment: .topTrailing) { foldTab }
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

    /// The tab on the header's right: folds the window away to a peek at the left, and back.
    private var foldTab: some View {
        Button {
            withAnimation(.interpolatingSpring(duration: 0.35, bounce: 0.14)) { folded.toggle() }
        } label: {
            Icon(folded ? .chevronRight : .chevronLeft, size: 16, strokeWidth: 2.4, color: Theme.Color.appText)
                .frame(width: ReinventedPulseColumns.peek, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .frame(width: 44, height: 44, alignment: .trailing)
        .padding(.top, 8)
        .accessibilityLabel(folded ? "Show the list" : "Fold the list away")
        .accessibilityIdentifier("reinventedPulse.panel.fold")
    }
}
