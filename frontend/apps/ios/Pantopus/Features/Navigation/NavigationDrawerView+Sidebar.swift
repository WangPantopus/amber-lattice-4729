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

/// The stacks a pick of the menu takes screens off.
enum NavigationDrawerClearing {
    /// The Place tab's.
    case place
    /// The Mail tab's.
    case mail
    /// The Business Mode tab's on screen.
    case businessTab
    /// Every Business Mode tab's: the mode ends, or acts for another business.
    case business
    /// Those and the Place tab's: from a business to a Home.
    case businessAndPlace

    /// A row's: nil for one whose screen opens on top of what is there.
    @MainActor
    init?(row: NavigationDrawerDestination, in context: NavigationDrawerContext) {
        switch (row, context) {
        case (.mailbox, _), (.homeMailbox, _):
            guard LaunchFeatures.mailbox else { return nil }
            self = .mail
        case (.homeOverview, _): self = .place
        case (_, .business): self = .businessTab
        default: return nil
        }
    }

    /// The switcher's: from a business it leaves that one's tabs, else a Home and Personal start Place again.
    init?(switchTo choice: NavigationDrawerSwitchChoice, from context: NavigationDrawerContext) {
        switch (choice, context) {
        case (.home, .business): self = .businessAndPlace
        case (_, .business): self = .business
        case (.personal, _), (.home, _): self = .place
        default: return nil
        }
    }
}

extension Notification.Name {
    /// Whether a business (its id) takes orders, or how, was changed here: orders paused, the ordering settings saved.
    static let businessOrderingChanged = Notification.Name("businessOrderingChanged")
}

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
                // Another Home or Business picked: its rights, and whether it takes orders now, as when the menu opens.
                .task(id: viewModel.accessKey) { await viewModel.loadAccess() }
                .task(id: viewModel.accessKey) { await viewModel.loadOrdersNow() }
                // Orders paused or taken again right beside it: a menu that slides over reads that at its next opening.
                .onReceive(NotificationCenter.default.publisher(for: .businessOrderingChanged).receive(on: DispatchQueue.main)) { _ in
                    Task { await viewModel.loadOrdersNow() }
                }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("navSidebar")
    }

    /// Runs a pick, after the sidebar's question where it would take an unfinished screen away.
    func clearing(_ stacks: NavigationDrawerClearing?, _ pick: @escaping @MainActor () -> Void) {
        if let stacks, let onClearing { onClearing(stacks, pick) } else { pick() }
    }

    // MARK: Business Mode's sub-tabs

    /// "ORDERS" over Orders · Bookings · Quotes · Inbox, each with what waits in it, the one on screen in the business's
    /// violet.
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
                subTabRow(subTab, isCurrent: subTab == section.current, waiting: section.waiting[subTab] ?? 0)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("navSidebar.subTabs")
    }

    /// As the menu's own rows.
    private func subTabRow(_ subTab: BusinessSubTab, isCurrent: Bool, waiting: Int) -> some View {
        Button {
            clearing(.businessTab) { onBusinessSubTab?(subTab) }
        } label: {
            HStack(spacing: Spacing.s3) {
                Icon(subTab.icon, size: 20, strokeWidth: 2, color: isCurrent ? Theme.Color.business : Theme.Color.appTextSecondary)
                Text(subTab.label)
                    .font(.system(size: 14.5, weight: isCurrent ? .bold : .medium))
                    .foregroundStyle(isCurrent ? Theme.Color.business : Theme.Color.appText)
                Spacer(minLength: Spacing.s2)
                if waiting > 0 { BusinessWaitingCount(count: waiting) }
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 46)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(isCurrent ? Theme.Color.businessBg : Color.clear)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md))
            .pointerRowHover(cornerRadius: Radii.md)
            .padding(.horizontal, Spacing.s2)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        // The label alone, as the other rows' (their count is the value).
        .accessibilityLabel(subTab.label)
        .accessibilityValue(waiting > 0 ? "\(waiting)" : "")
        .accessibilityAddTraits(isCurrent ? .isSelected : [])
        .accessibilityIdentifier("navSidebar.subTab.\(subTab.rawValue)")
    }
}
