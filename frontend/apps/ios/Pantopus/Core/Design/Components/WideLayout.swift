//
//  WideLayout.swift
//  Pantopus
//
//  Screens laid out for a big screen (founder, 2026-11-23: "take advantage of
//  the iPad screen", "left side and right side of the screen are not used,
//  waste area"; 2026-12-20: the iPhone Duo and every iPad size, "not the same
//  as iPhone simply"). A screen of sections puts them in two columns side by
//  side where the screen holds two phone-wide columns, one each side of the
//  open iPhone Duo's fold, and in its one written order everywhere else: a
//  narrow iPad window beside another app, the open Duo held upright, and the
//  accessibility text sizes (as Messages does). The sections are the same
//  views either way, so turning the screen, folding the Duo or resizing the
//  window keeps what is open, scrolled to and typed.
//
//  One rule for both devices: the big-screen layouts are on in every iPad
//  window and on the open Duo (`isBigScreen`), and each one decides by the
//  room it is given, so phones and the closed Duo keep their layouts exactly.
//
//  It reuses Place and Today's two-column layout (`PlaceColumnsLayout`): each
//  section says which column it goes in with `placeColumn(_:order:)`.
//

import SwiftUI
import UIKit

@MainActor
enum WideLayout {
    /// An iPad, any window. For the reading column's width and wording only; a layout asks `isBigScreen`.
    static var isPad: Bool {
        UIDevice.current.userInterfaceIdiom == .pad
    }

    /// The big-screen layouts are on: every iPad window, and the iPhone Duo while it is open (flat or half folded, any
    /// way up). Phones and the closed Duo keep their phone layouts untouched. A big-screen layout still decides by the
    /// room it is given (two columns only where two fit), so a narrow iPad window and the open Duo upright keep one
    /// column. Read in a view's body, it updates the view when the Duo opens or closes.
    static var isBigScreen: Bool {
        isPad || BigScreenWatch.shared.duoIsOpen
    }

    /// The big-screen layouts may be needed on this device at some point: an iPad, or an iPhone Duo (folded or open).
    /// A screen that draws a different view tree for big screens picks the tree by this, which doesn't change when the
    /// Duo folds, so folding keeps what is scrolled to, typed and open; the tree itself then lays out by
    /// `isBigScreen` and the room it is given (one column on the closed Duo, as in a narrow iPad window). Other iPhones
    /// keep their phone tree untouched. Only the app's first launch on a Duo learns it a moment after the first frames:
    /// read it in a view's body, not once as the view appears.
    static var mayBeBigScreen: Bool {
        isPad || BigScreenWatch.shared.isFoldable
    }

    /// The narrowest column of two: an iPhone SE's content width, where every section already fits, as Place and Today's.
    static let minimumColumn: CGFloat = PlaceColumnsSplit.minimumColumn
    /// Between the two columns.
    static let gap = Spacing.s5
    /// The screen's margin each side of the two columns, on a screen with room to spare (`margin(in:)`).
    static let margin = Spacing.s5

    /// The margin each side of the two columns on a screen this wide: a phone's 16 pt where two only just fit (an iPad
    /// mini held upright, a 13" one with the side menu open beside the page), 20 pt from 780 pt.
    static func margin(in width: CGFloat) -> CGFloat {
        width < 780 ? Spacing.s4 : margin
    }

    /// Where two columns go in sections this wide, each on its own side of a fold that runs down them; nil where two
    /// don't fit.
    static func columns(width: CGFloat, hinge: PlaceHinge?) -> PlaceColumnsSplit? {
        PlaceColumnsSplit(width: width, hinge: hinge, gap: gap, minimumColumn: minimumColumn)
    }

    /// The narrowest window that holds two columns with the margins, 738 pt: an iPad mini held upright (744), and a 13"
    /// iPad held upright with the side menu open beside the page (752, or 744). The screen asks the reading column around
    /// it for the window's whole width from there (`wideColumnsScreen()`). The open Duo upright (669) keeps one column.
    static var minimumScreenWidth: CGFloat {
        2 * minimumColumn + gap + 2 * Spacing.s4
    }

