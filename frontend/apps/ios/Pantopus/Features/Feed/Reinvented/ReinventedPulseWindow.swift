//
//  ReinventedPulseWindow.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 6 (PHASE-6 §8 M, the founder's words of 2026-11-28 16:35): on a screen 660 pt wide or more
//  the map is the whole screen and the list is a window floating on it. Its header moves it anywhere over the map; let
//  go, it stays (wholly on the screen, taking the height it wants as far as the room under it allows; within 24 pt of an
//  edge it settles against it, 12 pt off, and on the right beside the rail). A handle at its bottom makes it shorter
//  (down to its header and three rows) or full again. Where it was left is kept on this device, per person, for upright and for sideways
//  apart. This
//  file holds the window's room and its kept place; `ReinventedPulsePanel` draws it. Only used while `pulse_reinvented`
//  is on.
//

import MapKit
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

/// The room the list window moves in: the Pulse view's size and where the top line ends.
struct ReinventedPulseWindowArea: Equatable {
    /// The Pulse view (inside the safe area).
    let size: CGSize
    /// Where the window's top may go highest: 12 pt under the top line and its pills.
    let top: CGFloat
    /// The iPhone Duo's fold across the view, open flat or half folded, in the view's own points; nil closed and on
    /// every other screen. No window rests across it (PHASE-6 §8 P).
    var hinge: CGRect?

    static let margin: CGFloat = 12
    /// Within this of an edge, a window let go settles against it.
    static let snap: CGFloat = 24
    /// The header: the grabber and "23 here · Tonight", the window's handle.
    static let header: CGFloat = 56
    /// The bottom handle's band.
    static let footer: CGFloat = 24
    /// About one row of the list.
    static let row: CGFloat = 64
    /// The screen's edges where a swipe in starts (PHASE-6 §8 N).
    static let edge: CGFloat = 24
    /// The tab a window put away leaves at its edge.
    static let tab: CGFloat = 64
    /// Filters as a card at the right.
    static let filtersWidth: CGFloat = 360
    /// The rail of round buttons at the right (44 to the finger, 12 from the edge): the window settles beside it.
    static let rail: CGFloat = 56

    /// Upright or sideways: each keeps its own place.
    var wide: Bool {
        size.width > size.height
    }

    /// 380 pt; 340 on an iPad upright under 800 pt wide; never more than half the width. Across the open Duo's fold
    /// (held wide), no more than one screen holds beside it (the right one up to the rail), so it rests on either.
    var width: CGFloat {
        let wanted: CGFloat = !wide && size.width < 800 ? 340 : 380
        var room = size.width / 2 - 2 * Self.margin
        if let fold = verticalFold {
            room = min(fold.minX - 2 * Self.margin, size.width - Self.rail - fold.maxX - 2 * Self.margin)
        }
        return max(min(wanted, room), 240)
    }

    /// The top line's width, as before the window moved: up to 380 pt and 12 pt each side, within the left half (on
    /// the open Duo the window may be narrower, the top line is not).
    var topLineWidth: CGFloat {
        min(380, size.width / 2 - 2 * Self.margin) + 2 * Self.margin
    }

    /// The hinge when it runs down the view (the Duo held wide).
    private var verticalFold: CGRect? {
        hinge.flatMap { $0.height >= $0.width ? $0 : nil }
    }

    /// The hinge when it runs across the view (the Duo held tall).
    private var acrossFold: CGRect? {
        hinge.flatMap { $0.width > $0.height ? $0 : nil }
    }

    /// From 12 pt under the top line to 12 pt above the bottom.
    var fullHeight: CGFloat {
        max(size.height - top - Self.margin, Self.shortest)
    }

    /// The header and three rows.
    static var shortest: CGFloat {
        header + 3 * row + footer
    }

    var home: CGPoint {
        CGPoint(x: Self.margin, y: top)
    }

