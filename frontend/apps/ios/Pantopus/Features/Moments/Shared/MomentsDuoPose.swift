//
//  MomentsDuoPose.swift
//  Pantopus
//
//  How the iPhone Duo is held, for Moments' Duo layouts (the founder's design
//  "Moments on iPhone Duo", approved 2026-11-11): closed, open flat sideways
//  (and half folded like a book), open held upright, and half folded standing
//  on a table. Read from the screen itself: the fold is a division region
//  (inactive while the Duo lies flat), and closed the side strip is the
//  trailing safe area. Phones report neither, and nothing before iOS 27.1
//  reports regions at all, so they're always `.phone` and keep their layouts.
//
//  A big window with no fold (an iPad window wide enough for two columns, by
//  the app's one big-screen rule, `WideLayout.splits`) gets the open Duo's
//  sideways layouts too, divided at its middle (founder, 2026-12-20: every iPad
//  size uses the big screen, "not the same as iPhone simply"): the map with
//  the Moment in a card beside it, the camera's tall frame with its controls
//  beside, the Studio's canvas with its tools beside. Its `fold` stays nil, so
//  screens that keep clear of a real crease (the new Pulse's windows) don't
//  move; `divide` is the line those layouts split at.
//

import SwiftUI
import UIKit

/// How the screen is held.
enum MomentsDuoPose: Equatable {
    /// Any iPhone: the phone's layouts, unchanged.
    case phone
    /// The Duo closed: the outer screen, the phone's design in the column beside the side strip.
    case closed
    /// Open sideways, flat or half folded like a book.
    case wide(book: Bool)
    /// Open flat, held upright.
    case upright
    /// Half folded upright, standing on a table: the top half stands, the bottom half lies flat.
    case table

    /// Open sideways (flat or like a book): the map fills the screen and watching is a card beside it.
    var isWide: Bool {
        if case .wide = self { return true }
        return false
    }

    /// Open, any way up: the map's one big layout (boards O1, U1).
    var isOpen: Bool {
        switch self {
        case .wide, .upright, .table: true
        case .phone, .closed: false
        }
    }
}

/// What a Duo layout needs to know about the screen, in the screen's own points (its top-left corner is 0, 0).
struct MomentsDuoScreen: Equatable {
    var pose: MomentsDuoPose = .phone
    var size: CGSize = .zero
    var insets = EdgeInsets()
    /// The bottom inset without the keyboard: `insets.bottom`, and while someone types what it was before.
    var restingBottom: CGFloat = 0
    /// The fold, open (flat or half folded); nil closed and on phones.
    var fold: CGRect?
    /// What the system keeps for itself over the screen: the clock and Wi-Fi block, and closed, the camera circle.
    var occlusions: [CGRect] = []

    /// Where the screen is divided in two: the fold on the open Duo; on a big window with no fold held as the open Duo
    /// sideways (`onBigWindow()`), a line down its middle; nil elsewhere.
    var divide: CGRect? {
        if let fold { return fold }
        guard pose.isWide else { return nil }
        return CGRect(x: (size.width / 2).rounded(), y: 0, width: 0, height: size.height)
    }

    /// Closed: the column beside the side strip, as tall as the screen.
    var column: CGRect {
        CGRect(x: 0, y: 0, width: max(size.width - insets.trailing, 0), height: size.height)
    }

    /// Closed: the side strip.
    var strip: CGRect {
        CGRect(x: max(size.width - insets.trailing, 0), y: 0, width: insets.trailing, height: size.height)
    }

    /// The lowest any occlusion region reaches over these columns of the screen; 0 where none does.
    func occludedBottom(from minX: CGFloat, to maxX: CGFloat) -> CGFloat {
        occlusions
            .filter { $0.maxX > minX && $0.minX < maxX }
            .map(\.maxY)
            .max() ?? 0
    }

    // MARK: - Open sideways (boards O2–O6, B1)

