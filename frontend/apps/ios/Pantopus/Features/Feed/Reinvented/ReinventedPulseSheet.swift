//
//  ReinventedPulseSheet.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 6 (PHASE-6 §2 A3, A4, D): on a phone the list is a sheet over the map with three rests:
//  peek (a grabber and one line, 64 pt high), half (about 45% of the height) and full (up to under the top). It moves
//  when its header is dragged or tapped (peek to half, half to full, full back to half), and in the new Pulse a drag up
//  on the list raises it too, before the list scrolls (`opensWithList`; founder, 2026-12-21); it never closes by itself.
//  A fling goes to the rest its speed points at, on the system's own spring, carrying the finger's speed. The "+" rides
//  12 pt above the sheet's top edge and steps into the header at full. While the sheet moves, nothing under it is laid
//  out again: the list keeps its rows and only its offset changes.
//  Only drawn while `pulse_reinvented` is on.
//

import SwiftUI

/// What the person moved the sheet by: its header (dragged, tapped, or VoiceOver's action), or a swipe up on the list.
enum ReinventedSheetHand {
    case header, list
}

struct ReinventedPulseSheet<Content: View, Add: View, Accessory: View>: View {
    @Binding var rest: ReinventedPulseView.Height
    /// The height the sheet moves in (the tab's, above the tab bar) and where its top stops at full.
    let height: CGFloat
    let fullTop: CGFloat
    /// The header's one line: "23 here · Live".
    let line: String
    /// Dimmed while the list's new read is out (PHASE-6 H: never an old number shown as new).
    var lineDimmed = false
    /// Small, right-aligned in the header: "Couldn’t refresh · Try again" (PHASE-6 H).
    let accessory: Accessory
    /// The list, or My Atlas.
    let content: Content
    /// A drag up on the list raises the sheet with the finger before the list scrolls (`ReinventedSheetPull`). Off: only
    /// the header moves it (the business map).
    var opensWithList = false
    /// The person chose a rest by hand, from the one it was at; never told of a rest the app chose. Nil: nobody asks.
    var onHand: ((_ from: ReinventedPulseView.Height, _ to: ReinventedPulseView.Height, _ by: ReinventedSheetHand) -> Void)?
    /// The "+" (the Studio), floating over the sheet's top edge, or in the header at full.
    let add: (_ small: Bool) -> Add

    /// The finger's travel since the drag began; zero at rest.
    @State private var dragged: CGFloat = 0
    @State private var dragging = false
    /// Drags on the list, listened to only with `opensWithList`.
    @State private var pull = ReinventedSheetPull()
    /// The rest the list already has its room for, while the sheet still springs to it.
    @State private var fitted: ReinventedPulseView.Height?

    static var peekHeight: CGFloat {
        64
    }

    /// The floating "+"'s height.
    static var addSize: CGFloat {
        58
    }

    var body: some View {
        let top = shownTop
        let visibility = contentOpacity(for: top)
        VStack(spacing: Spacing.s0) {
            header(atFull: top <= fullTop + 40)
            content
                .environment(\.reinventedSheetPull, opensWithList ? pull : nil)
                // The part of the sheet below the screen at this rest stays reachable by scrolling. It changes only at
                // a rest, never while the sheet moves.
                .safeAreaPadding(.bottom, restTop(fitted ?? rest) - fullTop)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                // A row that scrolls sideways ends with the sheet. In one half of the open Duo, where the tab bar stands beside
                // it, such a row ran on into the bar's room, over the map (the closed Duo stays as it was, for now).
                .clipShape(ReinventedSheetSides(cuts: WideLayout.isBigScreen))
                // Keep list rows hidden at peek so nothing bleeds visibly behind the translucent tab bar.
                .opacity(visibility)
                .allowsHitTesting(visibility > 0.05)
                .accessibilityHidden(rest == .peek)
                .keysRest(while: rest == .peek)
        }
        .frame(maxWidth: .infinity)
        .frame(height: max(height - fullTop, Self.peekHeight))
        .background(
            UnevenRoundedRectangle(topLeadingRadius: Radii.xl2, topTrailingRadius: Radii.xl2, style: .continuous)
                .fill(Theme.Color.appBg)
                .shadow(color: .black.opacity(0.14), radius: 10, y: -2)
                .ignoresSafeArea(edges: .bottom)
        )
        .overlay(alignment: .topTrailing) {
            if top > fullTop + 40 {
                // Its bottom 12 pt above the sheet's top edge (PHASE-6 A4); an alignment guide is not followed in an
                // overlay's conditional content, so it is moved up by its own height.
                add(false)
                    .padding(.trailing, Spacing.s4)
                    .offset(y: -(Self.addSize + Spacing.s3))
                    .transition(.opacity)
            }
        }
        .offset(y: top - fullTop)
        .frame(maxHeight: .infinity, alignment: .bottom)
        .onChange(of: [height, fullTop], initial: true) { _, _ in listenToList() }
        .onChange(of: rest) { _, _ in fitted = nil }
        .accessibilityIdentifier("reinventedPulse.sheet")
    }