    /// The window's height for a kept share of the full height (1 = full).
    func height(for share: CGFloat) -> CGFloat {
        min(max(share * fullHeight, Self.shortest), fullHeight)
    }

    /// Held on the screen: the whole window (its header never leaves), with room under it for its shortest height.
    func clamp(_ origin: CGPoint) -> CGPoint {
        CGPoint(
            x: min(max(origin.x, 0), max(size.width - width, 0)),
            y: min(max(origin.y, top), max(size.height - Self.margin - Self.shortest, top))
        )
    }

    /// The height of a window whose top is at `y`: what it wants, as far as the room under it allows (so its bottom
    /// handle and the "+" never go under the bottom edge).
    func height(wanted: CGFloat, at y: CGFloat) -> CGFloat {
        // Above a fold that runs across, the room ends at the fold.
        let bottom = acrossFold.map { $0.minY > y ? $0.minY : size.height } ?? size.height
        return min(wanted, max(bottom - Self.margin - y, Self.shortest))
    }

    /// Where a window let go at `origin` comes to rest: on the screen, and against an edge it was dropped within 24 pt
    /// of (12 pt off it; on the right the rail's column is the edge, so the window never covers the rail at rest).
    func settle(_ origin: CGPoint, wanted: CGFloat) -> CGPoint {
        var point = clamp(origin)
        if point.x < Self.snap { point.x = Self.margin }
        let besideRail = size.width - Self.rail
        if point.x + width > besideRail - Self.snap { point.x = max(besideRail - Self.margin - width, Self.margin) }
        if point.y - top < Self.snap { point.y = top }
        let fitted = height(wanted: wanted, at: point.y)
        if point.y + fitted > size.height - Self.margin - Self.snap { point.y = max(size.height - Self.margin - fitted, top) }
        return offFold(point, wanted: wanted)
    }

    /// A window across the Duo's hinge goes to the screen nearer its middle (PHASE-6 §8 P); elsewhere unchanged.
    func offFold(_ origin: CGPoint, wanted: CGFloat) -> CGPoint {
        var point = origin
        if let fold = verticalFold, point.x < fold.maxX, point.x + width > fold.minX {
            let left = max(fold.minX - Self.margin - width, Self.margin)
            let right = fold.maxX + Self.margin
            // The nearer screen, unless the window doesn't fit on it and does on the other (I-M2): put to the right of
            // the hinge with no room there, it ran off the edge of the screen.
            let fitsLeft = fold.minX - Self.margin - width >= Self.margin
            let fitsRight = right + width <= size.width - Self.margin
            let nearerLeft = point.x + width / 2 < fold.midX
            point.x = (nearerLeft && (fitsLeft || !fitsRight)) || (!nearerLeft && !fitsRight && fitsLeft) ? left : right
        }
        if let fold = acrossFold, point.y < fold.maxY, point.y + height(wanted: wanted, at: point.y) > fold.minY,
           point.y + Self.shortest / 2 >= fold.midY {
            // Its top half lies below the middle of the fold: it goes under the fold (above it, its height stops there).
            point.y = fold.maxY + Self.margin
        }
        return point
    }

    /// A kept place as shares of the room, so it fits another size of the same way up.
    func share(of origin: CGPoint) -> CGPoint {
        CGPoint(x: origin.x / max(size.width, 1), y: (origin.y - top) / max(size.height - top, 1))
    }

    func origin(of share: CGPoint) -> CGPoint {
        CGPoint(x: share.x * size.width, y: top + share.y * (size.height - top))
    }

    /// The map's open part beside a window, in a screen of `screen`'s size (PHASE-6 §8 M: "on the map" counts only
    /// what the window leaves uncovered): the largest of the four bands to its left, right, top and bottom.
    static func openPart(of screen: CGSize, besides window: CGRect?) -> CGRect {
        bands(of: screen, besides: window).max { $0.width * $0.height < $1.width * $1.height } ?? CGRect(origin: .zero, size: screen)
    }

