//
//  MomentsLibraryPicked.swift
//  Pantopus
//
//  "Select" in the library on a big screen held sideways: the picked photos and videos in a column beside the grid, the
//  last one large in its own shape, all of them in the order they post, and what to do with them under them. On phones the
//  grid keeps its numbers and the actions stay across the bottom.
//

import Photos
import SwiftUI

struct MomentsLibraryPicked<Actions: View>: View {
    @Binding var picked: [PHAsset]
    /// The picked ones are being read: they stay as they are until then.
    let busy: Bool
    @ViewBuilder let actions: () -> Actions
    /// The one tapped to look at; the last picked until then.
    @State private var looked: String?

    private var large: PHAsset? {
        picked.first { $0.localIdentifier == looked } ?? picked.last
    }

    var body: some View {
        VStack(spacing: Spacing.s3) {
            if let large {
                preview(large)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                all(large)
                actions()
                    // The actions bring their own margins, for the bottom of a phone.
                    .padding(.horizontal, -Spacing.s4)
            } else {
                Text("Tap photos and videos in the order they'll post, up to \(MomentsComposerModel.pickLimit).")
                    .font(.system(size: 15))
                    .foregroundStyle(Color.white.opacity(0.75))
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .accessibilityIdentifier("moments.library.picked.hint")
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s2)
        // A new one picked is the one to look at.
        .onChange(of: picked.count) { before, now in if now > before { looked = nil } }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("moments.library.picked")
    }

    private func preview(_ asset: PHAsset) -> some View {
        let shape = CGSize(width: max(asset.pixelWidth, 1), height: max(asset.pixelHeight, 1))
        return MomentsLibraryThumbnail(asset: asset, side: 1000)
            .aspectRatio(shape, contentMode: .fit)
            .overlay(alignment: .bottomTrailing) { MomentsLibraryLength(asset: asset).padding(Spacing.s1) }
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(alignment: .topTrailing) {
                Button { picked.removeAll { $0.localIdentifier == asset.localIdentifier } } label: {
                    Icon(.x, size: 18, strokeWidth: 2.2, color: .white)
                        .frame(width: 32, height: 32)
                        .background(Circle().fill(Color.black.opacity(0.5)))
                        .pointerHighlight(cornerRadius: Radii.pill)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(busy)
                .accessibilityLabel("Take it out")
                .accessibilityIdentifier("moments.library.picked.remove")
            }
    }

    /// All of them in order, five to a row; a tap shows one large.
    private func all(_ large: PHAsset) -> some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: Spacing.s2), count: 5), spacing: Spacing.s2) {
            ForEach(Array(picked.enumerated()), id: \.element.localIdentifier) { index, asset in
                let isLarge = asset.localIdentifier == large.localIdentifier
                Button { looked = asset.localIdentifier } label: {
                    MomentsLibraryThumbnail(asset: asset, side: 200)
                        .aspectRatio(1, contentMode: .fit)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
                        .overlay {
                            RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
                                .strokeBorder(Color.white, lineWidth: isLarge ? 2 : 0)
                        }
                        .overlay(alignment: .topTrailing) { MomentsLibraryBadge(order: index + 1).padding(3) }
                        .contentShape(Rectangle())
                        .pointerLift(cornerRadius: Radii.sm)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(asset.mediaType == .video ? "Video" : "Photo"), number \(index + 1)")
                .accessibilityAddTraits(isLarge ? .isSelected : [])
                .accessibilityIdentifier("moments.library.picked.item.\(index)")
            }
        }
    }
}

extension MomentsDuoScreen {
    /// The picked ones' column: the open Duo's half past the fold; on an iPad a phone's width, the rest is the grid's.
    @MainActor var libraryPicksWidth: CGFloat {
        guard let fold else { return WideLayout.minimumColumn }
        return max(size.width - insets.trailing - fold.maxX, 0)
    }