    // MARK: - The header, a handle of its own

    private func header(atFull: Bool) -> some View {
        HStack(spacing: Spacing.s2) {
            VStack(spacing: 6) {
                Capsule()
                    .fill(Theme.Color.appBorder)
                    .frame(width: 36, height: 5)
                Text(line)
                    .pulseFont(sized: 13, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .opacity(lineDimmed ? 0.45 : 1)
                    .animation(.easeOut(duration: 0.15), value: lineDimmed)
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, Spacing.s4)
            }
            .padding(.top, Spacing.s2)
            .padding(.bottom, Spacing.s2)
            .accessibilityElement(children: .combine)
            .accessibilityLabel(line)
            .accessibilityValue(spokenRest)
            .accessibilityHint("Swipe up or down to show more or less of the list")
            .accessibilityAddTraits(.isButton)
            .accessibilityAdjustableAction { direction in
                switch direction {
                case .increment: choose(higher(than: rest))
                case .decrement: choose(lower(than: rest))
                @unknown default: break
                }
            }
            .accessibilityAction { tap() }
            .accessibilityIdentifier("reinventedPulse.handle")
            // Its own control, beside the line: not part of the handle.
            .overlay(alignment: .bottomTrailing) {
                accessory.padding(.trailing, atFull ? 0 : Spacing.s3)
            }
            if atFull {
                add(true)
                    .padding(.trailing, Spacing.s3)
                    .transition(.opacity)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 52)
        .contentShape(Rectangle())
        // One owner for a touch on the header: it moves the sheet, or, barely moved, it is a tap. The "+" inside is a
        // button of its own and keeps its touches.
        .gesture(handle)
    }

    private var handle: some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .global)
            .onChanged { value in
                if !dragging, abs(value.translation.height) < 4 { return }
                dragging = true
                dragged = value.translation.height
            }
            .onEnded { value in
                guard dragging else {
                    tap()
                    return
                }
                dragging = false
                let from = restTop(rest) + value.translation.height
                let projected = restTop(rest) + value.predictedEndTranslation.height
                choose(moves.nearest(to: projected, of: ReinventedPulseView.Height.phone), speed: value.velocity.height, from: from)
            }
    }

    /// A tap on the header: peek to half, half to full, full back to half.
    private func tap() {
        choose(rest == .peek ? .half : rest == .half ? .full : .half)
    }

    /// The header's hand chose a rest.
    private func choose(_ next: ReinventedPulseView.Height, speed: CGFloat = 0, from: CGFloat? = nil) {
        onHand?(rest, next, .header)
        moves.settle(on: next, speed: speed, from: from ?? shownTop)
    }

    // MARK: - The list, raising it

    /// What `pull` is given holds the sheet's two values, never the sheet: that holds `pull`, and the two would keep each
    /// other for good.
    private func listenToList() {
        guard opensWithList else { return }
        let (moves, onHand, fitted) = (moves, onHand, $fitted)
        pull.room = { moves.top(of: moves.rest.wrappedValue) - moves.fullTop }
        pull.raised = { moves.dragged.wrappedValue = -$0 }
        pull.released = { raised, speed, fits in
            let began = moves.rest.wrappedValue
            let next = moves.next(raised: raised, speed: speed)
            // In one step, before the spring: with it, every frame laid the list out again and held it in place under the next
            // swipe. A list scrolled past its new end still goes back with the spring.
            if fits, next != began { fitted.wrappedValue = next }
            moves.settle(on: next, speed: speed, from: moves.top(of: began) - raised)
            if next != began { onHand?(began, next, .list) }
        }
    }

    private var moves: ReinventedSheetMoves {
        ReinventedSheetMoves(rest: $rest, dragged: $dragged, height: height, fullTop: fullTop)
    }

    // MARK: - Rests

    /// Where the sheet's top is now: its rest plus the finger, held between full and peek with a little give.
    private var shownTop: CGFloat {
        let raw = restTop(rest) + dragged
        let low = fullTop, high = height - Self.peekHeight
        if raw < low { return low - (low - raw) * 0.25 }
        if raw > high { return high + (raw - high) * 0.25 }
        return raw
    }

    /// 0 at peek so clipped list items never bleed behind the tab bar; fades in smoothly over the first 56 pt of drag.
    private func contentOpacity(for top: CGFloat) -> Double {
        let peekTop = restTop(.peek)
        let ramp = max(min(peekTop - restTop(.half), 56), 1)
        return min(max(Double((peekTop - top) / ramp), 0), 1)
    }

    private func restTop(_ height: ReinventedPulseView.Height) -> CGFloat {
        moves.top(of: height)
    }

    /// Where the sheet's top rests, in a height: what the map shows ends there (PHASE-6 B).
    static func top(of rest: ReinventedPulseView.Height, in height: CGFloat, fullTop: CGFloat) -> CGFloat {
        switch rest {
        case .full: fullTop
        case .half: max(fullTop, height * 0.55)
        case .peek: max(fullTop, height - peekHeight)
        }
    }

    private func higher(than height: ReinventedPulseView.Height) -> ReinventedPulseView.Height {
        height == .peek ? .half : .full
    }

    private func lower(than height: ReinventedPulseView.Height) -> ReinventedPulseView.Height {
        height == .full ? .half : .peek
    }

    private var spokenRest: String {
        switch rest {
        case .peek: "The map, with the list lowered"
        case .half: "Half the screen"
        case .full: "The whole screen"
        }
    }
}

