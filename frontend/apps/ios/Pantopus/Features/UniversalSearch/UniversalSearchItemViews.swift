//
//  UniversalSearchItemViews.swift
//  Pantopus
//
//  "Items nearby" in the main search (Phase C1): a row of cards that scrolls sideways over the other results, and the
//  whole list under the "Items" tab (on an iPad and the open iPhone Duo, the same cards as many across as the window
//  holds). Each opens its business's page at that item.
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
    /// In the "Items" tab's grid: as wide as its column and as tall as its row, with every line's room kept so the
    /// prices of a row stand side by side.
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
        .frame(maxWidth: fillsColumn ? .infinity : nil, maxHeight: fillsColumn ? .infinity : nil, alignment: .topLeading)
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
    /// How many cards stand in a line, for the arrow keys. The cards say it: they aren't always as wide as the page.
    @Binding var across: Int
    let onOpen: @MainActor (BusinessItemSearchResponse.Item) -> Void
    let onMore: @MainActor () async -> Void
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.readableColumnWidth) private var columnWidth

    /// Wide enough for a picture, a name and a price; four fit across an 11" iPad held upright, five a 13" one.
    private static let cardWidth: CGFloat = 184

    /// Cards on a big screen; at the largest text sizes, and on phones, the rows, whose words have the whole width.
    static func showsCards(_ typeSize: DynamicTypeSize) -> Bool {
        WideLayout.isBigScreen && !typeSize.isAccessibilitySize
    }

    /// As many cards across as the window holds.
    static var columns: [GridItem] {
        WideLayout.gridColumns(phone: 2, minimum: cardWidth, spacing: Spacing.s3, alignment: .top)
    }

    /// The reading column's width in the page's margins.
    private var underField: CGFloat {
        columnWidth - 2 * Spacing.s4
    }

    /// One line of cards at most, which stays under the search field instead of in the window's corner.
    private var isShort: Bool {
        !hasMore && CGFloat(items.shown.count) * (Self.cardWidth + Spacing.s3) <= underField + Spacing.s3
    }

    var body: some View {
        if Self.showsCards(typeSize) {
            cards
        } else {
            rows
        }
    }

    private var cards: some View {
        LazyVStack(spacing: Spacing.s3) {
            LazyVGrid(columns: Self.columns, spacing: Spacing.s3) {
                ForEach(items.shown) { item in
                    Button { onOpen(item) } label: { UniversalSearchItemCard(item: item, fillsColumn: true) }
                        .buttonStyle(.plain)
                        .universalSearchKeyPlace(UniversalSearchKeyLines.id(item), cornerRadius: Radii.xl)
                        .accessibilityIdentifier("universalSearchItem_\(item.id)")
                        .onAppear { asksForMore(after: item) }
                }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: {
                across = WideLayout.gridColumnCount(width: $0, phone: 2, minimum: Self.cardWidth, spacing: Spacing.s3)
            }
            if hasMore { loadingMore }
        }
        .padding(.top, Spacing.s3)
        .frame(maxWidth: isShort ? underField : .infinity)
        .frame(maxWidth: .infinity)
        // Half folded like a book, the cards keep to one side of the Duo's fold.
        .besideFold()
        .accessibilityIdentifier("universalSearchItemList")
    }

    private var loadingMore: some View {
        Shimmer(height: 52, cornerRadius: Radii.lg)
            .id("more-\(items.shown.count)")
            .onAppear { Task { await onMore() } }
    }

    /// The keys bring the last one into view, not the bar under it: the next page comes with it, and ↓ goes on. On a phone
    /// the bar asks, as before.
    private func asksForMore(after item: BusinessItemSearchResponse.Item) {
        guard hasMore, WideLayout.isBigScreen, item.id == items.shown.last?.id else { return }
        Task { await onMore() }
    }

    private var rows: some View {
        LazyVStack(spacing: Spacing.s0) {
            ForEach(Array(items.shown.enumerated()), id: \.element.id) { index, item in
                BusinessItemRow(item: item) { onOpen(item) }
                    .universalSearchKeyPlace(UniversalSearchKeyLines.id(item))
                    .onAppear { asksForMore(after: item) }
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
