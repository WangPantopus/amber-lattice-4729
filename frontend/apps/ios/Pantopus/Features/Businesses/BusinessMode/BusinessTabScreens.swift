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
    let push: @MainActor @Sendable (HubRoute) -> Void
    /// A sub-tab another screen or a link asked for, once.
    let requestedSubTab: BusinessSubTab?
    /// An order a link named (Orders · Orders opens on it).
    let orderId: String?
}

// MARK: - The tab header

/// ☰, the tab's title and the business in violet, on every Business Mode root (NAV-7, R6's tint).
struct BusinessTabHeader: View {
    let tab: RootTab
    let title: String
    let businessName: String
    var onOpenPublicPage: (() -> Void)?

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
            if let onOpenPublicPage {
                Button(action: onOpenPublicPage) {
                    HStack(spacing: 3) {
                        Text("Public page")
                            .font(.system(size: 12.5, weight: .semibold))
                        Icon(.arrowUpRight, size: 13, strokeWidth: 2.4, color: Theme.Color.business)
                    }
                    .foregroundStyle(Theme.Color.business)
                    .padding(.horizontal, Spacing.s2)
                    .frame(minHeight: 32)
                    .background(Theme.Color.businessBg, in: Capsule())
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("View public page")
                .accessibilityIdentifier("business.\(tab.id).publicPage")
            }
        }
        .padding(.leading, Spacing.s1)
        .padding(.trailing, Spacing.s3)
        .padding(.vertical, Spacing.s1)
        .background(
            LinearGradient(colors: [Theme.Color.businessBg, Theme.Color.appBg], startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea(edges: .top)
        )
    }
}

// MARK: - A tab with sub-tabs

/// A Business Mode tab whose sub-tabs sit under its header (Orders, Catalog, Money, Customers).
struct BusinessSubTabHub<Content: View>: View {
    let tab: RootTab
    let title: String
    let context: BusinessTabContext
    @ViewBuilder let content: (BusinessSubTab) -> Content
    @State private var selected: BusinessSubTab?
    /// The sub-tabs opened so far stay alive, so going back keeps where each was.
    @State private var opened: Set<BusinessSubTab> = []

    private var shown: [BusinessSubTab] {
        context.access?.subTabs(of: tab) ?? []
    }

    private var current: BusinessSubTab? {
        if let selected, shown.contains(selected) { return selected }
        if let asked = context.requestedSubTab, shown.contains(asked) { return asked }
        return shown.first
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            BusinessTabHeader(tab: tab, title: title, businessName: context.businessName)
            if shown.count > 1 {
                TabStrip(
                    tabs: shown.map { ListOfRowsTab(id: $0.rawValue, label: $0.label) },
                    selected: Binding(
                        get: { current?.rawValue ?? "" },
                        set: { id in
                            guard let sub = BusinessSubTab(rawValue: id) else { return }
                            opened.insert(sub)
                            selected = sub
                        }
                    )
                )
                .background(Theme.Color.appSurface)
                .accessibilityIdentifier("business.\(tab.id).subTabs")
                Divider().background(Theme.Color.appBorderSubtle)
            }
            ZStack {
                if context.access == nil {
                    VStack(spacing: Spacing.s3) {
                        ForEach(0..<3, id: \.self) { _ in Shimmer(height: 76, cornerRadius: Radii.lg) }
                    }
                    .padding(Spacing.s4)
                    .frame(maxHeight: .infinity, alignment: .top)
                } else if let current {
                    ForEach(Array(opened.union([current])), id: \.self) { sub in
                        content(sub)
                            .opacity(sub == current ? 1 : 0)
                            .allowsHitTesting(sub == current)
                            .accessibilityHidden(sub != current)
                    }
                } else {
                    EmptyState(
                        icon: .lock,
                        headline: "Nothing here for your role",
                        subcopy: "Ask an owner if you need to open this part of the business."
                    )
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(Theme.Color.appBg)
        .toolbar(.hidden, for: .navigationBar)
        .onChange(of: context.requestedSubTab) { _, asked in
            if let asked {
                opened.insert(asked)
                selected = asked
            }
        }
    }
}
