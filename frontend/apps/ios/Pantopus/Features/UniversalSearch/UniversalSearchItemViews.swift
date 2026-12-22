//
//  UniversalSearchItemViews.swift
//  Pantopus
//
//  "Items nearby" in the main search (Phase C1): a row of cards that scrolls sideways over the other results, and the
//  whole list under the "Items" tab (on an iPad and the open iPhone Duo, the same cards three or four across). Each
//  opens its business's page at that item.
//

import SwiftUI

/// The strip over the results of "All"; drawn only when something was found.
@MainActor
struct UniversalSearchItemStrip: View {
    let items: UniversalSearchItems
    let onOpen: @MainActor (BusinessItemSearchResponse.Item) -> Void
    let onSeeAll: @MainActor () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(spacing: Spacing.s2) {
                Icon(.shoppingBag, size: 14, color: Theme.Color.business)
                Text("Items nearby", style: .overline)
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: Spacing.s0)
                if items.total > items.shown.count {
                    Button { onSeeAll() } label: {
                        Text("See all \(items.total)")
                            .scaledFont(12.5, weight: .semibold)
                            .foregroundStyle(Theme.Color.business)
                            .hitArea(horizontal: 8, vertical: 14)
                            .pointerHighlight(cornerRadius: Radii.sm)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("universalSearchItems.seeAll")
                }
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: Spacing.s3) {
                    ForEach(items.shown) { item in
                        Button { onOpen(item) } label: { UniversalSearchItemCard(item: item) }
                            .buttonStyle(.plain)
                            .universalSearchKeyPlace(UniversalSearchKeyLines.id(item), cornerRadius: Radii.xl)
                            .accessibilityIdentifier("universalSearchItem_\(item.id)")
                    }
                }
            }
            .scrollClipDisabled()
        }
        .padding(.top, Spacing.s4)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("universalSearchItems")
    }
}

@MainActor
private struct UniversalSearchItemCard: View {
    let item: BusinessItemSearchResponse.Item
    /// In the "Items" tab's grid: as wide as its column, with every line's room kept so a row's cards end together.
    var fillsColumn = false
    @Environment(\.dynamicTypeSize) private var typeSize

    private var way: BusinessItemWay {
        BusinessItemWay(item.match, canAskQuote: item.canAskQuote)
    }

    /// In the strip its width; in the grid the widest its picture is drawn.
    private var width: CGFloat {
        if fillsColumn { return 260 }
        return typeSize.isAccessibilitySize ? 240 : 156
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            picture
            Text(item.match.name)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(2, reservesSpace: true)
            HStack(spacing: Spacing.s1) {
                Text(item.business.name)
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(1)
                if item.business.verified {
                    Icon(.badgeCheck, size: 12, color: Theme.Color.business)
                }
            }
            if distance != nil || fillsColumn {
                Text(distance ?? " ")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            foot
                .frame(minHeight: fillsColumn ? 22 : nil, alignment: .leading)
        }
        .multilineTextAlignment(.leading)
        .padding(Spacing.s2)
        .frame(width: fillsColumn ? nil : width, alignment: .leading)
        .frame(maxWidth: fillsColumn ? .infinity : nil, alignment: .leading)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .pointerCardHover(cornerRadius: Radii.xl)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
    }

    private var distance: String? {
        item.business.distanceMiles.map { String(format: "%.1f mi", max($0, 0.1)) }
    }

    private var spoken: String {
        [item.match.name, item.business.name, item.business.verified ? "Verified" : nil, distance, item.match.priceText, way.words]
            .compactMap { $0 }
            .joined(separator: ", ")
    }