    /// The narrowest window that keeps a sidebar beside its screen (the side menu, Business Mode's sub-tabs): an iPad
    /// held sideways, a 1,024 pt window (founder, 2026-12-20: "Side menu as a sidebar", iPad windows at least 1,024 pt
    /// wide). The open Duo (951 pt) and narrower windows keep the drawer and the top strip.
    static let sidebarMinimumWidth: CGFloat = 1024

    /// Whether a window this wide, at this text size, keeps a sidebar beside its screen. One rule for every sidebar,
    /// so they all appear at the same width.
    static func showsSidebar(width: CGFloat, dynamicTypeSize: DynamicTypeSize) -> Bool {
        isBigScreen && !dynamicTypeSize.isAccessibilitySize && width >= sidebarMinimumWidth
    }

    /// How many columns `gridColumns` makes in a grid this wide, for what goes by its lines (the arrow keys). Not for a
    /// layout: the grid does the same sum by itself.
    static func gridColumnCount(width: CGFloat, phone: Int, minimum: CGFloat, spacing: CGFloat) -> Int {
        max(1, isBigScreen ? Int((width + spacing) / (minimum + spacing)) : phone)
    }

    /// A grid's columns: on phones and the closed Duo, `phone` equal columns, exactly as a fixed grid; on a big screen
    /// as many as fit at `minimum` wide (pass about a phone tile's width, so there are never fewer than on a phone), so
    /// the grid grows with the iPad window or the open Duo instead of stretching its tiles. Read in a view's body.
    static func gridColumns(
        phone: Int,
        minimum: CGFloat,
        spacing: CGFloat? = nil,
        alignment: Alignment? = nil
    ) -> [GridItem] {
        if isBigScreen {
            return [GridItem(.adaptive(minimum: minimum), spacing: spacing, alignment: alignment)]
        }
        return Array(repeating: GridItem(.flexible(), spacing: spacing, alignment: alignment), count: max(1, phone))
    }

    /// Whether a screen this wide, on this screen at this text size, lays its sections out in two columns.
    static func splits(width: CGFloat, dynamicTypeSize: DynamicTypeSize) -> Bool {
        isBigScreen && !dynamicTypeSize.isAccessibilitySize && width >= minimumScreenWidth
    }

    /// The window width (`minimum`, or the one that holds two columns) from which a layout with two sides asks the
    /// reading column around it (`columnWidth`) for the whole window; `.infinity` for no ask. On the open Duo at every
    /// text size: the column grows with the text (751 pt and more above the default), wide enough for two, but only the
    /// window's whole width has the fold between them. An iPad's 840 pt column holds two already, and its screens say
    /// themselves whether they take the window (`wideColumnsScreen()`).
    static func columnsWidenFrom(
        _ minimum: CGFloat? = nil,
        columnWidth: CGFloat,
        dynamicTypeSize: DynamicTypeSize
    ) -> CGFloat {
        guard isBigScreen, !dynamicTypeSize.isAccessibilitySize else { return .infinity }
        let minimum = minimum ?? minimumScreenWidth
        return !isPad || columnWidth < minimum ? minimum : .infinity
    }
}

private struct WideColumnsSplitKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    /// Two columns fit the screen's sections (`WideColumns`): for a section that draws differently there. They are
    /// still one column, at the reading width, while one of the two would have nothing in it.
    var wideColumnsSplit: Bool {
        get { self[WideColumnsSplitKey.self] }
        set { self[WideColumnsSplitKey.self] = newValue }
    }
}

/// A screen's sections in two columns on a big screen wide enough for two phone-wide columns (on the open Duo held
/// sideways, one each side of the fold), else one column in the written order. Each section names its column with
/// `placeColumn(_:order:)`; a section without one goes in the leading column. Put it inside the screen's scroll view,
/// in place of the stack that held the sections, and put `wideColumnsScreen()` on the screen so the reading column
/// gives it the window's width.
struct WideColumns<Content: View>: View {
    @ViewBuilder let content: () -> Content
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var width: CGFloat = 0
    /// The Duo's fold where it runs down the sections (held sideways): each column keeps to its own side of it.
    @State private var hinge: PlaceHinge?
    @Environment(\.readableColumnWidth) private var columnWidth

