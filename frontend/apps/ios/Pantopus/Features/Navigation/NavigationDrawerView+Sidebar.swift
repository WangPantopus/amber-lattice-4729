//
//  NavigationDrawerView+Sidebar.swift
//  Pantopus
//
//  The side menu as a sidebar beside the tabs on a wide iPad window
//  (`RootSideMenuHost`, founder 2026-12-20): the same menu, part of the window
//  instead of sliding over it. In Business Mode it also lists the sub-tabs of
//  the tab on screen, above the business's setup rows.
//

import SwiftUI

extension NavigationDrawerView {
    /// The menu as part of the window: its surface to the top and bottom edges, a line between it and the tabs.
    var sidebar: some View {
        GeometryReader { geo in
            menu(bottomInset: geo.safeAreaInsets.bottom)
                .background { Theme.Color.appSurface.ignoresSafeArea() }
                .overlay(alignment: .trailing) {
                    Rectangle()
                        .fill(Theme.Color.appBorder)
                        .frame(width: 1)
                        .ignoresSafeArea(edges: .vertical)
                }
                .ignoresSafeArea(edges: .bottom)
                .task(id: viewModel.accessKey) { await viewModel.loadAccess() }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("navSidebar")
    }

    // MARK: Business Mode's sub-tabs

    /// "ORDERS" over Orders · Bookings · Quotes · Inbox, the one on screen in the business's violet.
    func businessSubTabRows(_ section: BusinessSidebarSection) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            Text(section.title.uppercased())
                .font(.system(size: 11, weight: .bold))
                .kerning(0.9)
                .foregroundStyle(Theme.Color.appTextMuted)
                .padding(.horizontal, Spacing.s5)
                .padding(.top, Spacing.s4)
                .padding(.bottom, Spacing.s2)
                .accessibilityAddTraits(.isHeader)
            ForEach(section.shown, id: \.self) { subTab in
                subTabRow(subTab, isCurrent: subTab == section.current)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("navSidebar.subTabs")
    }

    /// As the menu's own rows.
    private func subTabRow(_ subTab: BusinessSubTab, isCurrent: Bool) -> some View {
        Button {
            onBusinessSubTab?(subTab)
        } label: {
            HStack(spacing: Spacing.s3) {
                Icon(subTab.icon, size: 20, strokeWidth: 2, color: isCurrent ? Theme.Color.business : Theme.Color.appTextSecondary)
                Text(subTab.label)
                    .font(.system(size: 14.5, weight: isCurrent ? .bold : .medium))
                    .foregroundStyle(isCurrent ? Theme.Color.business : Theme.Color.appText)
                Spacer(minLength: Spacing.s2)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 46)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(isCurrent ? Theme.Color.businessBg : Color.clear)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md))
            .padding(.horizontal, Spacing.s2)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isCurrent ? .isSelected : [])
        .accessibilityIdentifier("navSidebar.subTab.\(subTab.rawValue)")
    }
}
