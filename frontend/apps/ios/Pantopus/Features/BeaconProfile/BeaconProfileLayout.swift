//
//  BeaconProfileLayout.swift
//  Pantopus
//
//  The Beacon page's two parts. On a phone they are one page: the banner and
//  identity card over the tabs (Broadcasts · About · Tiers). On a wide screen
//  the first is a panel beside the second (`ContentDetailShell.headerBeside()`),
//  and what the About tab says sits in it, under the card, so it stays in view
//  beside the broadcasts.
//

import SwiftUI

/// Who this is: the banner and the identity card. In the panel also what the About tab says, with the whole bio there
/// in place of the card's first lines of it.
@MainActor
struct BeaconProfileHeader<Actions: View>: View {
    let payload: BeaconProfileContent
    let onOpenLink: @MainActor (URL) -> Void
    @ViewBuilder let actions: () -> Actions
    @Environment(\.contentDetailIsBeside) private var isBeside

    var body: some View {
        VStack(spacing: Spacing.s0) {
            VStack(spacing: Spacing.s0) {
                PublicProfileBanner(kind: .persona)
                BeaconIdentityBlock(
                    identity: .personal,
                    name: payload.displayName,
                    handle: payload.handle,
                    tierLabel: payload.header.tierLabel,
                    isVerifiedNeighbor: false,
                    locality: nil,
                    bio: isBeside ? nil : payload.bio,
                    isVerified: payload.header.isVerified,
                    avatarURL: payload.header.avatarURL,
                    stats: payload.stats
                ) {
                    actions()
                }
            }
            .accessibilityIdentifier("beaconProfilePersonaHeader")
            if isBeside {
                BeaconAboutSection(payload: payload, onOpenLink: onOpenLink)
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, Spacing.s4)
            }
        }
    }
}

/// The owner's audience and composer, and the tabs with what the chosen one holds.
@MainActor
struct BeaconProfileBody: View {
    let payload: BeaconProfileContent
    var followsAlready = false
    @Binding var selectedTab: BeaconProfileTab
    let onOpenInsights: @MainActor () -> Void
    let onCompose: @MainActor () -> Void
    let onUnlock: @MainActor (PublicProfilePost) -> Void
    let onFollow: @MainActor () -> Void
    let onOpenLink: @MainActor (URL) -> Void
    @Environment(\.contentDetailIsBeside) private var isBeside

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            if payload.isOwner {
                BeaconOwnerAnalyticsStrip(followerStat: payload.stats.first?.value ?? "—", onTap: onOpenInsights)
                    .padding(.horizontal, Spacing.s4)

                if payload.broadcastEnabled {
                    BeaconComposeCTA(audienceLabel: payload.audienceLabel, onTap: onCompose)
                        .padding(.horizontal, Spacing.s4)
                }
            }

            // Beside the panel only the broadcasts may be left, and they say what they are themselves.
            if tabs.count > 1 {
                BeaconProfileTabStrip(tabs: tabs, selected: shownTab) { selectedTab = $0 }
                    .padding(.horizontal, Spacing.s4)
            }

            tabContent
        }
        // Level with the panel's banner beside it; under the identity card on one page.
        .padding(.top, isBeside ? Spacing.s0 : Spacing.s4)
    }

    /// The tab drawn. Beside the panel, one the strip hasn't got shows the broadcasts: About, which is in the panel (and
    /// is open again when the page is one column), and Tiers once a refresh finds none.
    private var shownTab: BeaconProfileTab {
        isBeside && !tabs.contains { $0.tab == selectedTab } ? .broadcasts : selectedTab
    }

    private var tabs: [BeaconProfileTabStrip.Tab] {
        var tabs: [BeaconProfileTabStrip.Tab] = [
            .init(tab: .broadcasts, label: "Broadcasts", count: payload.posts.isEmpty ? nil : payload.posts.count)
        ]
        if !isBeside {
            tabs.append(.init(tab: .about, label: "About", count: nil))
        }
        if !payload.tiers.isEmpty {
            tabs.append(.init(tab: .tiers, label: "Tiers", count: payload.tiers.count))
        }
        return tabs
    }

    @ViewBuilder private var tabContent: some View {
        switch shownTab {
        case .broadcasts:
            if payload.posts.isEmpty && payload.isOwner {
                BeaconOwnerEmptyBroadcasts(broadcastEnabled: payload.broadcastEnabled, onCompose: onCompose)
                    .padding(.horizontal, Spacing.s4)
            } else {
                PublicProfilePostsFeed(
                    kind: .persona,
                    posts: payload.posts,
                    onUnlock: onUnlock,
                    onEmptyCTA: followFromEmpty,
                    followsAlready: followsAlready
                )
            }
        case .about:
            BeaconAboutSection(payload: payload, onOpenLink: onOpenLink)
                .padding(.horizontal, Spacing.s4)
        case .tiers:
            BeaconTiersSection(tiers: payload.tiers, isOwner: payload.isOwner)
                .padding(.horizontal, Spacing.s4)
        }
    }

    /// "Follow" on a page with nothing on it yet.
    private func followFromEmpty() {
        if !payload.isOwner { onFollow() }
    }
}
