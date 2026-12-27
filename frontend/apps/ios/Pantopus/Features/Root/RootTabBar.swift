//
//  RootTabBar.swift
//  Pantopus
//
//  The bar over `RootTabContainer`: Place · Today · Mail · Pulse · Moments ·
//  Plans with the Mailbox on (founder decision 2026-11-13: Mail is third;
//  `RootTab.barTabs`). The same icons, labels and `tab.<id>` ids as the
//  system bar; Mail's red badge counts unopened mail. From November 1 to
//  Christmas, while cards are open, Mail's icon is a red envelope with a gold
//  seal (`ChristmasMailIcon`); its name and badge stay as they are. The
//  labels keep their size at every text size, as the system bar's do, and at
//  the accessibility sizes a long press shows the large content viewer.
//
//  It looks like the system bar it stands in for (founder, 2026-10-30): on
//  iOS 26 and later the floating Liquid Glass capsule, with the selected tab
//  on a pill that slides to the tab tapped; before iOS 26 the flat bar. Where
//  the system puts its bars along the side (an iPhone Duo's strip, iOS 27.1),
//  it is the system side bar's column of icons.
//  Scrolling down a page slides it away, so there's more room to read, and
//  scrolling up brings it back (`RootTabBarScrollWatcher`).
//

// swiftlint:disable file_length

import SwiftUI

/// The selected tab was tapped again: its stack goes back to its root.
struct RootTabReselection: Equatable {
    let tab: RootTab
    /// "Discard changes?" was asked for this tap, and the answer was yes: nothing else asks again.
    var agreed = false
    let id = UUID()
}

/// The room the bar takes at the bottom or side of the screen, which the tabs'
/// screens keep clear (`RootTabContainer`).
struct RootTabBarSpace: Equatable {
    /// Side bars share the system's reserved strip, measured from the
    /// display edge like the floating bottom bar. UIKit uses physical edges.
    var fromLeftEdge: CGFloat = 0
    var fromRightEdge: CGFloat = 0
    /// Height above the bottom safe area (the flat bar).
    var aboveSafeArea: CGFloat = 0
    /// Height from the screen's bottom edge (the floating bar, which reaches
    /// into the Home indicator's area as the system's does).
    var fromBottomEdge: CGFloat = 0

    /// A screen hides the bar.
    static let none = RootTabBarSpace()

    /// What the tabs' screens add to a bottom safe area of `safeAreaBottom`.
    func inset(safeAreaBottom: CGFloat) -> CGFloat {
        max(aboveSafeArea, fromBottomEdge - safeAreaBottom, 0)
    }
}

struct RootTabBar: View {
    /// The flat bar's height above the bottom safe area.
    static let height: CGFloat = 50
    /// The floating bar's capsule, and its distance from the screen's sides
    /// and bottom: the system bar's, measured on an iPhone 17 Pro and an
    /// iPhone SE.
    static let capsuleHeight: CGFloat = 62
    static let edgeInset: CGFloat = 21
    /// The column along the screen's side (an iPhone Duo's strip), and its
    /// distance from that side and the bottom: the system side bar's,
    /// measured on the closed iPhone Duo.
    static let columnWidth: CGFloat = 48
    static let columnEdgeInset: CGFloat = 24
    /// How far the bar slides down when it steps aside: past the screen's edge.
    static let awayDistance: CGFloat = 120

    /// The floating capsule's widest on a big screen, 96 points a tab: stretched across an iPad window its few tabs would
    /// sit far apart. Nil on phones and the closed Duo, where it runs the screen's width.
    @MainActor
    static func capsuleMaxWidth(tabs: Int) -> CGFloat? {
        WideLayout.isBigScreen ? CGFloat(max(tabs, 3)) * 96 : nil
    }

    /// The room this bar takes.
    static var space: RootTabBarSpace {
        isFloating
            ? RootTabBarSpace(fromBottomEdge: capsuleHeight + edgeInset)
            : RootTabBarSpace(aboveSafeArea: height)
    }