    /// Everything that shows beside a window with room both at its side and above or under it (the open Duo held upright, a
    /// list made short): every pin in sight counts, so the list follows both bands, and what lies under the window with them.
    static func openParts(of screen: CGSize, besides window: CGRect?) -> CGRect {
        bands(of: screen, besides: window).filter { min($0.width, $0.height) >= 140 }
            .reduce(openPart(of: screen, besides: window)) { $0.union($1) }
    }

    private static func bands(of screen: CGSize, besides window: CGRect?) -> [CGRect] {
        let whole = CGRect(origin: .zero, size: screen)
        guard let window, !window.isEmpty else { return [whole] }
        return [
            CGRect(x: 0, y: 0, width: window.minX, height: screen.height),
            CGRect(x: window.maxX, y: 0, width: screen.width - window.maxX, height: screen.height),
            CGRect(x: 0, y: 0, width: screen.width, height: window.minY),
            CGRect(x: 0, y: window.maxY, width: screen.width, height: screen.height - window.maxY)
        ].map { $0.intersection(whole) }.filter { !$0.isNull && !$0.isEmpty }
    }

    /// How far a pin's picture reaches from its spot: a pin stands on its spot (its bottom middle), 48 pt tall and 48
    /// wide. The list counts every pin whose picture shows at all (founder, 2026-11-30: a pin plainly on the map while
    /// the list said nothing was there, its spot just under the sheet's edge).
    static let pinHeight: CGFloat = 48
    static let pinHalfWidth: CGFloat = 24

    /// `open` grown by a pin's reach, so a pin whose picture shows in it counts: down by a pin's height, a half pin to
    /// each side, held to the screen.
    static func reachingPins(_ open: CGRect, screen: CGSize) -> CGRect {
        CGRect(x: open.minX - pinHalfWidth, y: open.minY, width: open.width + 2 * pinHalfWidth, height: open.height + pinHeight)
            .intersection(CGRect(origin: .zero, size: screen))
    }

    /// The part of the map's `region` that shows beside the window (`openPart`), for a flight to aim at; `pins`: all of it
    /// (`openParts`), grown to every pin whose picture shows there (`reachingPins`), for the list to follow.
    static func shown(
        _ region: MKCoordinateRegion,
        screen: CGSize,
        besides window: CGRect?,
        pins: Bool = false
    ) -> MKCoordinateRegion {
        guard screen.width > 0, screen.height > 0 else { return region }
        let open = pins
            ? reachingPins(openParts(of: screen, besides: window), screen: screen)
            : openPart(of: screen, besides: window)
        let lonSpan = region.span.longitudeDelta, latSpan = region.span.latitudeDelta
        let west = region.center.longitude - lonSpan / 2, north = region.center.latitude + latSpan / 2
        let x0 = open.minX / screen.width, x1 = open.maxX / screen.width
        let y0 = open.minY / screen.height, y1 = open.maxY / screen.height
        return MKCoordinateRegion(
            center: CLLocationCoordinate2D(latitude: north - latSpan * (y0 + y1) / 2, longitude: west + lonSpan * (x0 + x1) / 2),
            span: MKCoordinateSpan(latitudeDelta: latSpan * max(y1 - y0, 0.05), longitudeDelta: lonSpan * max(x1 - x0, 0.05))
        )
    }

    /// The phone's band of the map's `region` from `top` to `bottom` (shares of its whole height, 0 at the top): what
    /// shows between the top line and the sheet, for the list to follow.
    static func shown(_ region: MKCoordinateRegion, from top: CGFloat, to bottom: CGFloat) -> MKCoordinateRegion {
        let span = region.span.latitudeDelta, north = region.center.latitude + span / 2
        return MKCoordinateRegion(
            center: CLLocationCoordinate2D(latitude: north - span * (top + bottom) / 2, longitude: region.center.longitude),
            span: MKCoordinateSpan(latitudeDelta: span * max(bottom - top, 0.05), longitudeDelta: region.span.longitudeDelta)
        )
    }
}

