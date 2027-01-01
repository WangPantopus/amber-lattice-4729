//
//  MailboxRootContent.swift
//  Pantopus
//
//  The Mailbox's drawers and tabs (Mail tab drawings, board "Main"): the
//  Me · Home · Biz chips with their unopened counts, then Sent (no count),
//  the routing banner when mail needs a Home picked, and the Incoming ·
//  Counter · Vault tabs (hidden while Sent shows). The "My mail day" button
//  is gone with scanning (founder decision 2026-10-26).
//

import SwiftUI

/// Drawer chips, the routing banner and the tabs, between the hero and the mail.
struct MailboxRootHeader: View {
    let viewModel: MailboxRootViewModel

    var body: some View {
        VStack(spacing: Spacing.s0) {
            drawerRow
            if viewModel.pendingRoutingCount > 0 {
                pendingRoutingBanner
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .padding(.horizontal, Spacing.s4)
                    .padding(.bottom, Spacing.s2)
            }
            if !viewModel.showsSent {
                tabBar
                    .padding(.horizontal, Spacing.s2)
            }
        }
    }

    /// "N items need routing" — opens the disambiguation queue. Rendered
    /// only when `GET /api/mailbox/v2/pending` returned rows. Mirrors RN
    /// (`src/app/mailbox/index.tsx:176-188`).
    private var pendingRoutingBanner: some View {
        Button(action: viewModel.openRoutingQueue) {
            HStack(spacing: Spacing.s2) {
                Icon(.helpCircle, size: 16, strokeWidth: 2.2, color: Theme.Color.warning)
                Text(viewModel.pendingRoutingLabel)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.warning)
                    .multilineTextAlignment(.leading)
                Spacer(minLength: Spacing.s0)
                Icon(.chevronRight, size: 14, strokeWidth: 2.2, color: Theme.Color.warning)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, 10)
            .frame(minHeight: 44)
            .frame(maxWidth: .infinity)
            .background(Theme.Color.warningBg)
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.warningLight).frame(height: 1)
        }
        .accessibilityLabel("\(viewModel.pendingRoutingLabel). Opens the routing queue.")
        .accessibilityIdentifier("mailboxRootPendingBanner")
    }

    @ViewBuilder
    private var drawerRow: some View {
        if WideLayout.mayBeBigScreen {
            // The Mailbox's column on an iPad and on the open Duo's left half: every chip whole and in view, a little
            // tighter or without their icons where they need it, and on two lines before one of them is out of sight. The
            // closed Duo scrolls the row as a phone does.
            ViewThatFits(in: .horizontal) {
                chips(.full)
                if WideLayout.isBigScreen {
                    chips(.tight)
                    chips(.bare)
                    chips(.slim)
                    chipsOnTwoLines
                } else {
                    scrollingChips
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityIdentifier("mailboxRootDrawerRow")
        } else {
            scrollingChips
        }
    }

    private var scrollingChips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            chips(.full)
        }
        .accessibilityIdentifier("mailboxRootDrawerRow")
    }

    private func chips(_ fit: MailboxDrawerChip.Fit) -> some View {
        HStack(spacing: fit.gap) { eachChip(fit) }
            .padding(.horizontal, fit == .full ? Spacing.s4 : Spacing.s3)
            .padding(.top, Spacing.s4)
            .padding(.bottom, Spacing.s1)
    }

    /// Where not even the narrowest row holds them all.
    private var chipsOnTwoLines: some View {
        FilterSheetFlowLayout(spacing: MailboxDrawerChip.Fit.tight.gap) { eachChip(.tight) }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s4)
            .padding(.bottom, Spacing.s1)
    }

    @ViewBuilder
    private func eachChip(_ fit: MailboxDrawerChip.Fit) -> some View {
        ForEach(viewModel.drawers) { drawer in
            MailboxDrawerChip(
                label: drawer.label,
                icon: drawer.icon,
                accent: drawer.accent,
                isActive: drawer == viewModel.selectedDrawer && !viewModel.showsSent,
                unread: viewModel.drawerBadge(drawer),
                fit: fit
            ) {
                viewModel.selectDrawer(drawer)
            }
            // Each chip whole: a row that doesn't fit is never squeezed (it gives way to a narrower one, or scrolls).
            .fixedSize()
            .accessibilityIdentifier("mailboxRootDrawer.\(drawer.rawValue)")
            // The guidance pointer "Me and Home": one ring around both chips.
            .guidanceAnchor(.tipMailMeHome, when: drawer == .me || drawer == .home)
        }
        // What you've sent: not a drawer, so no count.
        if viewModel.showsSentChip {
            MailboxDrawerChip(
                label: "Sent",
                icon: .send,
                accent: MailboxDrawer.me.accent,
                isActive: viewModel.showsSent,
                unread: 0,
                fit: fit
            ) {
                viewModel.selectSent()
            }
            .fixedSize()
            .accessibilityIdentifier("mailboxRootDrawer.sent")
        }
    }

    private var tabBar: some View {
        HStack(spacing: Spacing.s0) {
            ForEach(viewModel.mailTabs) { tab in
                MailboxTabSegment(
                    id: tab.rawValue,
                    label: tab.label,
                    count: viewModel.tabBadge(tab),
                    isActive: tab == viewModel.currentTab
                ) {
                    viewModel.selectTab(tab)
                }
            }
        }
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        .accessibilityIdentifier("mailboxRootTabBar")
    }
}