    static func space(verticalEdge: HorizontalEdge?, layoutDirection: LayoutDirection) -> RootTabBarSpace {
        guard let verticalEdge else { return space }
        let onLeft = (verticalEdge == .leading) == (layoutDirection == .leftToRight)
        let width = columnWidth + columnEdgeInset
        return RootTabBarSpace(fromLeftEdge: onLeft ? width : 0, fromRightEdge: onLeft ? 0 : width)
    }

    /// The floating glass bar: iOS 26 and later, in an app built with their SDK.
    static var isFloating: Bool {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) { return true }
        #endif
        return false
    }

    let tabs: [RootTab]
    let selected: RootTab
    let badges: [RootTab: Int]
    var verticalEdge: HorizontalEdge?
    /// Mail wears the red envelope (November 1 to Christmas, cards open).
    var christmasMail = false
    /// Business Mode's tabs: the selected one in the business violet (spec 3.1, R6).
    var business = false
    let onSelect: @MainActor (RootTab) -> Void

    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOverEnabled
    @Environment(\.accessibilitySwitchControlEnabled) private var switchControlEnabled

    var body: some View {
        bar
            .environment(\.rootTabBarBusiness, business)
            // VoiceOver reads each tab as "tab, 5 of 6", as on the system bar.
            .accessibilityElement(children: .contain)
            .accessibilityAddTraits(.isTabBar)
            .accessibilityIdentifier("rootTabBar")
            // Stepped aside: below the screen's edge, or faded out with Reduce
            // Motion, as the Pulse header goes.
            .offset(y: isAway && !reduceMotion ? Self.awayDistance : 0)
            .opacity(isAway && reduceMotion ? 0 : 1)
            .allowsHitTesting(!isAway)
            .accessibilityHidden(isAway)
            .animation(reduceMotion ? .easeInOut(duration: 0.2) : .snappy(duration: 0.3), value: isAway)
    }

    /// Scrolled out of the way; never while VoiceOver or Switch Control is
    /// on, where the bar is how people move between tabs.
    private var isAway: Bool {
        verticalEdge == nil && (rootTabs?.barScrolledAway ?? false) && !voiceOverEnabled && !switchControlEnabled
    }

    @ViewBuilder
    private var bar: some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            if let verticalEdge {
                // Measured from the screen's side and bottom, as the system side bar is.
                RootTabFloatingColumn(tabs: tabs, selected: selected, badges: badges, christmasMail: christmasMail, onSelect: onSelect)
                    .frame(width: Self.columnWidth)
                    .padding(.vertical, Self.columnEdgeInset)
                    .padding(verticalEdge == .leading ? .leading : .trailing, Self.columnEdgeInset)
                    .ignoresSafeArea(edges: Edge.Set(verticalEdge == .leading ? .leading : .trailing).union(.bottom))
            } else {
                floatingBar
            }
        } else {
            flatBar
        }
        #else
        flatBar
        #endif
    }

    #if compiler(>=6.2)
    /// The system bar of iOS 26 and later: a glass capsule floating above
    /// the screen's bottom edge, the page showing through it.
    @available(iOS 26.0, *)
    private var floatingBar: some View {
        RootTabFloatingRow(tabs: tabs, selected: selected, badges: badges, christmasMail: christmasMail, onSelect: onSelect)
            .frame(height: Self.capsuleHeight)
            .frame(maxWidth: Self.capsuleMaxWidth(tabs: tabs.count))
            .glassEffect(.regular.interactive(), in: Capsule())
            .padding(.horizontal, Self.edgeInset)
            .padding(.bottom, Self.edgeInset)
            // Measured from the screen's edge, as the system bar is, so it
            // sits the same on a phone with a Home button.
            .ignoresSafeArea(edges: .bottom)
    }
    #endif

    /// The system bar before iOS 26: flat, across the bottom.
    private var flatBar: some View {
        HStack(alignment: .top, spacing: Spacing.s0) {
            ForEach(tabs, id: \.self) { tab in
                RootTabBarItem(tab: tab, isSelected: tab == selected, badge: badges[tab] ?? 0, christmasMail: christmasMail) {
                    onSelect(tab)
                }
            }
        }
        .id(tabs.count)
        .padding(.horizontal, 2)
        .padding(.top, 6)
        // On a wide screen the tabs keep together in its middle, as the floating bar's do.
        .frame(maxWidth: Self.capsuleMaxWidth(tabs: tabs.count))
        .frame(maxWidth: .infinity)
        .frame(height: Self.height, alignment: .top)
        .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) {
            Rectangle()
                .fill(Theme.Color.appBorder)
                .frame(height: 1)
        }
    }
}

