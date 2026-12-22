//
//  GuidanceTipsView.swift
//  Pantopus
//
//  "Tips for each screen" (GUIDE spec §4; founder decision 2 on the
//  drawings: inside Help & Support, so the side menu stays as it is). A plain
//  list of the tab cards that are on for this account, each by its title; a
//  tap shows that centre card again, which doesn't count as seen.
//

import SwiftUI

struct GuidanceTipsView: View {
    let onBack: () -> Void

    var body: some View {
        ContentDetailShell(
            title: "Tips for each screen",
            onBack: onBack,
            header: { EmptyView() },
            body: { list }
        )
        // On an iPad window that holds two columns the tips take the window's whole width.
        .wideColumnsScreen()
        .background(Theme.Color.appBg)
        .guidanceCardKeys()
    }

    /// The tips this build has a card for, in their order.
    private var tips: [GuidanceCardID] {
        GuidanceCenter.shared.tipCards.filter { GuidanceCatalog.centre($0) != nil }
    }

    private var list: some View {
        // Where the page holds two columns, the tips run down both, each in turn; one column (phones, narrow
        // windows) is the list as before.
        WideColumns {
            ForEach(Array(tips.enumerated()), id: \.element) { index, id in
                if let card = GuidanceCatalog.centre(id) {
                    GuidanceTipRow(title: card.title) { GuidanceCenter.shared.replay(id) }
                        .accessibilityIdentifier("guidance.tips.\(id.rawValue)")
                        .padding(.top, index == 0 ? 0 : Spacing.s2)
                        .placeColumn(index.isMultiple(of: 2) ? .leading : .trailing, order: index, trimsTop: Spacing.s2)
                }
            }
        }
        .wideColumnsMargins()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("guidance.tips")
    }
}

/// One row of Help: a title and a chevron on the FAQ's card.
struct GuidanceTipRow: View {
    let title: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                Text(title)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
            }
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
    }
}

extension GuidanceCenter {
    /// The tab cards that are on for this account (1, 3, 4, 5, 6, 7; 2 once Place has shown an address; not 3
    /// while the house is on Today).
    var tipCards: [GuidanceCardID] {
        var ids: [GuidanceCardID] = [.welcome]
        if record.has(.placeHasAddress) || record.hasSeen(.placeSaved) { ids.append(.placeSaved) }
        // Not while the house is on Today: its picture says what the card said.
        if !TodayHouseSwitch.shared.isOn { ids.append(.tabToday) }
        if LaunchFeatures.mailbox { ids.append(.tabMail) }
        ids.append(.tabPulse)
        if MomentsFlags.shared.moments { ids.append(.tabMoments) }
        if PlansFlags.shared.plans { ids.append(.tabPlans) }
        return ids
    }
}