// MARK: - Drawer chip

private struct MailboxDrawerChip: View {
    @Environment(\.colorScheme) private var colorScheme
    let label: String
    let icon: PantopusIcon
    let accent: Color
    let isActive: Bool
    let unread: Int
    /// How much room it takes: as drawn, a little tighter, without its icon, or that and tighter still (an iPad's narrow
    /// Mail column, for a person with a business and Earn).
    var fit: Fit = .full
    let onTap: () -> Void

    enum Fit {
        case full, tight, bare, slim

        /// Between the chips, and between a chip's parts.
        var gap: CGFloat {
            switch self {
            case .full: Spacing.s2
            case .tight, .bare: 6
            case .slim: Spacing.s1
            }
        }

        var leading: CGFloat {
            switch self {
            case .full: Spacing.s3
            case .tight, .bare: 10
            case .slim: Spacing.s2
            }
        }

        var trailing: CGFloat {
            switch self {
            case .full: 14
            case .tight, .bare: 11
            case .slim: Spacing.s2
            }
        }
    }

    var body: some View {
        Button(action: onTap) {
            HStack(spacing: fit.gap) {
                if fit == .full || fit == .tight {
                    Icon(icon, size: 16, color: foreground)
                }
                Text(label)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(foreground)
                    .lineLimit(1)
                if unread > 0 {
                    MailboxChipBadge(count: unread, onAccent: isActive, accent: accent)
                }
            }
            .padding(.leading, fit.leading)
            .padding(.trailing, fit.trailing)
            .frame(height: 40)
            .background(background)
            .overlay(
                Capsule().stroke(isActive ? Color.clear : Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(Capsule())
            .pointerLift(cornerRadius: Radii.pill)
            .frame(minHeight: 44, alignment: .center)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(unread > 0 ? "\(label), \(unread) unopened" : label)
        .accessibilityAddTraits(isActive ? [.isButton, .isSelected] : .isButton)
    }

    /// The identity colours lighten in dark mode so they read on the dark page; white on the filled chip falls to 2.1:1
    /// there, so the page colour is the ink.
    private var foreground: Color {
        guard isActive else { return Theme.Color.appTextSecondary }
        return colorScheme == .dark ? Theme.Color.appBg : Theme.Color.appTextInverse
    }

    private var background: Color {
        isActive ? accent : Theme.Color.appSurface
    }
}

/// Top-right unread count badge on a drawer chip. Colours invert on the
/// active (filled) chip so the count stays legible.
private struct MailboxChipBadge: View {
    @Environment(\.colorScheme) private var colorScheme
    let count: Int
    let onAccent: Bool
    let accent: Color

    var body: some View {
        Text("\(count)")
            .font(.system(size: 10, weight: .bold))
            .foregroundStyle(onAccent ? accent : Theme.Color.primaryInkStrong)
            .padding(.horizontal, 6)
            .frame(minWidth: 20, minHeight: 20)
            .background(fill)
            .clipShape(Capsule())
            .accessibilityHidden(true)
    }

    /// On the filled chip the count sits on the page colour in dark mode (white there would put the accent number at
    /// 2.1:1); on a plain chip, on a light tint of the brand colour.
    private var fill: Color {
        guard onAccent else { return Theme.Color.primary50 }
        return colorScheme == .dark ? Theme.Color.appBg : Theme.Color.appTextInverse
    }
}

// MARK: - Tab segment

private struct MailboxTabSegment: View {
    let id: String
    let label: String
    let count: Int?
    let isActive: Bool
    let onTap: () -> Void

    var body: some View {
        Button(action: onTap) {
            VStack(spacing: Spacing.s1) {
                HStack(spacing: Spacing.s1) {
                    Text(label)
                        .font(.system(size: 13, weight: isActive ? .bold : .medium))
                        .foregroundStyle(isActive ? Theme.Color.primaryInk : Theme.Color.appTextMuted)
                    if let count {
                        MailboxTabCount(count: count, isActive: isActive)
                    }
                }
                .frame(maxWidth: .infinity)
                Rectangle()
                    .fill(isActive ? Theme.Color.primary600 : Color.clear)
                    .frame(height: 2.5)
                    .clipShape(Capsule())
                    .padding(.horizontal, Spacing.s5)
            }
            .padding(.top, Spacing.s3)
            .frame(maxWidth: .infinity, minHeight: 44)
            .contentShape(Rectangle())
            .pointerHighlight()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("mailboxRootTab.\(id)")
        .accessibilityLabel(count.map { "\(label), \($0) unopened" } ?? label)
        .accessibilityAddTraits(isActive ? [.isButton, .isSelected] : .isButton)
    }
}

private struct MailboxTabCount: View {
    let count: Int
    let isActive: Bool

    var body: some View {
        Text("\(count)")
            .font(.system(size: 10, weight: .bold))
            .foregroundStyle(isActive ? Theme.Color.appTextInverse : Theme.Color.appTextSecondary)
            .padding(.horizontal, 5)
            .frame(minWidth: 18, minHeight: 16)
            .background(isActive ? Theme.Color.primarySolid : Theme.Color.appSurfaceSunken)
            .clipShape(Capsule())
            .accessibilityHidden(true)
    }
}
