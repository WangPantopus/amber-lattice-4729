//
//  BusinessInsightsChart.swift
//  Pantopus
//
//  Business Insights' daily bars (Wave F, spec §5.2): one bar per server calendar day, drawn as the server sent the
//  days (zero-filled, never re-bucketed). A tap on a bar says its exact day and count above the chart; with VoiceOver
//  the chart is one element that is swiped up and down through the days.
//

import SwiftUI

@MainActor
struct BizInsightsDailyBars: View {
    let days: [BusinessInsightsDayDTO]
    let period: BusinessInsightsPeriod
    /// "view" / "views".
    var singular = "view"
    var plural = "views"

    @State private var selected: Int?
    @ScaledMetric(relativeTo: .body) private var chartHeight: CGFloat = 112

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(readout)
                .scaledFont(13, weight: hasSelection ? .semibold : .regular)
                .foregroundStyle(hasSelection ? Theme.Color.appText : Theme.Color.appTextSecondary)
                .monospacedDigit()
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityHidden(true)
            bars
                .frame(height: chartHeight)
            if let first = days.first, let last = days.last {
                HStack {
                    Text(BusinessInsightsFormat.day(first.date))
                    Spacer(minLength: Spacing.s2)
                    Text(BusinessInsightsFormat.day(last.date))
                }
                .scaledFont(11)
                .foregroundStyle(Theme.Color.appTextMuted)
                .accessibilityHidden(true)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(plural.capitalized) by day, \(period.phrase)")
        .accessibilityValue(spokenValue)
        .accessibilityHint("Swipe up or down to hear each day")
        .accessibilityAdjustableAction { direction in
            guard !days.isEmpty else { return }
            let current = selected ?? -1
            switch direction {
            case .increment: selected = min(days.count - 1, current + 1)
            case .decrement: selected = max(0, current < 0 ? days.count - 1 : current - 1)
            @unknown default: break
            }
        }
        .accessibilityIdentifier("insights.viewsChart")
        // Another window's days: the tapped day no longer exists.
        .onChange(of: period) { _, _ in selected = nil }
    }

    private var bars: some View {
        GeometryReader { geo in
            let count = max(days.count, 1)
            let gap: CGFloat = count > 45 ? 1 : 2
            let width = max(1, (geo.size.width - gap * CGFloat(count - 1)) / CGFloat(count))
            let peak = max(days.map(\.count).max() ?? 0, 1)
            HStack(alignment: .bottom, spacing: gap) {
                ForEach(Array(days.enumerated()), id: \.offset) { index, day in
                    let height = day.count >= 1 ? max(3, CGFloat(day.count) / CGFloat(peak) * geo.size.height) : 1
                    RoundedRectangle(cornerRadius: min(width / 2, 3), style: .continuous)
                        .fill(fill(for: index, count: day.count))
                        .frame(width: width, height: height)
                }
            }
            .frame(width: geo.size.width, height: geo.size.height, alignment: .bottomLeading)
            .contentShape(Rectangle())
            .onTapGesture { location in
                let slot = width + gap
                let index = Int((location.x / slot).rounded(.down))
                guard days.indices.contains(index) else { return }
                selected = selected == index ? nil : index
            }
        }
    }

    private func fill(for index: Int, count: Int) -> Color {
        if count == 0 { return Theme.Color.appBorder }
        guard let selected, days.indices.contains(selected) else { return Theme.Color.business }
        return selected == index ? Theme.Color.businessSolid : Theme.Color.business.opacity(0.45)
    }

    private var hasSelection: Bool {
        selected.map { days.indices.contains($0) } ?? false
    }

    private var total: Int {
        days.reduce(0) { $0 + $1.count }
    }

    /// The tapped day, or a hint while none is.
    private var readout: String {
        if let selected, days.indices.contains(selected) {
            let day = days[selected]
            return "\(BusinessInsightsFormat.day(day.date)) \u{00B7} \(BusinessInsightsFormat.count(day.count, singular, plural))"
        }
        return total == 0 ? "No \(plural) in \(period.phrase) yet." : "Tap a day to see its exact count."
    }

    private var spokenValue: String {
        if let selected, days.indices.contains(selected) {
            let day = days[selected]
            return "\(BusinessInsightsFormat.spokenDay(day.date)): \(BusinessInsightsFormat.count(day.count, singular, plural))"
        }
        return "\(BusinessInsightsFormat.count(total, singular, plural)) over \(days.count) days"
    }
}

/// Where page views came from: one row per source, a bar in proportion to the largest.
@MainActor
struct BizInsightsSourceBars: View {
    let sources: [BusinessInsightsSourceDTO]

    var body: some View {
        let peak = max(sources.map(\.count).max() ?? 0, 1)
        VStack(alignment: .leading, spacing: Spacing.s3) {
            ForEach(Array(sources.enumerated()), id: \.offset) { _, source in
                let label = source.label ?? BusinessInsightsFormat.sourceLabel(source.source)
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(label)
                            .scaledFont(13.5)
                            .foregroundStyle(Theme.Color.appText)
                        Spacer(minLength: Spacing.s2)
                        Text(BusinessInsightsFormat.count(source.count))
                            .scaledFont(13.5, weight: .semibold)
                            .monospacedDigit()
                            .foregroundStyle(Theme.Color.appText)
                    }
                    GeometryReader { geo in
                        Capsule()
                            .fill(Theme.Color.businessBg)
                            .overlay(alignment: .leading) {
                                Capsule()
                                    .fill(Theme.Color.business)
                                    .frame(width: max(4, geo.size.width * CGFloat(source.count) / CGFloat(peak)))
                            }
                    }
                    .frame(height: 6)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(label): \(BusinessInsightsFormat.count(source.count, "view"))")
            }
        }
        .accessibilityIdentifier("insights.sources")
    }
}