/// Read the system's preferred bar edge, including a Duo app beside another
/// app. The content keeps its identity when that edge changes on a fold or turn.
struct RootTabBarPlacementReader<Content: View>: View {
    @ViewBuilder let content: (HorizontalEdge?) -> Content

    var body: some View {
        #if compiler(>=6.4)
        if #available(iOS 27.1, *) {
            RootTabBarVerticalPlacement(content: content)
        } else {
            content(nil)
        }
        #else
        content(nil)
        #endif
    }
}

#if compiler(>=6.4)
@available(iOS 27.1, *)
private struct RootTabBarVerticalPlacement<Content: View>: View {
    @Environment(\.toolbarVerticalEdge) private var verticalEdge
    @ViewBuilder let content: (HorizontalEdge?) -> Content

    var body: some View {
        content(verticalEdge)
    }
}
#endif

#if compiler(>=6.2)
/// The same glass capsule, icons, badges and selection treatment arranged
/// along the system's vertical edge, as the system side bar shows them: icons
/// only (each name is VoiceOver's and the large content viewer's), a tab every
/// 50 points, the selected one on a 42 x 52 pill. Its height fits the
/// available safe area.
@available(iOS 26.0, *)
private struct RootTabFloatingColumn: View {
    static let rowHeight: CGFloat = 50
    /// The first and last tabs' distance from the capsule's ends.
    static let endInset: CGFloat = 5
    /// The selected pill's distance from the capsule's sides.
    static let pillInset: CGFloat = 3

    let tabs: [RootTab]
    let selected: RootTab
    let badges: [RootTab: Int]
    var christmasMail = false
    let onSelect: @MainActor (RootTab) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        GeometryReader { proxy in
            let inset = Self.endInset
            let height = min(proxy.size.height, Self.rowHeight * CGFloat(tabs.count) + 2 * inset)
            let rowHeight = max(0, (height - 2 * inset) / CGFloat(max(tabs.count, 1)))
            ZStack(alignment: .top) {
                if let index = tabs.firstIndex(of: selected) {
                    Capsule()
                        .fill(Theme.Color.appText.opacity(0.08))
                        .frame(height: rowHeight + 2)
                        .padding(.horizontal, Self.pillInset)
                        .offset(y: inset - 1 + CGFloat(index) * rowHeight)
                        .animation(reduceMotion ? nil : .spring(response: 0.35, dampingFraction: 0.78), value: index)
                }
                VStack(spacing: Spacing.s0) {
                    ForEach(tabs, id: \.self) { tab in
                        RootTabBarItem(
                            tab: tab,
                            isSelected: tab == selected,
                            badge: badges[tab] ?? 0,
                            style: .side,
                            christmasMail: christmasMail
                        ) {
                            onSelect(tab)
                        }
                        .frame(height: rowHeight)
                    }
                }
                .id(tabs.count)
                .padding(.vertical, inset)
            }
            .frame(height: height)
            .glassEffect(.regular.interactive(), in: Capsule())
            .frame(maxHeight: .infinity, alignment: .bottom)
        }
    }
}
#endif

/// Where the floating bar's tabs sit across its `width`, as on the system
/// bar: the first and last tabs' pills reach the capsule's ends (`inset` in)
/// and the tabs between are evenly spaced. Each tab answers touches halfway
/// to its neighbors, so every point of the capsule belongs to one.
struct RootTabFloatingLayout {
    let count: Int
    let width: CGFloat
    let inset: CGFloat

    /// The selected tab's pill: each tab's share of the capsule plus 14
    /// points, as the system's 85-point pill over five tabs' 70, at most 85.
    var pillWidth: CGFloat {
        min((width - 2 * inset) / CGFloat(max(count, 1)) + 14, 85)
    }