/// Between the sheet's two sides, with no top or bottom of its own: under the tab bar below it the list shows as before.
/// Nothing is cut unless `cuts`: one view either way, so a fold keeps the list where it was.
private struct ReinventedSheetSides: Shape {
    let cuts: Bool

    func path(in rect: CGRect) -> Path {
        Path(rect.insetBy(dx: cuts ? 0 : -10000, dy: -10000))
    }
}

/// The sheet's rests and how it goes from one to another, for its header's drag and for the list's (`ReinventedSheetPull`).
@MainActor
private struct ReinventedSheetMoves {
    let rest: Binding<ReinventedPulseView.Height>
    /// The finger's travel since the drag began.
    let dragged: Binding<CGFloat>
    let height: CGFloat
    let fullTop: CGFloat

    func top(of rest: ReinventedPulseView.Height) -> CGFloat {
        ReinventedPulseSheet<EmptyView, EmptyView, EmptyView>.top(of: rest, in: height, fullTop: fullTop)
    }

    func nearest(to point: CGFloat, of rests: [ReinventedPulseView.Height]) -> ReinventedPulseView.Height {
        rests.min { abs(top(of: $0) - point) < abs(top(of: $1) - point) } ?? rest.wrappedValue
    }

    /// The rest to go to as the finger leaves the list: the header's rule, the nearest one or where a fling points, but never
    /// lower than the one the drag began at. Raised all the way it is open, and the list goes on gliding by itself.
    func next(raised: CGFloat, speed: CGFloat) -> ReinventedPulseView.Height {
        let began = top(of: rest.wrappedValue)
        let from = began - raised
        let higher = ReinventedPulseView.Height.phone.filter { top(of: $0) <= began + 0.5 }
        // A fling's reach, as `DragGesture` predicts it: a quarter of a second at its speed.
        return from <= fullTop + 0.5 ? .full : nearest(to: from + speed / 4, of: higher)
    }

    /// To a rest on the system's spring (response 0.35, damping 0.86), carrying the finger's speed.
    func settle(on next: ReinventedPulseView.Height, speed: CGFloat, from: CGFloat) {
        let distance = top(of: next) - from
        let velocity = abs(distance) > 1 ? max(min(Double(speed / distance), 12), -12) : 0
        withAnimation(.interpolatingSpring(duration: 0.35, bounce: 0.14, initialVelocity: velocity)) {
            rest.wrappedValue = next
            dragged.wrappedValue = 0
        }
    }
}
