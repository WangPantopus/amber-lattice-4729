//
//  ListBesideDetail.swift
//  Pantopus
//
//  A list and the item opened from it side by side on a big screen (the big
//  screens build, founder 2026-12-20: "their big screens are there for a
//  reason"), as Messages and Mail do: the list keeps its column on the leading
//  side and the opened item fills the rest, so going through a list doesn't
//  mean going back and forth. On the open iPhone Duo held sideways the list
//  ends at the fold and the item takes the other side. Where the two don't fit
//  (phones, the closed Duo, the open Duo upright, a narrow iPad window, the
//  accessibility text sizes) it is the list alone, and a tap pushes the item as
//  it always did. Turning or folding to a narrow screen with an item open keeps
//  that item, full width with a Back above it (the list waits behind it), so
//  its scroll and anything typed in it stay; widening again puts the list back
//  beside it.
//
//  For any list screen pushed in a tab's stack (`ListOfRowsView` uses it
//  through `opensBeside(_:)`). The opened item is a plain view, not a pushed
//  screen: anything it opens still pushes onto the tab's stack, over both.
//

import SwiftUI

/// A list with the opened item beside it where both fit, else the list alone.
struct ListBesideDetail<Item: Hashable, ListContent: View, Detail: View, Placeholder: View>: View {
    @Binding private var opened: Item?
    private let hasRows: Bool
    private let isNew: Bool
    private let onItemChanged: (@MainActor () -> Void)?
    private let onItemClosed: (@MainActor () -> Void)?
    private let list: (_ beside: Bool) -> ListContent
    private let detail: (Item) -> Detail
    private let placeholder: () -> Placeholder

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var width: CGFloat = 0
    @State private var hinge: PlaceHinge?

    /// - Parameters:
    ///   - opened: the item open beside the list; set it from a row's tap where `list` is told `beside`.
    ///   - hasRows: false leaves the side beside the list blank, not "Pick a …" next to a list that couldn't be read. The
    ///     same while it reads again, so the note doesn't blink on every tab change.
    ///   - isNew: the list has never had a row: with nothing to open, it keeps the screen to itself, at the window's
    ///     width, instead of a blank side beside "No polls yet". Its first row brings the two sides, and they stay.
    ///   - onItemChanged: the opened item changed, or closed itself (`\.besideList`): read the list's rows again.
    ///   - onItemClosed: the opened item closed itself: takes it off where `opened` asks about typed words before it lets an
    ///     item go (`BesideForm`), since this one is done. Nil sets `opened` to nil.
    ///   - list: the list; `beside` says whether a tap opens beside it (set `opened`) or pushes as before.
    ///   - detail: the opened item. It is told `\.isOpenedBesideList` so a screen hides its own Back, and given
    ///     `\.besideList` to close itself and to say it changed.
    ///   - placeholder: beside the list while nothing is open and it has rows (a short "Pick a …" note).
    init(
        opened: Binding<Item?>,
        hasRows: Bool = true,
        isNew: Bool = false,
        onItemChanged: (@MainActor () -> Void)? = nil,
        onItemClosed: (@MainActor () -> Void)? = nil,
        @ViewBuilder list: @escaping (_ beside: Bool) -> ListContent,
        @ViewBuilder detail: @escaping (Item) -> Detail,
        @ViewBuilder placeholder: @escaping () -> Placeholder
    ) {
        _opened = opened
        self.hasRows = hasRows
        self.isNew = isNew
        self.onItemChanged = onItemChanged
        self.onItemClosed = onItemClosed
        self.list = list
        self.detail = detail
        self.placeholder = placeholder
    }

