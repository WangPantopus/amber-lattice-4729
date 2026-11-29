//
//  ReinventedPulseWindow.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 6 (PHASE-6 §8 M, the founder's words of 2026-11-28 16:35): on a screen 700 pt wide or more
//  the map is the whole screen and the list is a window floating on it. Its header moves it anywhere over the map; let
//  go, it stays (kept on the screen: its header never leaves and at least 120 pt of it stays in view; within 24 pt of
//  an edge it settles against it, 12 pt off). A handle at its bottom makes it shorter (down to its header and three
//  rows) or full again. Where it was left is kept on this device, per person, for upright and for sideways apart. This
//  file holds the window's room and its kept place; `ReinventedPulsePanel` draws it. Only used while `pulse_reinvented`
//  is on.
//

import SwiftUI

/// The room the list window moves in: the Pulse view's size and where the top line ends.
struct ReinventedPulseWindowArea: Equatable {
    /// The Pulse view (inside the safe area).
    let size: CGSize
    /// Where the window's top may go highest: 12 pt under the top line and its pills.
    let top: CGFloat

    static let margin: CGFloat = 12
    /// Within this of an edge, a window let go settles against it.
    static let snap: CGFloat = 24
    /// At least this much of the window stays on the screen.
    static let inView: CGFloat = 120
    /// The header: the grabber and "23 here · Tonight", the window's handle.
    static let header: CGFloat = 56
    /// The bottom handle's band.
    static let footer: CGFloat = 24
    /// About one row of the list.
    static let row: CGFloat = 64
    /// The rail of round buttons at the right (44 to the finger, 12 from the edge): the window settles beside it.
    static let rail: CGFloat = 56

    /// Upright or sideways: each keeps its own place.
    var wide: Bool {
        size.width > size.height
    }

    /// 380 pt; 340 on an iPad upright under 800 pt wide; never more than half the width (the open Duo's middle).
    var width: CGFloat {
        let wanted: CGFloat = !wide && size.width < 800 ? 340 : 380
        return max(min(wanted, size.width / 2 - 2 * Self.margin), 240)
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

    /// Held on the screen: the header never leaves it, and at least 120 pt of the window stays in view.
    func clamp(_ origin: CGPoint, height: CGFloat) -> CGPoint {
        let keep = min(Self.inView, width)
        let x = min(max(origin.x, keep - width), size.width - keep)
        let y = min(max(origin.y, top), size.height - min(Self.inView, height))
        return CGPoint(x: x, y: y)
    }

    /// Where a window let go at `origin` comes to rest: held on the screen, and against an edge it was dropped within
    /// 24 pt of (12 pt off it; on the right, 12 pt off the rail).
    func settle(_ origin: CGPoint, height: CGFloat) -> CGPoint {
        var point = clamp(origin, height: height)
        // The left edge: dropped within 24 pt of it, inside or past it.
        if abs(point.x) < Self.snap { point.x = Self.margin }
        // The right: the rail's column is the edge (dropped near it, or over the rail near the screen's edge).
        let besideRail = size.width - Self.rail
        let rightEdge = point.x + width
        if abs(rightEdge - besideRail) < Self.snap || abs(rightEdge - size.width) < Self.snap {
            point.x = besideRail - Self.margin - width
        }
        if point.y - top < Self.snap { point.y = top }
        if abs(point.y + height - size.height) < Self.snap { point.y = max(size.height - Self.margin - height, top) }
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
        let whole = CGRect(origin: .zero, size: screen)
        guard let window, !window.isEmpty else { return whole }
        let bands = [
            CGRect(x: 0, y: 0, width: window.minX, height: screen.height),
            CGRect(x: window.maxX, y: 0, width: screen.width - window.maxX, height: screen.height),
            CGRect(x: 0, y: 0, width: screen.width, height: window.minY),
            CGRect(x: 0, y: window.maxY, width: screen.width, height: screen.height - window.maxY),
        ].map { $0.intersection(whole) }.filter { !$0.isNull && !$0.isEmpty }
        return bands.max { $0.width * $0.height < $1.width * $1.height } ?? whole
    }
}

/// Where the list window rests now (for the list that follows the map, and for a post's window to open beside it), and
/// where it was left, kept on this device per person for upright and for sideways.
@Observable
@MainActor
final class ReinventedPulseWindowPlace {
    static let shared = ReinventedPulseWindowPlace()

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
