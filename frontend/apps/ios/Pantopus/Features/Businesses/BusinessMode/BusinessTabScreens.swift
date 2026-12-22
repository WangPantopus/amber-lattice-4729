//
//  BusinessTabScreens.swift
//  Pantopus
//
//  The roots of Business Mode's five tabs (spec 3.2, R5–R7): Home (the owner dashboard with the command center on
//  top), Orders (Orders · Bookings · Quotes · Inbox), Catalog (Items & stock · Hours & booking · Registers, titled
//  "Menu & Hours" for food businesses and "Catalog & Services" otherwise), Money (the Money hub, or Invoices · Payments
//  while it is off), Customers (Customers · Reviews · Loyalty & Offers · Insights). Each sub-tab is the screen the
//  business side menu row opened before, drawn under the tab's own header (☰, the tab's title, the business's name in
//  violet); a sub-tab shows only where the person may open it. What a screen opens is pushed on the tab's own stack.
//

import SwiftUI

/// What a Business Mode tab root needs from its stack.
struct BusinessTabContext {
    let businessId: String
    let businessName: String
    let access: NavigationDrawerAccess?
    /// What the person may open couldn't be read, and how to ask again.
    let accessFailed: Bool
    let retryAccess: @MainActor () -> Void
    let push: @MainActor @Sendable (HubRoute) -> Void
    /// What another screen or a link last asked this tab for; asked again, it is followed again.
    let asked: BusinessTabRequest?
    /// The business's page as people see it; nil while it isn't published.
    var openPublicPage: (@MainActor () -> Void)?
    /// "Share your page link"'s words.
    var shareText: String?
}

// MARK: - The tab header

/// ☰, the tab's title and the business in violet, on every Business Mode root (NAV-7, R6's tint).
struct BusinessTabHeader: View {
    let tab: RootTab
    let title: String
    let businessName: String
    var onOpenPublicPage: (@MainActor () -> Void)?

    var body: some View {
        HStack(spacing: Spacing.s1) {
            NavigationMenuButton(accessibilityIdentifier: "business.\(tab.id).menu")
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .font(.system(size: 20, weight: .bold))
                    .kerning(-0.3)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                    .accessibilityAddTraits(.isHeader)
                HStack(spacing: 4) {
                    Circle().fill(Theme.Color.business).frame(width: 6, height: 6)
                    Text(businessName)
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.business)
                        .lineLimit(1)
                }
                .accessibilityElement(children: .combine)
                .accessibilityLabel("Acting as \(businessName)")
            }
            Spacer(minLength: Spacing.s2)
            if let onOpenPublicPage { publicPage(onOpenPublicPage) }
        }
        .padding(.leading, Spacing.s1)
        .padding(.trailing, Spacing.s3)
        .padding(.vertical, Spacing.s1)
        .background(
            LinearGradient(colors: [Theme.Color.businessBg, Theme.Color.appBg], startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea(edges: .top)
        )
    }

    /// "View public page ↗" (spec 3.2), shorter beside a long title.
    private func publicPage(_ open: @escaping @MainActor () -> Void) -> some View {
        Button(action: open) {
            HStack(spacing: 3) {
                ViewThatFits(in: .horizontal) {
                    Text("View public page").fixedSize()
                    Text("Public page").fixedSize()
                }
                .font(.system(size: 12.5, weight: .semibold))
                Icon(.arrowUpRight, size: 13, strokeWidth: 2.4, color: Theme.Color.business)
            }
            .foregroundStyle(Theme.Color.business)
            .padding(.horizontal, 10)
            .frame(minHeight: 32)
            .background(Theme.Color.businessBg, in: Capsule())
            .overlay(Capsule().stroke(Theme.Color.business.opacity(0.25), lineWidth: 1))
            .pointerLift(cornerRadius: Radii.pill)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("View public page")
        .accessibilityIdentifier("business.\(tab.id).publicPage")
    }
}

// MARK: - A tab with sub-tabs

/// A Business Mode tab whose sub-tabs sit under its header (Orders, Catalog, Money, Customers). On a wide iPad window
/// they are down the left instead: in the side menu while it stays open there, else in the tab's own sidebar.
struct BusinessSubTabHub<Content: View>: View {
    let tab: RootTab
    let title: String
    let context: BusinessTabContext
    /// Sub-tabs this server has nothing for.
    var without: Set<BusinessSubTab> = []
    @ViewBuilder let content: (BusinessSubTab) -> Content
    /// What the person picked, and what had been asked by then: a later ask wins.
    @State private var picked: Pick?
    /// The sub-tabs opened so far stay alive, so going back keeps where each was.
    @State private var opened: Set<BusinessSubTab> = []
    /// The tab's width in the window, for where the sub-tabs go.
    @State private var width: CGFloat = 0
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?

    private struct Pick: Equatable {
        let sub: BusinessSubTab
        let after: UUID?
    }

    private var shown: [BusinessSubTab] {
        (context.access?.subTabs(of: tab) ?? []).filter { !without.contains($0) }
    }

    /// What waits in a sub-tab, beside its name ("Orders 2"), the same numbers Home's banner says.
    private func waiting(in sub: BusinessSubTab) -> Int? {
        let store = ActiveNowStore.shared
        let count = switch sub {
        case .orders: store.newOrders(businessId: context.businessId)
        case .bookings: store.asked(businessId: context.businessId).bookings
        case .quotes: store.asked(businessId: context.businessId).quotes
        default: 0
        }
        return count > 0 ? count : nil
    }

