//
//  ReinventedPulseWindow.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 6 (PHASE-6 §8 M, the founder's words of 2026-11-28 16:35): on a screen 700 pt wide or more
//  the map is the whole screen and the list is a window floating on it. Its header moves it anywhere over the map; let
//  go, it stays (wholly on the screen, taking the height it wants as far as the room under it allows; within 24 pt of an
//  edge it settles against it, 12 pt off, and on the right beside the rail). A handle at its bottom makes it shorter
//  (down to its header and three rows) or full again. Where it was left is kept on this device, per person, for upright and for sideways
//  apart. This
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
    /// The iPhone Duo's hinge across the view, open flat or half folded, with the room Apple asks to keep beside it;
    /// nil on every other screen. No window rests across it (PHASE-6 §8 P).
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
            point.x = point.x + width / 2 < fold.midX
                ? max(fold.minX - Self.margin - width, Self.margin)
                : fold.maxX + Self.margin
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
        let whole = CGRect(origin: .zero, size: screen)
        guard let window, !window.isEmpty else { return whole }
        let bands = [
            CGRect(x: 0, y: 0, width: window.minX, height: screen.height),
            CGRect(x: window.maxX, y: 0, width: screen.width - window.maxX, height: screen.height),
            CGRect(x: 0, y: 0, width: screen.width, height: window.minY),
            CGRect(x: 0, y: window.maxY, width: screen.width, height: screen.height - window.maxY)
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

extension View {
    /// Keeps `hinge` at the iPhone Duo's hinge across this view, lying open flat or half folded (with the margins Apple
    /// asks for beside it); nil on every other screen, and with an older SDK.
    @ViewBuilder
    func readsHinge(_ hinge: Binding<CGRect?>) -> some View {
        #if compiler(>=6.4)
        if #available(iOS 27.1, *) {
            modifier(HingeReader(hinge: hinge))
        } else {
            self
        }
        #else
        self
        #endif
    }
}

#if compiler(>=6.4)
/// The hinge is a division region, active only while half folded; lying open flat it is there too (inactive), and a
/// window resting on it would still sit on the crease, so both count here.
@available(iOS 27.1, *)
private struct HingeReader: ViewModifier {
    @Binding var hinge: CGRect?

    func body(content: Content) -> some View {
        content.onGeometryChange(for: CGRect?.self) { proxy in
            let bounds = CGRect(origin: .zero, size: proxy.size)
            guard let region = proxy.reservedRegions(kind: .division)
                .first(where: { $0.frame.intersects(bounds) }) else { return nil }
            let frame = region.frame
            let margins = region.margins
            return CGRect(
                x: frame.minX - margins.leading,
                y: frame.minY - margins.top,
                width: frame.width + margins.leading + margins.trailing,
                height: frame.height + margins.top + margins.bottom
            )
        } action: { hinge = $0 }
    }
}
#endif