    /// The card beside the map: from 7.5 pt past the fold to 8 pt before the side strip, 12 pt from the top and the
    /// bottom (boards O2, O3). Like a book it starts past the crease, so nothing in it sits on the fold.
    var card: CGRect {
        let fold = fold ?? CGRect(x: size.width / 2, y: 0, width: 0, height: size.height)
        let minX = fold.maxX + 7.5
        let maxX = size.width - insets.trailing - 8
        guard self.fold == nil, pose.isWide else {
            return CGRect(x: minX, y: 12, width: max(maxX - minX, 0), height: max(size.height - 24, 0))
        }
        // A big window with no fold (an iPad): its status bar runs across the top and, in a tab, the floating tab bar
        // (or the keyboard) across the bottom, where the open Duo has neither, so the card stays between them. And its
        // half is a different shape from the Duo's (wider held sideways, narrower upright), so the card keeps the
        // Moment's 9:16, as big as fits and centred in the half: the camera's frame, the Post picture and the marks
        // editor take its size, and match the Moment people see.
        let top = max(12, insets.top + Spacing.s1)
        // The bar's inset, never the keyboard's, so the card keeps its size and place while typing; whoever types ends
        // it at the keyboard (the map's card does, board O5).
        let bottom = size.height - max(12, restingBottom + Spacing.s2)
        let room = CGRect(x: minX, y: top, width: max(maxX - minX, 0), height: max(bottom - top, 0))
        let width = min(room.width, (room.height * 9 / 16).rounded())
        let height = min(room.height, (width * 16 / 9).rounded())
        return CGRect(x: (room.midX - width / 2).rounded(), y: (room.midY - height / 2).rounded(), width: width, height: height)
    }

    /// A bottom inset taller than this is the keyboard, not a bar (the iPad's floating tab bar takes about 83 pt).
    private static let keyboardOver: CGFloat = 150

    /// The camera's picture held sideways: the Moment's tall shape, as big as the card beside the map, in the middle of
    /// the left half (board O7: x 50, 12 pt from the top and the bottom).
    var leftCard: CGRect {
        CGRect(x: ((leftHalf.width - card.width) / 2).rounded(), y: card.minY, width: card.width, height: card.height)
    }

    /// The left half: the screen up to the fold.
    var leftHalf: CGRect {
        CGRect(x: 0, y: 0, width: fold?.minX ?? size.width / 2, height: size.height)
    }

    // MARK: - Standing on a table (boards T1–T3)

    /// The Moment's tall shape in the middle of the half that stands, as tall as it is; nil in every other pose.
    var tableFrame: CGRect? {
        guard pose == .table, let fold else { return nil }
        let width = min((fold.minY * 9 / 16).rounded(), size.width)
        return CGRect(x: ((size.width - width) / 2).rounded(), y: 0, width: width, height: fold.minY)
    }

    /// The half that lies flat, 16 pt in from the fold and the screen's edges.
    var flatHalf: CGRect {
        let top = (fold?.maxY ?? size.height / 2) + Spacing.s4
        let bottom = size.height - max(insets.bottom, Spacing.s4)
        return CGRect(x: Spacing.s4, y: top, width: max(size.width - 2 * Spacing.s4, 0), height: max(bottom - top, 0))
    }

    /// Half folded like a book: how far in the controls centred under a whole-screen page start, so they stand past the
    /// fold, in the half that has the camera's and the text card's; 0 in every other pose.
    var pastFold: CGFloat {
        guard pose == .wide(book: true), let fold else { return 0 }
        return max(fold.maxX - insets.leading, 0)
    }

    /// Where the map's top row sits from the screen's top (☰, the area and chat): 12 pt closed and open sideways,
    /// where nothing is above it (boards C1, O1); upright beside the clock corner, level with the clock (board U1).
    var topRowTop: CGFloat? {
        switch pose {
        case .phone: nil
        case .closed: 12
        // A big window with no fold (an iPad): under its status bar.
        case .wide: fold == nil ? max(12, insets.top + Spacing.s1) : 12
        case .upright, .table: 24
        }
    }