/// Where the list window rests now (for the list that follows the map, and for a post's window to open beside it), and
/// where it was left, kept on this device per person for upright and for sideways.
@Observable
@MainActor
final class ReinventedPulseWindowPlace {
    /// The window's frame at rest in the Pulse view's own space; nil while the phone's sheet shows the list.
    private(set) var frame: CGRect?

    struct Kept: Codable, Equatable {
        /// The window's top-left corner as shares of the room (`ReinventedPulseWindowArea.share(of:)`).
        var x: Double
        var y: Double
        /// Its height as a share of the full height.
        var height: Double
    }

    func rested(_ frame: CGRect?) {
        if self.frame != frame { self.frame = frame }
    }

    func kept(wide: Bool) -> Kept? {
        guard let data = UserDefaults.standard.data(forKey: Self.key(wide: wide)),
              let kept = try? JSONDecoder().decode(Kept.self, from: data),
              kept.x.isFinite, kept.y.isFinite, kept.height.isFinite else { return nil }
        return kept
    }

    func keep(_ kept: Kept, wide: Bool) {
        guard let data = try? JSONEncoder().encode(kept) else { return }
        UserDefaults.standard.set(data, forKey: Self.key(wide: wide))
    }

    private static func key(wide: Bool) -> String {
        var viewer = "device"
        if case let .signedIn(user) = AuthManager.shared.state { viewer = user.id }
        return "pantopus.pulse.window.\(wide ? "wide" : "tall").\(viewer)"
    }
}

/// What one window's Pulse keeps for itself where an iPad shows Pulse in two (`ReinventedMapModel.inWindow`): where its
/// list window rests, the place searched in its lens, and the box, time and light of its map.
@Observable
@MainActor
final class ReinventedPulseInWindow {
    let list = ReinventedPulseWindowPlace()
    var searched = ReinventedSearchedPlace.shared
    var living = ReinventedLivingMap.shared
}

extension ReinventedMapModel {
    var listWindow: ReinventedPulseWindowPlace {
        inWindow.list
    }

    var searched: ReinventedSearchedPlace {
        inWindow.searched
    }

    /// What this window's map was asked (`ReinventedMapAsk`).
    var ask: ReinventedMapAsk {
        inWindow.living.ask
    }
}

/// Tells the map which app window it is in, and opens the composer in the window Post was chosen in.
struct ReinventedPulseOwnWindow: ViewModifier {
    let map: ReinventedMapModel
    /// Which opening it is (`ReinventedCreateSwitch.postOpenings`): its place on the stack.
    let onPost: (Int) -> Void
    @Environment(\.appSceneID) private var sceneID

    func body(content: Content) -> some View {
        content
            .onChange(of: sceneID, initial: true) { _, id in
                map.inWindow.searched = .of(window: id)
                map.inWindow.living = .of(window: id)
            }
            .environment(\.reinventedLiving, map.inWindow.living)
            // Post was chosen (a long press on +, or "Post · stays" in the Studio): today's composer, on the Pulse stack.
            .onChange(of: ReinventedCreateSwitch.shared.postOpenings) { _, opening in
                if AppScenes.shared.takesLinks(in: sceneID) { onPost(opening) }
            }
    }
}

