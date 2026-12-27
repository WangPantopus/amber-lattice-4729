//
//  BusinessSubTabSidebar.swift
//  Pantopus
//
//  A Business Mode tab's sub-tabs down the left of a wide iPad window (founder, 2026-12-20: "Business Mode sidebar"),
//  in place of the strip under the tab's header: the side menu's rows, in the business's violet. It is there while the
//  side menu is folded away; open, the menu lists them itself, so there is one rail. Narrower windows, the iPhone Duo
//  and phones keep the strip (`WideLayout.showsSidebar`).
//

import SwiftUI

struct BusinessSubTabSidebar: View {
    let tab: RootTab
    let shown: [BusinessSubTab]
    let current: BusinessSubTab?
    /// What waits in a sub-tab, as the strip says it beside the name ("Orders 2"); nil for nothing.
    let waiting: (BusinessSubTab) -> Int?
    let onSelect: (BusinessSubTab) -> Void

    /// Narrow enough that the narrowest window with a sidebar still holds two columns, or a list with what it opens,
    /// beside it.
    static let width: CGFloat = 240

    var body: some View {
        VStack(spacing: Spacing.s1) {
            ForEach(shown, id: \.self) { row($0) }
            Spacer(minLength: Spacing.s0)
        }
        .padding(.vertical, Spacing.s3)
        .padding(.horizontal, Spacing.s2)
        .frame(width: Self.width)
        .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("business.\(tab.id).subTabs")
    }

    private func row(_ sub: BusinessSubTab) -> some View {
        let isCurrent = sub == current
        let count = waiting(sub)
        return Button { onSelect(sub) } label: {
            HStack(spacing: Spacing.s3) {
                Icon(
                    sub.icon,
                    size: 20,
                    strokeWidth: 2,
                    color: isCurrent ? Theme.Color.business : Theme.Color.appTextSecondary
                )
                .accessibilityHidden(true)
                Text(sub.label)
                    .scaledFont(14.5, weight: isCurrent ? .bold : .medium)
                    .foregroundStyle(isCurrent ? Theme.Color.business : Theme.Color.appText)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s0)
                if let count { BusinessWaitingCount(count: count) }
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
            .frame(maxWidth: .infinity, minHeight: 46, alignment: .leading)
            .background(isCurrent ? Theme.Color.businessBg : Color.clear, in: RoundedRectangle(cornerRadius: Radii.md))
            .pointerRowHover(cornerRadius: Radii.md)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(count.map { "\(sub.label), \($0)" } ?? sub.label)
        .accessibilityIdentifier("tab.\(sub.rawValue)")
        .accessibilityAddTraits(isCurrent ? [.isButton, .isSelected] : .isButton)
    }
}

/// How many wait in a sub-tab, at the end of its row in a sidebar.
struct BusinessWaitingCount: View {
    let count: Int

    var body: some View {
        Text(count > 99 ? "99+" : "\(count)")
            .scaledFont(12, weight: .bold)
            .monospacedDigit()
            .foregroundStyle(Theme.Color.appTextInverse)
            .padding(.horizontal, 7)
            .frame(minWidth: 22, minHeight: 22)
            .background(Theme.Color.businessSolid, in: Capsule())
    }
}