    /// The middle of the tab at `index`.
    func center(of index: Int) -> CGFloat {
        guard count > 1 else { return width / 2 }
        let first = inset + pillWidth / 2
        let last = width - inset - pillWidth / 2
        return first + (last - first) * CGFloat(index) / CGFloat(count - 1)
    }

    /// The stretch of the capsule the tab at `index` answers to (empty, never
    /// reversed, while the bar is laid out at no width).
    func span(of index: Int) -> ClosedRange<CGFloat> {
        let lower = index == 0 ? 0 : (center(of: index - 1) + center(of: index)) / 2
        let upper = index == count - 1 ? width : (center(of: index) + center(of: index + 1)) / 2
        return lower...max(lower, upper)
    }
}

/// The floating bar's tabs over the pill that marks the selected one.
private struct RootTabFloatingRow: View {
    /// The pill's distance from the capsule's edge.
    static let pillInset: CGFloat = 4

    let tabs: [RootTab]
    let selected: RootTab
    let badges: [RootTab: Int]
    var christmasMail = false
    let onSelect: @MainActor (RootTab) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        GeometryReader { proxy in
            let layout = RootTabFloatingLayout(count: tabs.count, width: proxy.size.width, inset: Self.pillInset)
            ZStack(alignment: .leading) {
                if let index = tabs.firstIndex(of: selected) {
                    Capsule()
                        .fill(Theme.Color.appText.opacity(0.08))
                        .frame(width: layout.pillWidth, height: max(proxy.size.height - 2 * Self.pillInset, 0))
                        .offset(x: layout.center(of: index) - layout.pillWidth / 2)
                        .animation(reduceMotion ? nil : .spring(response: 0.35, dampingFraction: 0.78), value: index)
                }
                HStack(spacing: Spacing.s0) {
                    ForEach(Array(tabs.enumerated()), id: \.element) { index, tab in
                        let span = layout.span(of: index)
                        RootTabBarItem(
                            tab: tab,
                            isSelected: tab == selected,
                            badge: badges[tab] ?? 0,
                            style: .floating(offset: layout.center(of: index) - (span.lowerBound + span.upperBound) / 2),
                            christmasMail: christmasMail
                        ) {
                            onSelect(tab)
                        }
                        .frame(width: span.upperBound - span.lowerBound)
                    }
                }
                // Another number of tabs is another row: VoiceOver kept the first tab's old place, so "Home" lay over
                // the whole bar once a business's other tabs had come (2026-12-21).
                .id(tabs.count)
            }
            .frame(width: proxy.size.width, height: proxy.size.height)
        }
    }
}

private struct RootTabBarItem: View {
    enum Style: Equatable {
        /// Outlined icon over an 11-point name, grey until selected.
        case flat
        /// Filled icon over a 10-point name in the text color, the selected
        /// one in the tint; the icon and name sit `offset` from the middle
        /// of the stretch the tab answers to.
        case floating(offset: CGFloat)
        /// The floating bar's filled icon alone, along the screen's side.
        case side
    }

    let tab: RootTab
    let isSelected: Bool
    let badge: Int
    var style: Style = .flat
    /// The bar asks Mail for the red envelope (November 1 to Christmas, cards open).
    var christmasMail = false
    let action: @MainActor () -> Void
    @Environment(\.rootTabBarBusiness) private var business

    /// Mail's red envelope, selected or not; the name keeps its usual color.
    private var wearsChristmasEnvelope: Bool {
        christmasMail && tab == .mail
    }

