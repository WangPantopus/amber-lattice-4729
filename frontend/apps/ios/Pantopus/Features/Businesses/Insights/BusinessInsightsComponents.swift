//
//  BusinessInsightsComponents.swift
//  Pantopus
//
//  The pieces Business Insights is built from (Wave F): the card, the trend pill, a labelled line, the quiet line a
//  section shows when the server couldn't build it in time, and the KPI tiles. Business violet throughout.
//

import SwiftUI

/// One Insights card: an overline title, an optional caption and its content.
@MainActor
struct BizInsightsCard<Content: View>: View {
    let title: String
    var caption: String?
    let identifier: String
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title.uppercased())
                    .scaledFont(11, weight: .bold)
                    .tracking(0.6)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityAddTraits(.isHeader)
                if let caption {
                    Text(caption)
                        .scaledFont(12.5)
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            content()
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(identifier)
    }
}

/// A trend against the previous window, as the server gave it: up in green, down and flat in grey.
@MainActor
struct BizInsightsTrendPill: View {
    let pill: BusinessTrendPill
    let period: BusinessInsightsPeriod

    var body: some View {
        HStack(spacing: 2) {
            switch pill.direction {
            case .up: Icon(.arrowUp, size: 10, strokeWidth: 3, color: Theme.Color.success)
            case .down: Icon(.arrowDown, size: 10, strokeWidth: 3, color: Theme.Color.appTextSecondary)
            case .flat: EmptyView()
            }
            Text(pill.text)
                .scaledFont(11.5, weight: .bold)
                .monospacedDigit()
                .foregroundStyle(pill.direction == .up ? Theme.Color.success : Theme.Color.appTextSecondary)
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 2)
        .background(pill.direction == .up ? Theme.Color.successBg : Theme.Color.appSurfaceSunken)
        .clipShape(Capsule())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(pill.spoken(comparedWith: period))
    }
}

/// A section the server couldn't build in time (it came back `null`): a quiet line, never a broken card.
@MainActor
struct BizInsightsUnavailableLine: View {
    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.clock, size: 14, color: Theme.Color.appTextMuted)
                .padding(.top, 2)
            Text("This part didn\u{2019}t load in time. Pull down to refresh.")
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("insights.unavailable")
    }
}

/// A business-violet button inside a card ("Share a Moment", "Open Customers").
@MainActor
struct BizInsightsCardButton: View {
    let title: String
    let icon: PantopusIcon
    let identifier: String
    let action: @MainActor () -> Void

    var body: some View {
        Button { action() } label: {
            HStack(spacing: Spacing.s2) {
                Icon(icon, size: 14, strokeWidth: 2.2, color: Theme.Color.business)
                Text(title)
                    .scaledFont(13.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.business)
                    .multilineTextAlignment(.leading)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 44)
            .background(Theme.Color.businessBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .pointerLift(cornerRadius: Radii.md)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}

// MARK: - Tiles

/// The page's headline numbers, as the server wrote them. One that opens something is a button.
@MainActor
struct BizInsightsTiles: View {
    let tiles: [BusinessInsightsPageDTO.Tile]
    let run: @MainActor (BusinessInsightsPageDTO.Action) -> (@MainActor () -> Void)?
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var width: CGFloat = 0
    /// The open Duo's fold where it runs down the tiles.
    @State private var hinge: PlaceHinge?

    /// `count` tiles in a row; beside the open Duo's fold as many on one side of it as on the other (two and one of three).
    static func columns(_ count: Int, width: CGFloat, hinge: PlaceHinge?) -> [GridItem] {
        guard let hinge, count > 1, let sides = WideLayout.columns(width: width, hinge: hinge) else {
            // In one row (a big screen) the tiles stand level at their tops: one can say more than the others.
            return Array(repeating: GridItem(.flexible(), spacing: Spacing.s3, alignment: count > 2 ? .top : nil), count: count)
        }
        let leading = (count + 1) / 2
        return side(leading, in: sides.leadingWidth, then: sides.trailingX - sides.leadingWidth)
            + side(count - leading, in: sides.trailingWidth, then: nil)
    }

    /// `count` columns filling one side, with `gap` after the last of them.
    private static func side(_ count: Int, in width: CGFloat, then gap: CGFloat?) -> [GridItem] {
        let tile = (width - CGFloat(count - 1) * Spacing.s3) / CGFloat(count)
        return (1...count).map { GridItem(.fixed(tile), spacing: $0 == count ? gap : Spacing.s3, alignment: .top) }
    }

    var body: some View {
        // Where the cards below are in two columns, the tiles are one row (up to four across); else two by two.
        // The shared two-column rule, for the screen around the tiles (they sit inside its margins).
        let wide = WideLayout.splits(width: width + 2 * Spacing.s4, dynamicTypeSize: typeSize)
        let count = typeSize.isAccessibilitySize ? 1 : wide ? max(2, min(tiles.count, 4)) : 2
        LazyVGrid(columns: Self.columns(count, width: width, hinge: wide ? hinge : nil), alignment: .leading, spacing: Spacing.s3) {
            ForEach(tiles) { tile in
                if let open = tile.opens.flatMap(run) {
                    Button { open() } label: { face(tile, opens: true).pointerCardHover() }
                        .buttonStyle(.plain)
                        .accessibilityLabel(spoken(tile))
                        .accessibilityIdentifier("insights.tile.\(tile.key)")
                } else {
                    face(tile)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(spoken(tile))
                        .accessibilityIdentifier("insights.tile.\(tile.key)")
                }
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("insights.tiles")
    }

    private func spoken(_ tile: BusinessInsightsPageDTO.Tile) -> String {
        [tile.label, tile.value, tile.trend?.text, tile.sub].compactMap { $0 }.joined(separator: ", ")
    }

    private func face(_ tile: BusinessInsightsPageDTO.Tile, opens: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            HStack(spacing: Spacing.s1) {
                Text(tile.label)
                    .scaledFont(13, weight: .medium)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if opens {
                    Spacer(minLength: 0)
                    Icon(.chevronRight, size: 14, color: Theme.Color.appTextMuted)
                }
            }
            Text(tile.value)
                .scaledFont(22, weight: .bold)
                .tracking(-0.4)
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
            HStack(spacing: Spacing.s1) {
                if let trend = tile.trend { BizInsightsWords.trend(trend) }
                if let sub = tile.sub { BizInsightsWords.quiet(sub) }
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .frame(maxWidth: .infinity, minHeight: 92, alignment: .topLeading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .contentShape(Rectangle())
    }
}
