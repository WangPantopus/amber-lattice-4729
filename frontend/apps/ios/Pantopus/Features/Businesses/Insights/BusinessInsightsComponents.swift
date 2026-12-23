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

/// "Label ....... value" with an optional detail under the label.
@MainActor
struct BizInsightsLine: View {
    let label: String
    let value: String
    var detail: String?
    var spoken: String?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text(label)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appText)
                if let detail {
                    Text(detail)
                        .scaledFont(12.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: Spacing.s2)
            Text(value)
                .scaledFont(15, weight: .semibold)
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.trailing)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken ?? [label, value, detail].compactMap { $0 }.joined(separator: ", "))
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

// MARK: - KPI tiles

/// One headline number: what it counts, over which window, and its trend or a note.
struct BizInsightsKPI: Identifiable, Hashable {
    let id: String
    let icon: PantopusIcon
    let label: String
    let value: String
    /// "7d", "all-time", "gross · 7d".
    let window: String
    var trend: BusinessTrendPill?
    var note: String?
    /// The whole tile for VoiceOver.
    let spoken: String
}

@MainActor
struct BizInsightsKPIGrid: View {
    let tiles: [BizInsightsKPI]
    let period: BusinessInsightsPeriod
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
        let columns = Self.columns(count, width: width, hinge: wide ? hinge : nil)
        LazyVGrid(columns: columns, alignment: .leading, spacing: Spacing.s3) {
            ForEach(tiles) { tile in
                tileView(tile, oneRow: wide)
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("insights.kpis")
    }

    /// `oneRow`: up to four across, where a tile is narrower than a phone's: its words stay whole, a little smaller.
    private func tileView(_ tile: BizInsightsKPI, oneRow: Bool) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            HStack(spacing: Spacing.s2) {
                Icon(tile.icon, size: 13, strokeWidth: 2, color: Theme.Color.business)
                Text(tile.label)
                    .scaledFont(12.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(oneRow ? 1 : nil)
                    .minimumScaleFactor(oneRow ? 0.7 : 1)
                Spacer(minLength: Spacing.s1)
                Text(tile.window)
                    .scaledFont(11)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .lineLimit(oneRow ? 1 : nil)
                    .minimumScaleFactor(oneRow ? 0.7 : 1)
            }
            Text(tile.value)
                .scaledFont(22, weight: .bold)
                .tracking(-0.4)
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            HStack(spacing: Spacing.s1) {
                if let trend = tile.trend {
                    BizInsightsTrendPill(pill: trend, period: period)
                }
                if let note = tile.note {
                    Text(note)
                        .scaledFont(12)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, minHeight: 92, alignment: .topLeading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(tile.spoken)
        .accessibilityIdentifier("insights.kpi.\(tile.id)")
    }
}

extension BusinessInsightsResponse {
    /// The headline tiles: Views, Actions, Customers and (with `finance.view`) Revenue; on an older server, Views,
    /// Followers and Reviews.
    func kpis(for period: BusinessInsightsPeriod) -> [BizInsightsKPI] {
        let window = period.label
        var tiles: [BizInsightsKPI] = []
        if let views {
            let trend = BusinessTrendPill(views.trendPct)
            let words = "\(BusinessInsightsFormat.count(views.total, "page view")) in \(period.phrase)"
            tiles.append(BizInsightsKPI(
                id: "views",
                icon: .eye,
                label: "Page views",
                value: BusinessInsightsFormat.count(views.total),
                window: window,
                trend: trend,
                spoken: Self.spoken(words, trend, period)
            ))
        }
        if let taps = funnel?.actionTaps {
            let trend = BusinessTrendPill(taps.trend)
            let words = "\(BusinessInsightsFormat.count(taps.total, "action tap")) in \(period.phrase)"
            tiles.append(BizInsightsKPI(
                id: "actions",
                icon: .handPointer,
                label: "Action taps",
                value: BusinessInsightsFormat.count(taps.total),
                window: window,
                trend: trend,
                spoken: Self.spoken(words, trend, period)
            ))
        }
        if let customers {
            let newNote = "+\(BusinessInsightsFormat.count(customers.newInPeriod)) new \u{00B7} \(period.heading.lowercased())"
            let cameBack = customers.repeatRate.map { "\($0)% of paying customers came back" }
            let words = [
                "\(BusinessInsightsFormat.count(customers.total, "customer")) all-time",
                "\(customers.newInPeriod) new in \(period.phrase)",
                cameBack
            ]
            tiles.append(BizInsightsKPI(
                id: "customers",
                icon: .users,
                label: "Customers",
                value: BusinessInsightsFormat.count(customers.total),
                window: "all-time",
                note: [newNote, cameBack].compactMap { $0 }.joined(separator: "\n"),
                spoken: words.compactMap { $0 }.joined(separator: ", ")
            ))
        }
        if let revenue = visibleRevenue {
            let trend = BusinessTrendPill(revenue.trend)
            let money = BusinessInsightsFormat.money(revenue.grossCents)
            tiles.append(BizInsightsKPI(
                id: "revenue",
                icon: .dollarSign,
                label: "Revenue",
                value: money,
                window: "gross \u{00B7} \(window)",
                trend: trend,
                spoken: Self.spoken("\(money) gross revenue in \(period.phrase)", trend, period)
            ))
        }
        if funnel == nil, customers == nil, !isWaveF {
            tiles += legacyKPIs(for: period)
        }
        return tiles
    }

    private func legacyKPIs(for period: BusinessInsightsPeriod) -> [BizInsightsKPI] {
        var tiles: [BizInsightsKPI] = []
        if let followers {
            tiles.append(BizInsightsKPI(
                id: "followers",
                icon: .users,
                label: "Followers",
                value: BusinessInsightsFormat.count(followers.total),
                window: "all-time",
                note: "+\(BusinessInsightsFormat.count(followers.new)) new",
                spoken: "\(BusinessInsightsFormat.count(followers.total, "follower")) all-time, \(followers.new) new in \(period.phrase)"
            ))
        }
        if let reviews {
            tiles.append(BizInsightsKPI(
                id: "reviews",
                icon: .star,
                label: "Reviews",
                value: BusinessInsightsFormat.count(reviews.count),
                window: period.label,
                spoken: "\(BusinessInsightsFormat.count(reviews.count, "review")) in \(period.phrase)"
            ))
        }
        return tiles
    }

    private static func spoken(_ base: String, _ trend: BusinessTrendPill?, _ period: BusinessInsightsPeriod) -> String {
        guard let trend else { return base }
        return "\(base), \(trend.spoken(comparedWith: period))"
    }
}
