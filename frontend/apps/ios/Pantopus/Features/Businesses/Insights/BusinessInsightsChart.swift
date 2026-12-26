//
//  BusinessInsightsChart.swift
//  Pantopus
//
//  Business Insights' pictures: bars over time (page views by day, and the server's revenue bars) and the busy-hours grid.
//  Each bar is one of the server's points, drawn as sent, never re-bucketed. A tap on a bar says its exact day and
//  number above the chart; with VoiceOver the chart is one element that is swiped up and down through its bars.
//

import SwiftUI

/// One bar: how it reads when it is picked, and how high it stands.
struct BizInsightsBar: Hashable {
    let label: String
    let text: String
    let fraction: Double
}

@MainActor
struct BizInsightsBarChart: View {
    let bars: [BizInsightsBar]
    /// The number the axis ends at.
    let top: String
    let from: String
    let to: String
    let color: Color
    /// What the line above says until a bar is picked.
    let hint: String
    /// The chart in one line, for VoiceOver.
    let spoken: String
    let identifier: String

    @State private var selected: Int?
    @ScaledMetric(relativeTo: .body) private var height: CGFloat = 104

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(picked.map { "\($0.label) \u{00B7} \($0.text)" } ?? hint)
                .scaledFont(13, weight: picked == nil ? .regular : .semibold)
                .foregroundStyle(picked == nil ? Theme.Color.appTextSecondary : Theme.Color.appText)
                .monospacedDigit()
                .fixedSize(horizontal: false, vertical: true)
            // The line is where a bar as high as the number ends.
            VStack(spacing: 0) {
                Text(top)
                    .scaledFont(11)
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
                drawing.frame(height: height)
            }
            HStack {
                Text(from)
                Spacer(minLength: Spacing.s2)
                Text(to)
            }
            .scaledFont(11)
            .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
        .accessibilityValue(picked.map { "\($0.label), \($0.text)" } ?? "\(from) to \(to)")
        .accessibilityHint("Swipe up or down to hear each one")
        .accessibilityAdjustableAction { direction in
            guard !bars.isEmpty else { return }
            switch direction {
            case .increment: selected = min(bars.count - 1, (selected ?? -1) + 1)
            case .decrement: selected = max(0, (selected ?? bars.count) - 1)
            @unknown default: break
            }
        }
        .accessibilityIdentifier(identifier)
        // Another window's bars: the picked one no longer exists.
        .onChange(of: bars) { _, _ in selected = nil }
    }

    private var picked: BizInsightsBar? {
        selected.flatMap { bars.indices.contains($0) ? bars[$0] : nil }
    }

    private var drawing: some View {
        GeometryReader { geo in
            let count = max(bars.count, 1)
            let gap: CGFloat = count > 45 ? 1 : 3
            let width = max(1, (geo.size.width - gap * CGFloat(count - 1)) / CGFloat(count))
            HStack(alignment: .bottom, spacing: gap) {
                ForEach(Array(bars.enumerated()), id: \.offset) { index, bar in
                    let isDimmed = picked != nil && selected != index
                    RoundedRectangle(cornerRadius: min(width / 2, 3), style: .continuous)
                        .fill(bar.fraction > 0 ? color.opacity(isDimmed ? 0.45 : 1) : Theme.Color.appBorder)
                        .frame(width: width, height: bar.fraction > 0 ? max(3, min(1, bar.fraction) * geo.size.height) : 1)
                }
            }
            .frame(width: geo.size.width, height: geo.size.height, alignment: .bottomLeading)
            .contentShape(Rectangle())
            .onTapGesture { location in
                let index = Int((location.x / (width + gap)).rounded(.down))
                guard bars.indices.contains(index) else { return }
                selected = selected == index ? nil : index
            }
        }
    }
}

/// Page views by day: one bar per server calendar day (zero-filled), against a round number just above the busiest.
@MainActor
struct BizInsightsDailyBars: View {
    let days: [BusinessInsightsDayDTO]
    let period: BusinessInsightsPeriod
    /// The IANA zone the server counted the days in.
    var timezone: String?

