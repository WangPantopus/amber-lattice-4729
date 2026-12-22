//
//  NeighborMessageComposeSkeleton.swift
//  Pantopus
//
//  The loading page of a message to a verified home: who and the notes, and on a big screen the delivery preview's
//  place beside them, as the loaded page stands.
//

import SwiftUI

struct ComposeSkeleton: View {
    var body: some View {
        VStack(spacing: 0) {
            // In two columns where the page has two.
            PlaceColumns {
                VStack(alignment: .leading, spacing: 12) {
                    PlaceSkeleton(height: 64, radius: 16)
                    PlaceSkeleton(height: 48, radius: 12)
                    VStack(spacing: 10) {
                        ForEach(0..<4, id: \.self) { _ in
                            PlaceSkeleton(height: 64, radius: 16)
                        }
                    }
                    .padding(.top, 12)
                }
                .placeColumn(.leading, order: 0)
                ComposeSkeletonBeside()
                    .placeColumn(.trailing, order: 1)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16)
        .padding(.top, 12)
    }
}

/// The delivery preview's place, only where it has a column of its own.
private struct ComposeSkeletonBeside: View {
    @Environment(\.placeColumnsSplit) private var split

    var body: some View {
        if split {
            VStack(spacing: 12) {
                PlaceSkeleton(height: 180, radius: 16)
                PlaceSkeleton(height: 96, radius: 16)
            }
        }
    }
}
