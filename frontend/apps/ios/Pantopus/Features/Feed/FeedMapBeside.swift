//
//  FeedMapBeside.swift
//  Pantopus
//
//  The October 13 Pulse side by side on a big screen (`PulseSplitView`): with Map picked, the map goes in the
//  column beside the feed, where the open post goes, and the feed's own column keeps the list. Before, the map was
//  squeezed into the 382 pt feed column while the wide column beside it waited with "Pick a post". A pin's post
//  opens in that column as a card's post does. Phones and the one-column layouts keep the map in the feed's place.
//

import SwiftUI

extension EnvironmentValues {
    /// The feed sits in the Pulse split, which shows its Map in the column beside it (`FeedMapBeside`): with Map
    /// picked, the feed keeps the list. Set by the split on its feed, always; false everywhere else.
    @Entry var pulseMapBeside = false
}

extension PulseFeedViewModel {
    /// What the feed's map shows: the feed's surface and chip (its search goes alongside).
    var mapQuery: FeedMapQuery {
        FeedMapQuery(surface: surface, postType: activeIntent.postType)
    }
}

/// The October 13 feed's map for the column beside the feed: the same map, pins and cards as the feed's Map, for the
/// feed's surface, chip and search. No header floats over it and the compose button stays on the feed's side, so the
/// map's buttons keep only a margin from the bottom; frosted glass keeps the clock readable over it.
struct FeedMapBeside: View {
    let feed: PulseFeedViewModel
    let map: FeedMapViewModel
    let onOpenPost: @MainActor (String) -> Void
    @State private var topSafeInset: CGFloat = 0

    var body: some View {
        ZStack(alignment: .top) {
            FeedMapView(
                viewModel: map,
                query: feed.mapQuery,
                searchText: feed.searchText,
                bottomClearance: Spacing.s4,
                onOpenPost: onOpenPost
            )
            Rectangle()
                .fill(.ultraThinMaterial)
                .frame(height: topSafeInset)
                .frame(maxHeight: .infinity, alignment: .top)
                .ignoresSafeArea(edges: .top)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
        .onGeometryChange(for: CGFloat.self) { $0.safeAreaInsets.top } action: { topSafeInset = $0 }
    }
}