    var body: some View {
        let top = Self.roundTop(days.map(\.count).max() ?? 0)
        let total = days.reduce(0) { $0 + $1.count }
        VStack(alignment: .leading, spacing: Spacing.s1) {
            BizInsightsBarChart(
                bars: days.map {
                    BizInsightsBar(
                        label: BusinessInsightsFormat.day($0.date),
                        text: BusinessInsightsFormat.count($0.count, "view"),
                        fraction: Double($0.count) / Double(top)
                    )
                },
                top: BusinessInsightsFormat.count(top),
                from: days.first.map { BusinessInsightsFormat.day($0.date) } ?? "",
                to: days.last.map { BusinessInsightsFormat.day($0.date) } ?? "",
                color: Theme.Color.primary600,
                hint: total == 0 ? "No views in \(period.phrase) yet." : "Tap a day for its exact count",
                spoken: "Page views by day, \(period.phrase): \(BusinessInsightsFormat.count(total, "view")) in all",
                identifier: "insights.viewsChart"
            )
            if let zone { BizInsightsWords.quiet("Days in \(zone)") }
        }
    }

    /// The business's zone, named only when it isn't the reader's.
    private var zone: String? {
        guard let timezone = timezone.flatMap(TimeZone.init(identifier:)),
              timezone.secondsFromGMT() != TimeZone.current.secondsFromGMT() else { return nil }
        return timezone.localizedName(for: .generic, locale: Locale(identifier: "en_US"))
    }

    static func roundTop(_ peak: Int) -> Int {
        guard peak > 0 else { return 1 }
        let step = pow(10, floor(log10(Double(peak))))
        return Int(([1, 1.5, 2, 3, 4, 5, 6, 8, 10].map { $0 * step }.first { $0 >= Double(peak) } ?? 10 * step).rounded(.up))
    }
}

/// The server's bars, in Business violet.
@MainActor
struct BizInsightsBars: View {
    let bars: BusinessInsightsPageDTO.Bars
    let title: String

    var body: some View {
        BizInsightsBarChart(
            bars: bars.points.map { BizInsightsBar(label: $0.label, text: $0.text, fraction: $0.fraction) },
            top: bars.top,
            from: bars.from,
            to: bars.to,
            color: Theme.Color.businessSolid,
            hint: "Tap a bar for its exact amount",
            spoken: title,
            identifier: "insights.bars"
        )
    }
}

/// Busy hours: weekdays by parts of the day. Quiet to busy is pale to deep on a light screen, and dark to bright on a
/// dark one: the same violet over the card's own ground.
@MainActor
struct BizInsightsGrid: View {
    let grid: BusinessInsightsPageDTO.Grid
    private static let strengths: [Double] = [0.07, 0.24, 0.45, 0.72, 1]
    @ScaledMetric(relativeTo: .caption) private var dayWidth: CGFloat = 32

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            VStack(spacing: Spacing.s1) {
                HStack(spacing: Spacing.s1) {
                    Color.clear.frame(width: dayWidth, height: 1)
                    ForEach(grid.columns, id: \.self) { column in
                        Text(column)
                            .scaledFont(11, weight: .semibold)
                            .monospacedDigit()
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                            .frame(maxWidth: .infinity)
                    }
                }
                .accessibilityHidden(true)
                ForEach(grid.rows, id: \.label) { row in
                    HStack(spacing: Spacing.s1) {
                        Text(row.label)
                            .scaledFont(12, weight: .medium)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                            .frame(width: dayWidth, alignment: .leading)
                        ForEach(Array(row.levels.enumerated()), id: \.offset) { _, level in cell(level).frame(height: 24) }
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(row.spoken)
                }
            }
            HStack(spacing: Spacing.s1) {
                Text(grid.legend.first ?? "")
                ForEach(Self.strengths.indices, id: \.self) { cell($0).frame(width: 20, height: 12) }
                Text(grid.legend.last ?? "")
            }
            .scaledFont(11)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .accessibilityHidden(true)
        }
        .accessibilityIdentifier("insights.busyHours")
    }

    @ViewBuilder
    private func cell(_ level: Int?) -> some View {
        let shape = RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
        if let level {
            shape
                .fill(Theme.Color.business.opacity(Self.strengths[min(max(level, 0), Self.strengths.count - 1)]))
                .overlay(shape.stroke(Theme.Color.business.opacity(0.35), lineWidth: 1))
        } else {
            shape.stroke(Theme.Color.appBorder, style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
        }
    }
}