    var body: some View {
        let allowed = WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
        // The layout splits wherever two columns fit in its own width; the flag says whether they do now.
        let splits = allowed && WideLayout.columns(width: width, hinge: hinge) != nil
        // One column, in the written order, when one side would have nothing in it (a card list with one card, a page
        // whose right-hand cards are all absent), not half the screen beside a blank half: as wide as the screen's one
        // column is in the reading column (its width less a phone's margins), centred, since the screen took the
        // window's width for two; on one side of the fold while the Duo is half folded like a book.
        PlaceColumnsLayout(
            splits: allowed,
            hinge: hinge,
            gap: WideLayout.gap,
            minimumColumn: WideLayout.minimumColumn,
            oneColumnWhenOneSided: true,
            oneSidedWidth: columnWidth - 2 * Spacing.s4,
            oneSidedMargins: 2 * Spacing.s4,
            oneSidedKeepsOffFold: true
        ) {
            content()
        }
        // The sections' order (`placeColumn`) is theirs alone: what stands above or under the columns is read before or
        // after them as written, not between them. A phone's one column reads in that order by itself, with no group.
        .modifier(PlaceSectionsReadTogether())
        .environment(\.wideColumnsSplit, splits)
        .environment(\.placeColumnsSplit, splits)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        .readableColumnWidens(from: WideLayout.columnsWidenFrom(columnWidth: columnWidth, dynamicTypeSize: dynamicTypeSize))
    }
}

extension View {
    /// For a screen whose sections are in `WideColumns`: on an iPad window wide enough for two columns, the reading
    /// column leaves it the window's whole width (its two columns are the readable widths). Elsewhere the screen keeps
    /// the reading column. On the open Duo, whose column has the fold in it, `WideColumns` asks for the width
    /// itself, so a screen that still draws its phone stack there keeps the column.
    @MainActor func wideColumnsScreen() -> some View {
        readableColumnWidens(from: WideLayout.isPad ? WideLayout.minimumScreenWidth : .infinity)
    }

    /// The screen's side margins around `WideColumns` where it has two columns, else `narrow` (the screen's one-column
    /// margin).
    func wideColumnsMargins(_ narrow: CGFloat = Spacing.s4) -> some View {
        modifier(WideColumnsMargins(narrow: narrow))
    }
}

private struct WideColumnsMargins: ViewModifier {
    let narrow: CGFloat
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var width: CGFloat = 0

    func body(content: Content) -> some View {
        let wide = WideLayout.splits(width: width, dynamicTypeSize: dynamicTypeSize)
        content
            .padding(.horizontal, wide ? WideLayout.margin(in: width) : narrow)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }
}

/// Whether the iPhone Duo is open, for `WideLayout.isBigScreen`. Open, the Duo's window has a fold (a division region,
/// reported flat and half folded alike); closed, and on every other iPhone, it has none. Folding and unfolding moves
/// the window to the other screen, which changes its scene's geometry, so the answer is read again then. Observable,
/// so a view that read it in its body is drawn again when it changes.
@MainActor @Observable
final class BigScreenWatch {
    static let shared = BigScreenWatch()

    /// The Duo is open now.
    var duoIsOpen: Bool {
        lookOnce()
        return seenOpen
    }

    /// This iPhone is a Duo (seen open, or closed with its side strip), whether it is open now or not.
    var isFoldable: Bool {
        lookOnce()
        return seenFoldable
    }

    private var seenOpen = false
    private var seenFoldable = false
    /// The iPhone model the app was last open on with a fold in its window. The fold is only reported once a window is
    /// laid out, after a launch has drawn its first frames, so the next launch starts from this and a screen's tree
    /// (`WideLayout.mayBeBigScreen`) is right from the first one. The model, not a yes: a backup restored to another
    /// iPhone brings the app's settings with it.
    private static let foldedModelKey = "pantopus.bigScreens.foldedModel"

    @ObservationIgnored private var watched: [ObjectIdentifier: NSKeyValueObservation] = [:]
    @ObservationIgnored private var tokens: [NSObjectProtocol] = []
    /// The windows have been looked at (`lookOnce()`), or never need to be.
    @ObservationIgnored private var hasLooked = false