    private var current: BusinessSubTab? {
        let mine = picked.flatMap { shown.contains($0.sub) ? $0 : nil }
        if let mine, mine.after == context.asked?.id { return mine.sub }
        if let asked = context.asked?.subTab, shown.contains(asked) { return asked }
        return mine?.sub ?? shown.first
    }

    var body: some View {
        let inMenu = rootTabs?.businessSidebarTab == tab
        let inSidebar = shown.count > 1 && !inMenu && WideLayout.showsSidebar(width: width, dynamicTypeSize: dynamicTypeSize)
        VStack(spacing: Spacing.s0) {
            BusinessTabHeader(tab: tab, title: title, businessName: context.businessName, onOpenPublicPage: context.openPublicPage)
            if shown.count > 1 {
                if !inMenu, !inSidebar { strip }
                Divider().background(Theme.Color.appBorderSubtle)
            }
            // The screens keep their place in the tree with or without the sidebar, so turning the iPad or resizing the
            // window keeps where each one was.
            HStack(spacing: Spacing.s0) {
                if inSidebar {
                    BusinessSubTabSidebar(
                        tab: tab,
                        shown: shown,
                        current: current,
                        waiting: { waiting(in: $0) },
                        onSelect: show
                    )
                    Divider().background(Theme.Color.appBorderSubtle)
                }
                screens
            }
        }
        .background(Theme.Color.appBg)
        .toolbar(.hidden, for: .navigationBar)
        // Its buttons and lit chips are violet too, not only the strip.
        .environment(\.mainButtonKind, .business)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        // The header and the sub-tabs take the window's width, ☰ in its corner; each screen below has its own column.
        .readableColumnWidens(from: 0)
        // The one a tab first shows stays open behind the others too: what was typed in it, and where it was, are kept.
        .onChange(of: current, initial: true) { _, shown in if let shown { opened.insert(shown) } }
        // What the side menu lists: said again whenever it turns to this tab, since the last tab on screen said its own.
        .onChange(of: inMenu ? menuSection : nil, initial: true) { _, section in
            if let section { rootTabs?.businessSidebar = section }
        }
        // Read as the tab shows and at each sub-tab, so one just answered leaves the count.
        .task(id: "\(current?.rawValue ?? "") \(scenePhase == .active)") {
            guard tab == .businessOrders, scenePhase == .active, let access = context.access else { return }
            await ActiveNowStore.shared.readAsked(
                businessId: context.businessId,
                bookings: access.allows(.bookings),
                quotes: access.allows(.quotes)
            )
        }
    }

    private var menuSection: BusinessSidebarSection {
        BusinessSidebarSection(
            tab: tab,
            businessId: context.businessId,
            title: title,
            shown: shown,
            current: current,
            waiting: shown.reduce(into: [:]) { counts, sub in counts[sub] = waiting(in: sub) },
            asked: context.asked?.id,
            select: show
        )
    }

    private func show(_ sub: BusinessSubTab) {
        opened.insert(sub)
        picked = Pick(sub: sub, after: context.asked?.id)
    }

    private var strip: some View {
        TabStrip(
            tabs: shown.map { ListOfRowsTab(id: $0.rawValue, label: $0.label, count: waiting(in: $0)) },
            selected: Binding(
                get: { current?.rawValue ?? "" },
                set: { id in
                    if let sub = BusinessSubTab(rawValue: id) { show(sub) }
                }
            ),
            ink: Theme.Color.business,
            line: Theme.Color.business
        )
        // Off the half-folded Duo's crease, as every strip.
        .besideFold()
        .background(Theme.Color.appSurface)
        .accessibilityIdentifier("business.\(tab.id).subTabs")
    }

    private var screens: some View {
        ZStack {
            if let current {
                ForEach(Array(opened.union([current])), id: \.self) { sub in
                    content(sub)
                        // Its own reading column: a screen kept open behind this one can take the window's width (two
                        // columns, a list beside what it opens) without widening the one that shows.
                        .readableColumn()
                        .opacity(sub == current ? 1 : 0)
                        .allowsHitTesting(sub == current)
                        .keysRest(while: sub != current)
                        .accessibilityHidden(sub != current)
                        .environment(\.isHiddenSubTab, sub != current)
                }
            } else {
                BusinessAccessNote(
                    businessName: context.businessName,
                    isReading: context.access == nil,
                    failed: context.accessFailed,
                    identifier: "business.\(tab.id).error",
                    retry: context.retryAccess
                )
                .readableColumn()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

// MARK: - Before there is something to show

/// Where a business's screens will be: what the person may open there is still being read, couldn't be, or is nothing.
struct BusinessAccessNote: View {
    let businessName: String
    let isReading: Bool
    let failed: Bool
    let identifier: String
    let retry: @MainActor () -> Void

    var body: some View {
        if isReading, failed {
            EmptyState(
                icon: .cloudOff,
                headline: "Couldn't load \(businessName)",
                subcopy: "Check your connection and try again.",
                cta: EmptyState.CTA(title: "Try again") { await MainActor.run { retry() } },
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .centeredClearOfFold()
            .accessibilityIdentifier(identifier)
        } else if isReading {
            LevelCardGrid(phoneSpacing: Spacing.s3) {
                ForEach(0..<3, id: \.self) { _ in Shimmer(height: 76, cornerRadius: Radii.lg) }
            }
            .padding(Spacing.s4)
            .frame(maxHeight: .infinity, alignment: .top)
        } else {
            EmptyState(
                icon: .lock,
                headline: "Nothing here for your role",
                subcopy: "Ask an owner if you need to open this part of the business."
            )
            .centeredClearOfFold()
        }
    }
}
