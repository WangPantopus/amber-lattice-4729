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
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("View public page")
        .accessibilityIdentifier("business.\(tab.id).publicPage")
    }
}

// MARK: - A tab with sub-tabs

/// A Business Mode tab whose sub-tabs sit under its header (Orders, Catalog, Money, Customers).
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
    @Environment(\.scenePhase) private var scenePhase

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
        VStack(spacing: Spacing.s0) {
            BusinessTabHeader(tab: tab, title: title, businessName: context.businessName, onOpenPublicPage: context.openPublicPage)
            if shown.count > 1 {
                TabStrip(
                    tabs: shown.map { ListOfRowsTab(id: $0.rawValue, label: $0.label, count: waiting(in: $0)) },
                    selected: Binding(
                        get: { current?.rawValue ?? "" },
                        set: { id in
                            guard let sub = BusinessSubTab(rawValue: id) else { return }
                            picked = Pick(sub: sub, after: context.asked?.id)
                        }
                    ),
                    ink: Theme.Color.business,
                    line: Theme.Color.business
                )
                .background(Theme.Color.appSurface)
                .accessibilityIdentifier("business.\(tab.id).subTabs")
                Divider().background(Theme.Color.appBorderSubtle)
            }
            ZStack {
                if let current {
                    ForEach(Array(opened.union([current])), id: \.self) { sub in
                        content(sub)
                            .opacity(sub == current ? 1 : 0)
                            .allowsHitTesting(sub == current)
                            .accessibilityHidden(sub != current)
                    }
                } else {
                    BusinessAccessNote(
                        businessName: context.businessName,
                        isReading: context.access == nil,
                        failed: context.accessFailed,
                        identifier: "business.\(tab.id).error",
                        retry: context.retryAccess
                    )
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(Theme.Color.appBg)
        .toolbar(.hidden, for: .navigationBar)
        // Its buttons and lit chips are violet too, not only the strip.
        .environment(\.mainButtonKind, .business)
        .onChange(of: current, initial: true) { _, shown in
            if let shown { opened.insert(shown) }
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
            VStack(spacing: Spacing.s3) {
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