    /// Asks nothing of a window: UIKit may draw a view to answer, that view asks `shared` whether the screen is big, and
    /// `shared`, still being made here, would stop the app (every start on an iPhone, 2026-12-22).
    private init() {
        // Only an iPhone can be a Duo; an iPad and the Mac never need the watch.
        guard UIDevice.current.userInterfaceIdiom == .phone else {
            hasLooked = true
            return
        }
        if let model = UserDefaults.standard.string(forKey: Self.foldedModelKey) {
            seenFoldable = model == DeviceDescriptor.modelIdentifier
        }
        // A window's fold is reported once it is on screen and laid out, which can come after its scene connects or
        // activates (a launch on the open Duo), so a window becoming visible or key reads it again too.
        let names = [
            UIScene.willConnectNotification, UIScene.didActivateNotification, UIScene.willEnterForegroundNotification,
            UIWindow.didBecomeVisibleNotification, UIWindow.didBecomeKeyNotification
        ]
        for name in names {
            tokens.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in
                MainActor.assumeIsolated { BigScreenWatch.shared.watchScenes() }
            })
        }
    }

    /// The first look, with the first question, so the first frame is right on the open Duo. Marked before it looks: a
    /// view drawn meanwhile gets what is known so far, and is drawn again if that changes.
    private func lookOnce() {
        guard !hasLooked else { return }
        hasLooked = true
        watchScenes()
    }

    private func watchScenes() {
        for scene in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
            let id = ObjectIdentifier(scene)
            guard watched[id] == nil else { continue }
            watched[id] = scene.observe(\.effectiveGeometry, options: [.new]) { _, _ in
                Task { @MainActor in BigScreenWatch.shared.refresh() }
            }
        }
        refresh()
    }

    /// The pending second look, replaced by each new change (a turn or a window move sends many).
    @ObservationIgnored private var settling: Task<Void, Never>?

    /// Reads the fold now, once the move to the other screen has settled (the regions arrive with the new layout), and
    /// again a moment later in case the layout took longer. One pending look at a time. The side strip waits for the
    /// settled looks: this can run while a view is being drawn, and asking a window for its margins draws views.
    private func refresh() {
        readFold()
        settling?.cancel()
        settling = Task { @MainActor in
            await Task.yield()
            guard !Task.isCancelled else { return }
            readFold()
            readSideStrip()
            try? await Task.sleep(for: .milliseconds(500))
            guard !Task.isCancelled else { return }
            readFold()
            readSideStrip()
        }
    }

    private var windows: [UIWindow] {
        UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .filter { $0.activationState != .unattached }
            .flatMap(\.windows)
    }

    private func readFold() {
        let open = windows.contains { Self.hasFold($0) }
        if open, !seenFoldable { seenFoldable = true }
        guard open != seenOpen else { return }
        seenOpen = open
        if open { UserDefaults.standard.set(DeviceDescriptor.modelIdentifier, forKey: Self.foldedModelKey) }
    }

    /// Closed, the Duo's side strip is the window's trailing safe area while it stands upright (it never turns closed); no
    /// other iPhone has one. Once seen, folded or open, the device is a Duo for the rest of the run; only the fold itself
    /// is certain enough to keep for the next one.
    private func readSideStrip() {
        guard !seenFoldable else { return }
        if windows.contains(where: { $0.safeAreaInsets.right >= 60 && $0.safeAreaInsets.left < 20 }) { seenFoldable = true }
    }

    /// The window has a fold: the open Duo's inner screen, flat or half folded, either way up.
    private static func hasFold(_ window: UIWindow) -> Bool {
        #if compiler(>=6.4)
        if #available(iOS 27.1, *) {
            return !window.reservedRegions(kind: .division, options: .includeInactive).isEmpty
        }
        #endif
        return false
    }
}

extension View {
    /// A page's bar at its foot, over everything on it. On a big screen it steps aside while the on-screen keyboard leaves
    /// the page little room (the open Duo held sideways, a smaller iPad): there it lay on the box being typed in, or on
    /// what a search found. Phones and the closed Duo keep it over the keyboard.
    func footBar(@ViewBuilder _ bar: () -> some View) -> some View {
        modifier(FootBar(bar: bar()))
    }
}

private struct FootBar<Bar: View>: ViewModifier {
    let bar: Bar
    /// The page's height, less the keyboard's.
    @State private var room: CGFloat = .infinity

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { room = $0 }
            .overlay(alignment: .bottom) {
                if !(WideLayout.isBigScreen && room < 480) { bar }
            }
    }
}