    var body: some View {
        Button(action: action) {
            Group {
                switch style {
                case .flat:
                    flatLabel
                case let .floating(offset):
                    floatingLabel
                        .offset(x: offset)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                case .side:
                    floatingIcon
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .contentShape(Rectangle())
            .pointerHighlight(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(accessibilityLabel)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .accessibilityIdentifier("tab.\(tab.id)")
        .accessibilityShowsLargeContentViewer {
            Icon(tab.icon, size: 24)
            Text(tab.label)
        }
    }

    private var flatLabel: some View {
        VStack(spacing: 3) {
            glyph(size: 24, strokeWidth: isSelected ? 2.25 : 1.75, color: flatTint, filled: false)
                .overlay(alignment: .topLeading) {
                    if badge > 0, tab.badgeIsDot {
                        RootTabDot(ring: true)
                            .offset(x: 17, y: -2)
                            .accessibilityIdentifier("tab.\(tab.id).badge")
                    } else if badge > 0 {
                        RootTabBadge(count: badge, ring: true)
                            .offset(x: 16, y: -5)
                    }
                }
            Text(tab.label)
                .font(.system(size: 11, weight: isSelected ? .semibold : .medium))
                .foregroundStyle(flatTint)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .top)
    }

    private var floatingLabel: some View {
        // Icon and name on the system bar's lines (the extra point at the top
        // lowers them half a point in the capsule).
        VStack(spacing: 3.5) {
            floatingIcon
            Text(tab.label)
                .font(.system(size: 10, weight: .medium))
                .foregroundStyle(floatingTint)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .padding(.top, 1)
    }

    /// The tab's icon, outlined (flat bar) or filled; Mail's red envelope in the season.
    @ViewBuilder
    private func glyph(size: CGFloat, strokeWidth: CGFloat = 2, color: Color, filled: Bool) -> some View {
        if wearsChristmasEnvelope {
            ChristmasMailIcon(size: size)
        } else {
            Icon(tab.icon, size: size, strokeWidth: strokeWidth, color: color).symbolVariant(filled ? .fill : .none)
        }
    }

    private var floatingIcon: some View {
        glyph(size: 23, color: floatingTint, filled: true)
            .overlay(alignment: .topLeading) {
                if badge > 0, tab.badgeIsDot {
                    RootTabDot(ring: false)
                        .offset(x: 16, y: -2)
                        .accessibilityIdentifier("tab.\(tab.id).badge")
                } else if badge > 0 {
                    RootTabBadge(count: badge, ring: false)
                        .offset(x: 15, y: -5)
                }
            }
    }

    private var flatTint: Color {
        isSelected ? (business ? Theme.Color.business : Theme.Color.primaryInk) : Theme.Color.appTextSecondary
    }

    /// The system bar's colors: the app's tint for the selected tab (the business violet in Business Mode).
    private var floatingTint: Color {
        isSelected ? (business ? Theme.Color.business : Theme.Color.primaryTint) : Theme.Color.appText
    }

    /// "Mail, 3 unopened", "Messages, 2 unread", or the tab's name.
    private var accessibilityLabel: String {
        guard badge > 0 else { return tab.label }
        if tab.badgeIsDot { return "\(tab.label), new" }
        return switch tab {
        case .mail: "\(tab.label), \(badge) unopened"
        case .businessOrders: "\(tab.label), \(badge) new"
        default: "\(tab.label), \(badge) unread"
        }
    }
}

/// A badge without a number: something new (the Moments tab).
struct RootTabDot: View {
    /// The flat bar's ring in the bar's color; the glass bar's has none.
    let ring: Bool

    var body: some View {
        Circle()
            .fill(Theme.Color.errorSolid)
            .frame(width: 10, height: 10)
            .overlay {
                if ring { Circle().strokeBorder(Theme.Color.appSurface, lineWidth: 2).padding(-2) }
            }
            .accessibilityHidden(true)
    }
}

struct RootTabBadge: View {
    let count: Int
    /// The flat bar's ring in the bar's color; the glass bar's badges have none.
    let ring: Bool

    var body: some View {
        Text(count > 99 ? "99+" : "\(count)")
            .font(.system(size: 11, weight: .bold))
            .foregroundStyle(Theme.Color.appTextInverse)
            .lineLimit(1)
            .padding(.horizontal, 5)
            .frame(minWidth: 18, minHeight: 18)
            .background(Capsule().fill(Theme.Color.errorSolid))
            .overlay {
                if ring { Capsule().strokeBorder(Theme.Color.appSurface, lineWidth: 2) }
            }
            .fixedSize()
            .accessibilityHidden(true)
    }
}