    /// The library's photos on the open Duo held sideways: as many as fit up to its fold (four), and as many of that size
    /// past it (three), so that none lies on the fold and all keep their size when the picked ones take the half past it.
    /// Lying flat too, so nothing moves as it is half folded. Nil on any other screen.
    @MainActor var libraryColumns: [GridItem]? {
        guard let tiles = libraryTiles, let fold else { return nil }
        let gap = MomentsLibraryPlace.spacing
        let overFold = fold.maxX - insets.leading - CGFloat(tiles.before) * (tiles.side + gap) + gap
        return (0..<(tiles.before + tiles.after)).map { index in
            GridItem(.fixed(tiles.side), spacing: index == tiles.before - 1 ? max(overFold, gap) : gap)
        }
    }

    /// How many photos of `libraryColumns` stand before the fold and past it, and their size.
    @MainActor var libraryTiles: MomentsLibraryPlace.Tiles? {
        guard pose.isWide, let fold else { return nil }
        let gap = MomentsLibraryPlace.spacing
        let half = fold.minX - insets.leading
        let before = max(Int((half + gap) / (MomentsLibraryPlace.smallest + gap)), 1)
        let side = ((half - gap * CGFloat(before - 1)) / CGFloat(before)).rounded(.down)
        return .init(before: before, after: max(Int((libraryPicksWidth + gap) / (side + gap)), 0), side: side)
    }
}

/// "Next · 3": on to the first one's Post sheet.
struct MomentsLibraryNext: View {
    let count: Int
    let busy: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            ZStack {
                Text("Next · \(count)")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(.white)
                    .opacity(busy ? 0 : 1)
                if busy { ProgressView().tint(.white) }
            }
            .frame(maxWidth: .infinity, minHeight: 50)
            .background(Capsule().fill(Theme.Color.primarySolid))
            .contentShape(Capsule())
            .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s2)
        .accessibilityLabel("Next, \(count) picked")
        .accessibilityIdentifier("moments.library.next")
    }
}

/// Where the grid is scrolled to. The picked ones' column takes some of its width, so its photos move to other rows:
/// the first one in view is put back at the top. Kept outside the view's state, so scrolling draws nothing again.
@MainActor
final class MomentsLibraryPlace {
    /// The photos in a row each side of the Duo's fold, and their size.
    struct Tiles {
        let before: Int
        let after: Int
        let side: CGFloat
    }

    /// The library grid's own spacing and narrowest photo on a big screen (`MomentsLibraryScreen.columns`).
    static let spacing: CGFloat = 2
    static let smallest: CGFloat = 104
    fileprivate var frame: CGRect = .zero
    private var kept = 0

    /// Remembers the first photo in view, just before the grid's width changes. `tiles`: the grid's photos where they lie
    /// each side of the Duo's fold (`libraryTiles`); nil where they fill its width.
    func keep(tiles: Tiles?) {
        kept = if let tiles, frame.minY < 0 {
            Int(-frame.minY / (tiles.side + Self.spacing)) * (tiles.before + tiles.after)
        } else {
            first
        }
    }

    func restore(in reader: ScrollViewProxy) {
        guard kept > 0 else { return }
        let index = kept
        kept = 0
        // Once the narrower grid is laid out.
        Task { reader.scrollTo(index, anchor: .top) }
    }

    /// From how far the grid is scrolled and how its photos fill its width.
    private var first: Int {
        guard frame.width > 0, frame.minY < 0 else { return 0 }
        let across = max(Int((frame.width + Self.spacing) / (Self.smallest + Self.spacing)), 1)
        let side = (frame.width - CGFloat(across - 1) * Self.spacing) / CGFloat(across)
        return Int(-frame.minY / (side + Self.spacing)) * across
    }
}

/// Keeps `place` up to date on an iPad and a Duo; phones never have the column.
struct MomentsLibraryPlaceReader: ViewModifier {
    let place: MomentsLibraryPlace

    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen {
            content.onGeometryChange(for: CGRect.self) { $0.frame(in: .scrollView) } action: { place.frame = $0 }
        } else {
            content
        }
    }
}
