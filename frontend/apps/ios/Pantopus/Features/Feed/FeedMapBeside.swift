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
    /// picked, the feed keeps the list. Set by the split; false everywhere else.
    @Entry var pulseMapBeside = false
}

/// The October 13 feed's map for the column beside the feed: the same map, pins and cards as the feed's Map, for the
/// feed's surface, chip and search. The column has no header floating over it and no compose button (that stays on
/// the feed's side).
struct FeedMapBeside: View {
    let feed: PulseFeedViewModel
    let map: FeedMapViewModel
    let onOpenPost: @MainActor (String) -> Void

    var body: some View {
        FeedMapView(
            viewModel: map,
            query: FeedMapQuery(surface: feed.surface, postType: feed.activeIntent.postType),
            searchText: feed.searchText,
            onOpenPost: onOpenPost
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("pulseMapBeside")
    }
}