    var body: some View {
        let allowed = WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
        // A list that never had a row has the screen to itself, at the window's width all the same: its tabs, chips and
        // field stand where its first row will find them.
        let beside = allowed && !(isNew && opened == nil) && width >= ListBesideDetailWidth.minimumScreenWidth
        // Narrowed with an item open: the item keeps the whole width, the list waits behind it.
        let collapsed = !beside && opened != nil
        let listWidth = ListBesideDetailWidth.list(in: width, hinge: hinge)
        let foldGap = beside ? ListBesideDetailWidth.foldGap(in: width, hinge: hinge) : 0
        let detailWidth = beside ? max(0, width - listWidth - foldGap - 1) : width
        HStack(spacing: Spacing.s0) {
            list(beside)
                .frame(width: beside ? listWidth : nil)
                .frame(maxWidth: beside ? nil : .infinity)
                .opacity(collapsed ? 0 : 1)
                .allowsHitTesting(!collapsed)
                .keysRest(while: collapsed)
                .accessibilityHidden(collapsed)
            if beside {
                if foldGap > 0 {
                    // Over the Duo's fold: the opened item starts past it. In the page's own color, as either side is.
                    Theme.Color.appBg.frame(width: foldGap).ignoresSafeArea(edges: .vertical)
                }
                Divider().background(Theme.Color.appBorderSubtle)
                Color.clear.frame(maxWidth: .infinity)
            }
        }
        // The opened item, in the same place in every layout (beside the list, or over it after narrowing), so it is
        // never made anew by a turn, a fold or a resize.
        .overlay(alignment: .trailing) {
            if let opened {
                VStack(spacing: Spacing.s0) {
                    if collapsed {
                        collapsedBackBar
                    }
                    detail(opened)
                        .id(opened)
                        .environment(\.isOpenedBesideList, true)
                        .environment(\.besideList, besideList(with: opened))
                        .frame(maxHeight: .infinity)
                }
                .frame(width: detailWidth)
                .frame(maxHeight: .infinity)
                .background(Theme.Color.appBg)
            } else if beside {
                ZStack {
                    if hasRows {
                        placeholder()
                            .centeredClearOfFold()
                    }
                }
                .frame(width: detailWidth)
                .frame(maxHeight: .infinity)
                .background(Theme.Color.appBg)
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        // The two take the screen's whole width, not the reading column's.
        .readableColumnWidens(from: allowed ? ListBesideDetailWidth.minimumScreenWidth : .infinity)
    }

    private func besideList(with item: Item) -> BesideList {
        BesideList(
            close: {
                // A delete that finishes after another item was opened leaves that one open.
                if opened == item {
                    if let onItemClosed { onItemClosed() } else { opened = nil }
                }
                onItemChanged?()
            },
            itemChanged: { onItemChanged?() }
        )
    }

    /// Above the item kept open after narrowing: back to the list.
    private var collapsedBackBar: some View {
        VStack(spacing: Spacing.s0) {
            Button {
                opened = nil
            } label: {
                HStack(spacing: Spacing.s1) {
                    Icon(.chevronLeft, size: 20, color: Theme.Color.primaryInk)
                    Text("Back to the list")
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryInk)
                }
                .padding(.horizontal, Spacing.s4)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
                .pointerRowHover()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("listBesideDetailBack")
            Divider().background(Theme.Color.appBorderSubtle)
        }
        .background(Theme.Color.appSurface)
    }
}

/// The widths `ListBesideDetail` lays out with.
enum ListBesideDetailWidth {
    /// The narrowest list column: a little narrower than a phone, as Messages' list.
    static let minimumList: CGFloat = 320
    /// The narrowest opened item: the narrowest iPhone's width.
    static let minimumDetail: CGFloat = 375
    /// The narrowest screen that holds both, with a little room: an iPad mini upright (744 pt), the open Duo held
    /// sideways (867 pt inside its side strip) and a page beside another on a 13" iPad with the side menu standing open
    /// (714 pt) do; the open Duo upright (669 pt) and half an iPad (683 pt at most) don't.
    static let minimumScreenWidth: CGFloat = 700
    /// The narrowest opened item that may put a side panel of its own beside its body. The list is a third pane then, so
    /// it takes more room than the page needs alone: a 13" iPad held sideways, not an 11" one.
    static let minimumDetailWithPanel: CGFloat = 840

    /// The opened item's room for two columns of its own (`WideLayout.minimumScreenWidth`).
    private static let twoColumnDetail: CGFloat = 738

    /// The list column in a screen this wide: up to the Duo's fold where it runs down the screen and leaves both sides
    /// room, else about a phone's width, a little more on a big window. It gives up a few points where the opened item gets
    /// its two columns by them: on a 13" iPad held sideways with the side menu open (1,086 or 1,096 pt).
    static func list(in width: CGFloat, hinge: PlaceHinge?) -> CGFloat {
        let widest = width - minimumDetail
        if let hinge, hinge.minX >= minimumList, width - hinge.maxX >= minimumDetail - 40 {
            return min(hinge.minX, widest)
        }
        let ideal: CGFloat = width >= 1100 ? 400 : 360
        let besideTwoColumns = width - 1 - twoColumnDetail
        if besideTwoColumns >= 340 { return min(ideal, besideTwoColumns) }
        return max(minimumList, min(ideal, widest))
    }

    /// The room between a list that ends at the Duo's fold and the opened item: the fold itself; none elsewhere.
    static func foldGap(in width: CGFloat, hinge: PlaceHinge?) -> CGFloat {
        guard let hinge, list(in: width, hinge: hinge) == hinge.minX else { return 0 }
        return hinge.maxX - hinge.minX
    }
}

extension EnvironmentValues {
    /// This screen is open beside the list it was opened from (`ListBesideDetail`): it hides its own Back, since the
    /// list is right there. A screen it pushes doesn't inherit this; a sheet or cover it presents does, and isn't beside
    /// the list. The sheet helpers (`presentationDetentsFittingContentOnIPad` and the page-sized ones) turn it off; a
    /// plain `.sheet` or `.fullScreenCover` puts `.sheetLeavesScreenColumn()` on its content, which clears this and
    /// `besideList`.
    @Entry var isOpenedBesideList = false

    /// The list this screen is open beside (`ListBesideDetail`); nil everywhere else, where a screen that is done pops
    /// itself and its list reads its rows again on the way back.
    @Entry var besideList: BesideList?
}

/// What a screen open beside its list can tell it. Its own `onBack`, `onClose` or `dismiss()` would pop the list.
struct BesideList {
    /// Closes this screen, where it would pop itself once it is done (its item was deleted); the list reads its rows
    /// again.
    let close: @MainActor @Sendable () -> Void
    /// The item changed (paid, voted on, finished): the list reads its rows again and this screen stays open.
    let itemChanged: @MainActor @Sendable () -> Void
}

/// A screen a list builds itself and opens beside it, in the reading column as when it is pushed. `screen` gets the list
/// it is beside: `close` for the screen's `onBack`, `itemChanged` for its `onChanged`.
struct OpenedBesideList<Screen: View>: View {
    @Environment(\.besideList) private var besideList
    private let screen: (BesideList) -> Screen

    init(@ViewBuilder screen: @escaping (BesideList) -> Screen) {
        self.screen = screen
    }

    var body: some View {
        if let besideList {
            screen(besideList)
                .readableColumn()
        }
    }
}

extension View {
    /// A screen's own Back (the shells' top bars use it): hidden, its room kept so the bar's title stays put, while
    /// the screen is open beside the list it came from (`\.isOpenedBesideList`), where the list is right there and
    /// the Back would close nothing. Everywhere else, and on phones always, it shows as before. `when` false leaves it
    /// (a Close that dismisses).
    func backHiddenBesideList(when applies: Bool = true) -> some View {
        modifier(BackHiddenBesideList(applies: applies))
    }

    /// The screen's title in the navigation bar, as `navigationTitle(_:)`; beside a list the bar is the list's and keeps
    /// the list's title.
    func navigationTitleUnlessBesideList(_ title: String) -> some View {
        modifier(TitleUnlessBesideList(title: title))
    }
}

private struct TitleUnlessBesideList: ViewModifier {
    let title: String
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList

    func body(content: Content) -> some View {
        if isOpenedBesideList {
            content
        } else {
            content.navigationTitle(title)
        }
    }
}

private struct BackHiddenBesideList: ViewModifier {
    let applies: Bool
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList

    func body(content: Content) -> some View {
        let hidden = applies && isOpenedBesideList
        // Not drawn, not tapped, not reached by VoiceOver or a keyboard's focus.
        content
            .opacity(hidden ? 0 : 1)
            .allowsHitTesting(!hidden)
            .disabled(hidden)
            .accessibilityHidden(hidden)
    }
}