    private var picture: some View {
        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
            .fill(Theme.Color.businessBg)
            .frame(height: fillsColumn ? 128 : 92)
            .overlay {
                if let url = item.imageURL.flatMap(URL.init(string:)) {
                    CachedAsyncImage(url: url, maxPixelSize: Int(width * 3)) { phase in
                        if let image = phase.image { image.resizable().scaledToFill() } else { Color.clear }
                    }
                } else {
                    Icon(.shoppingBag, size: 30, color: Theme.Color.business)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .opacity(way == .soldOut ? 0.5 : 1)
            .accessibilityHidden(true)
    }

    /// The price, then how to get it; one under the other when they don't fit side by side.
    private var foot: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: Spacing.s2) {
                price
                Spacer(minLength: Spacing.s1)
                pill
            }
            VStack(alignment: .leading, spacing: Spacing.s1) {
                price
                pill
            }
        }
        .padding(.top, 2)
    }

    @ViewBuilder private var price: some View {
        if let text = item.match.priceText {
            Text(text)
                .scaledFont(14, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(1)
                .fixedSize()
        }
    }

    @ViewBuilder private var pill: some View {
        if let words = way.words {
            Text(words)
                .scaledFont(12, weight: .semibold)
                .foregroundStyle(way == .soldOut ? Theme.Color.appTextSecondary : Theme.Color.business)
                .padding(.horizontal, Spacing.s2)
                .padding(.vertical, 3)
                .background(Capsule().fill(way == .soldOut ? Theme.Color.appSurfaceSunken : Theme.Color.businessBg))
                .fixedSize()
        }
    }
}

/// Every item found, under the "Items" tab.
@MainActor
struct UniversalSearchItemList: View {
    let items: UniversalSearchItems
    let hasMore: Bool
    let onOpen: @MainActor (BusinessItemSearchResponse.Item) -> Void
    let onMore: @MainActor () async -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // At the largest text sizes the rows, whose words have the whole width.
        if WideLayout.isBigScreen, !typeSize.isAccessibilitySize {
            cards
        } else {
            rows
        }
    }

    private static let cardMinimum: CGFloat = 190

    /// How many items stand in a line of a list this wide, for the arrow keys: cards, or a row each.
    static func columns(in width: CGFloat, at typeSize: DynamicTypeSize) -> Int {
        guard WideLayout.isBigScreen, !typeSize.isAccessibilitySize else { return 1 }
        return WideLayout.gridColumnCount(width: width, phone: 2, minimum: cardMinimum, spacing: Spacing.s3)
    }

    private var cards: some View {
        LazyVStack(spacing: Spacing.s3) {
            LazyVGrid(
                columns: WideLayout.gridColumns(phone: 2, minimum: Self.cardMinimum, spacing: Spacing.s3, alignment: .top),
                spacing: Spacing.s3
            ) {
                ForEach(items.shown) { item in
                    Button { onOpen(item) } label: { UniversalSearchItemCard(item: item, fillsColumn: true) }
                        .buttonStyle(.plain)
                        .universalSearchKeyPlace(UniversalSearchKeyLines.id(item), cornerRadius: Radii.xl)
                        .accessibilityIdentifier("universalSearchItem_\(item.id)")
                }
            }
            if hasMore { loadingMore }
        }
        .padding(.top, Spacing.s3)
        .accessibilityIdentifier("universalSearchItemList")
    }

    private var loadingMore: some View {
        Shimmer(height: 52, cornerRadius: Radii.lg)
            .id("more-\(items.shown.count)")
            .onAppear { Task { await onMore() } }
    }

    private var rows: some View {
        LazyVStack(spacing: Spacing.s0) {
            ForEach(Array(items.shown.enumerated()), id: \.element.id) { index, item in
                BusinessItemRow(item: item) { onOpen(item) }
                    .universalSearchKeyPlace(UniversalSearchKeyLines.id(item))
                if index < items.shown.count - 1 {
                    Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.leading, Spacing.s4)
                }
            }
            if hasMore { loadingMore.padding(Spacing.s4) }
        }
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .padding(.top, Spacing.s3)
        .accessibilityIdentifier("universalSearchItemList")
    }
}