/// Filters side by side (PHASE-6 §8 N): a card 360 pt wide at the right, under the top line, with its own scroll (today's
/// Filters sheet of this build inside it). A swipe on its handle toward the right edge, a tap outside it, Escape or Done
/// put it away (Done keeps the choice, as the sheet's).
struct ReinventedPulseFiltersCard: View {
    let map: ReinventedMapModel
    /// Where the card's top goes (12 pt under the top line), and the Pulse view's height.
    let top: CGFloat
    let height: CGFloat
    let onClose: () -> Void

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
        ZStack(alignment: .topTrailing) {
            // A tap outside the card puts it away.
            Color.black.opacity(0.001)
                .contentShape(Rectangle())
                .onTapGesture(perform: onClose)
                .accessibilityHidden(true)
            VStack(spacing: Spacing.s0) {
                handle
                ReinventedPulseFiltersSheet(map: map, inCard: true, onDone: onClose)
            }
            .frame(
                width: ReinventedPulseWindowArea.filtersWidth,
                height: max(min(height - top - ReinventedPulseWindowArea.margin, 640), 320)
            )
            .background(shape.fill(.regularMaterial))
            .clipShape(shape)
            .shadow(color: .black.opacity(0.16), radius: 12, y: 3)
            .padding(.top, top)
            .padding(.trailing, ReinventedPulseWindowArea.margin)
            .closesOnEscape("Close Filters", perform: onClose)
        }
        .transition(.move(edge: .trailing).combined(with: .opacity))
        .accessibilityIdentifier("reinventedPulse.filtersCard")
    }

    /// The card's handle: a swipe on it toward the right edge (or down) puts the card away.
    private var handle: some View {
        Capsule()
            .fill(Theme.Color.appBorder)
            .frame(width: 36, height: 5)
            .frame(maxWidth: .infinity)
            .frame(height: 24)
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 6)
                    .onEnded { value in
                        if value.translation.width > 40 || value.translation.height > 60 { onClose() }
                    }
            )
            .accessibilityHidden(true)
    }
}

extension View {
    /// Side by side: Filters as a card at the right over this view while `shown` (PHASE-6 §8 N), and ⌘F to bring it in
    /// and out (only where Filters apply, `enabled`).
    func pulseFiltersCard(
        _ shown: Binding<Bool>, map: ReinventedMapModel, top: CGFloat, height: CGFloat, enabled: Bool
    ) -> some View {
        overlay(alignment: .topTrailing) {
            if shown.wrappedValue {
                ReinventedPulseFiltersCard(map: map, top: top, height: height) { shown.wrappedValue = false }
            }
        }
        .animation(.snappy(duration: 0.25), value: shown.wrappedValue)
        .unseenShortcut("Show or close Filters", KeyboardShortcut("f")) {
            if enabled || shown.wrappedValue { shown.wrappedValue.toggle() }
        }
    }
}

/// Side by side as soon as the list's window fits, and no longer once it hasn't fitted for a moment: in the middle of a turn
/// the open Duo lays Pulse out narrow for an instant, and the phone's sheet drawn for it closed Filters and sent the list back
/// to its top.
struct ReinventedStaysWide: ViewModifier {
    let fits: Bool
    @Binding var wide: Bool

    func body(content: Content) -> some View {
        content
            .onChange(of: fits, initial: true) { _, fits in if fits { wide = true } }
            .task(id: fits) {
                guard !fits, wide else { return }
                try? await Task.sleep(for: .milliseconds(350))
                if !Task.isCancelled { wide = false }
            }
    }
}

/// Whether the on-screen keyboard is up (a reply typed in a post's window, the lens): the list window's room is shorter
/// meanwhile, and that is not a new place for it, so the list beside it keeps its rows and where it was scrolled to.
@MainActor
final class ReinventedPulseKeyboard {
    static let shared = ReinventedPulseKeyboard()

    private(set) var up = false

    private init() {
        // Heard as the keyboard is announced (no queue), before SwiftUI lays the shorter room out.
        let center = NotificationCenter.default
        center.addObserver(forName: UIResponder.keyboardWillShowNotification, object: nil, queue: nil) { [weak self] _ in
            MainActor.assumeIsolated { self?.up = true }
        }
        center.addObserver(forName: UIResponder.keyboardWillHideNotification, object: nil, queue: nil) { [weak self] _ in
            MainActor.assumeIsolated { self?.up = false }
        }
    }
}