    /// The open Duo held sideways, from the window itself, for a Moment tapped outside Moments (its quote in Messages,
    /// board O11; a profile circle's ring), which then plays beside the map: the fold runs from top to bottom. False while a
    /// sheet or another screen is over the tabs, such as a profile over a Moment: the map would play it out of sight behind
    /// that, so it plays full screen over it, as on a phone.
    @MainActor
    static var windowIsWide: Bool {
        #if compiler(>=6.4)
        if #available(iOS 27.1, *) {
            guard let window = AppScenes.currentWindow, window.rootViewController?.presentedViewController == nil,
                  let fold = window.reservedRegions(kind: .division, options: .includeInactive).first
            else { return false }
            return fold.frame.height > fold.frame.width
        }
        #endif
        return false
    }

    /// Reads the screen from a view that fills the safe area: its proxy is the safe area, and its insets reach the
    /// screen's edges (measured on the Duo simulator: closed, 382 x 644 with insets 0, 0, 34, 84). Regions come in
    /// the proxy's points, which start at the safe area's corner.
    static func read(_ proxy: GeometryProxy) -> MomentsDuoScreen {
        let insets = proxy.safeAreaInsets
        let size = CGSize(
            width: proxy.size.width + insets.leading + insets.trailing,
            height: proxy.size.height + insets.top + insets.bottom
        )
        var screen = MomentsDuoScreen(size: size, insets: insets)
        #if compiler(>=6.4)
        if #available(iOS 27.1, *) {
            let onScreen = { (frame: CGRect) in frame.offsetBy(dx: insets.leading, dy: insets.top) }
            screen.occlusions = proxy.reservedRegions(kind: .occlusion).map { onScreen($0.frame) }
            if let fold = proxy.reservedRegions(kind: .division, options: .includeInactive).first {
                // Open: a fold from top to bottom is the screen held sideways; across it, held upright.
                screen.fold = onScreen(fold.frame)
                if fold.frame.height > fold.frame.width {
                    screen.pose = .wide(book: fold.isActive)
                } else {
                    screen.pose = fold.isActive ? .table : .upright
                }
            } else if proxy.safeAreaInsets.trailing >= 60, proxy.safeAreaInsets.leading < 20 {
                // Closed: the side strip (84 pt) is the trailing safe area; a phone held upright has none.
                screen.pose = .closed
            }
        }
        #endif
        return screen
    }
}

extension MomentsDuoScreen {
    /// A window with no fold and no side strip that the app's big-screen rule calls wide (an iPad window wide enough
    /// for two columns): the open Duo held sideways, divided at its middle (`divide`), with the status bar kept clear
    /// as the Duo's clock corner is. Everything else is returned as read. Moments' layouts keep their own text sizes,
    /// so the rule is asked at the default size.
    @MainActor
    func onBigWindow() -> MomentsDuoScreen {
        guard pose == .phone, fold == nil, WideLayout.splits(width: size.width, dynamicTypeSize: .large) else { return self }
        var screen = self
        screen.pose = .wide(book: false)
        if insets.top > 0 {
            screen.occlusions.append(CGRect(x: 0, y: 0, width: size.width, height: insets.top))
        }
        return screen
    }

    /// This reading with the bottom inset `before` it had, when the inset now is the keyboard's (`restingBottom`).
    func resting(after before: MomentsDuoScreen) -> MomentsDuoScreen {
        var screen = self
        screen.restingBottom = insets.bottom > Self.keyboardOver ? before.restingBottom : insets.bottom
        return screen
    }
}

extension View {
    /// Keeps `screen` up to date with how the Duo is held. Put it on a view that fills the safe area (a tab's
    /// screen, a full-screen cover). It reads a clear layer behind the view and never changes the view's size, so
    /// the layout it feeds can't loop.
    func readsMomentsDuoScreen(_ screen: Binding<MomentsDuoScreen>) -> some View {
        background {
            Color.clear
                .onGeometryChange(for: MomentsDuoScreen.self) { proxy in
                    MomentsDuoScreen.read(proxy)
                } action: { screen.wrappedValue = $0.onBigWindow().resting(after: screen.wrappedValue) }
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }
}

private struct MomentsDuoScreenKey: EnvironmentKey {
    static let defaultValue = MomentsDuoScreen()
}

extension EnvironmentValues {
    /// How the iPhone Duo is held, as the Moments tab reads it: a cover opened over it uses it until it reads its own.
    var momentsDuoScreen: MomentsDuoScreen {
        get { self[MomentsDuoScreenKey.self] }
        set { self[MomentsDuoScreenKey.self] = newValue }
    }
}
