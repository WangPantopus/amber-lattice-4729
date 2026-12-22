//
//  InsightTiles.swift
//  Pantopus
//
//  A10.7 — the owner's "This week" insight strip: a bordered card with a
//  header row ("This week" + an "Insights" link) over equal-width tiles,
//  each a value with an optional trend pill. Wave F fills them from the
//  7-day Insights read (Views · Actions · Customers, headed "Last 7 days",
//  with up, down or flat pills and a note such as "all-time"); an older
//  server's Views · Followers · Reviews keep the upward-only pills. The
//  "Insights" link shows only when the host has Business Insights to open.
//
//  Design reference: `docs/designs/A10/business-owner-frames.jsx`
//  (InsightsStrip). The design's sky `primary` accent renders as business
//  violet here, matching the A10.6 render (B3.1).
//

import SwiftUI

@MainActor
struct InsightTiles: View {
    let insights: [OwnerInsightTile]
    /// Nil hides the "Insights" link (no Business Insights for this business).
    var onOpenInsights: (@MainActor () -> Void)?
    /// The strip's heading: "Last 7 days" for the Wave F read.
    var title = "This week"
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(spacing: Spacing.s0) {
            header
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
            tiles
        }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessOwner.insights")
    }

    private var header: some View {
        HStack {
            Text(title)
                .scaledFont(11, weight: .bold)
                .tracking(0.3)
                .foregroundStyle(Theme.Color.appTextSecondary)
            Spacer()
            if let onOpenInsights {
                Button { onOpenInsights() } label: {
                    HStack(spacing: 3) {
                        Text("Insights")
                            .scaledFont(11.5, weight: .semibold)
                        Icon(.chevronRight, size: 12, color: Theme.Color.business)
                    }
                    .foregroundStyle(Theme.Color.business)
                    .frame(minHeight: 32)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Open Insights")
                .accessibilityIdentifier("businessOwner.openInsights")
            }
        }
        .padding(.horizontal, 14)
        .padding(.top, 9)
        .padding(.bottom, 7)
    }

    /// Side by side; one above the other at the accessibility text sizes.
    private var tiles: some View {
        let stacked = typeSize.isAccessibilitySize
        let layout = stacked ? AnyLayout(VStackLayout(spacing: Spacing.s0)) : AnyLayout(HStackLayout(spacing: Spacing.s0))
        return layout {
            ForEach(Array(insights.enumerated()), id: \.element.id) { index, tile in
                if index > 0 {
                    Rectangle()
                        .fill(Theme.Color.appBorderSubtle)
                        .frame(width: stacked ? nil : 1, height: stacked ? 1 : nil)
                        .frame(maxWidth: stacked ? .infinity : nil, maxHeight: stacked ? nil : .infinity)
                }
                metric(tile)
                    .frame(maxWidth: .infinity)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private func metric(_ tile: OwnerInsightTile) -> some View {
        VStack(spacing: 2) {
            HStack(spacing: Spacing.s1) {
                Icon(tile.icon, size: 13, strokeWidth: 2, color: Theme.Color.business)
                Text(tile.value)
                    .scaledFont(15, weight: .bold)
                    .tracking(-0.3)
                    .foregroundStyle(Theme.Color.appText)
                    .monospacedDigit()
            }
            HStack(spacing: Spacing.s1) {
                Text(tile.label.uppercased())
                    .scaledFont(10, weight: .semibold)
                    .tracking(0.3)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if let trend = tile.trend {
                    trendPill(trend)
                }
            }
            if let note = tile.note {
                Text(note)
                    .scaledFont(9.5)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, 11)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(metricLabel(tile))
    }

    /// Up in green; down and flat in grey (Wave F sends all three; an older server's tiles only ever go up).
    private func trendPill(_ trend: BusinessTrendPill) -> some View {
        let color = trend.direction == .up ? Theme.Color.success : Theme.Color.appTextSecondary
        return HStack(spacing: Spacing.s0) {
            switch trend.direction {
            case .up: Icon(.arrowUp, size: 9, strokeWidth: 3, color: color)
            case .down: Icon(.arrowDown, size: 9, strokeWidth: 3, color: color)
            case .flat: EmptyView()
            }
            Text(trend.text)
                .scaledFont(9.5, weight: .bold)
                .foregroundStyle(color)
        }
    }

    private func metricLabel(_ tile: OwnerInsightTile) -> String {
        if let spoken = tile.spoken { return spoken }
        var label = "\(tile.value) \(tile.label)"
        if let trend = tile.trend { label += ", \(trend.direction == .down ? "down" : "up") \(trend.text)" }
        return label
    }
}

#Preview("InsightTiles") {
    InsightTiles(
        insights: [
            OwnerInsightTile(id: "views", icon: .eye, value: "1.2k", label: "Views", delta: "18%"),
            OwnerInsightTile(id: "saves", icon: .bookmark, value: "84", label: "Saves", delta: "6%"),
            OwnerInsightTile(id: "contacts", icon: .messageCircle, value: "23", label: "Contacts")
        ]
    ) {}
        .padding(Spacing.s4)
        .background(Theme.Color.appBg)
}
