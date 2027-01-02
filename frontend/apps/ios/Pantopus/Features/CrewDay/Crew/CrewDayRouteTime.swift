//
//  CrewDayRouteTime.swift
//  Pantopus
//
//  What nobody has booked on a route, and how the rest of its hours is used. The crew's own estimate, for the crew alone.
//

import SwiftUI

extension CrewDayDetailDTO.Route {
    /// While something is still to do, and the day says how long a home takes.
    var timeLeft: CrewDayRouteTimeDTO? {
        total > 0 && done < total ? time : nil
    }
}

extension CrewDayDetailDTO {
    /// Whether anybody can still book. The server counts the time that is left on a closed day too.
    var takesHomes: Bool {
        paidRoutes?.closedText == nil
    }
}

extension CrewDayHomeDTO {
    /// Its visit is on another date than the day it belongs to.
    func isElsewhere(than date: String) -> Bool {
        guard let serviceDate, !serviceDate.isEmpty, !visitText.isEmpty else { return false }
        return serviceDate != date
    }

    /// What its row says of another date: that it moved, where its chip says something else; else the date and hours.
    func dateLine(than date: String) -> String? {
        if let movedText, !movedText.isEmpty, movedText != state.label { return movedText }
        return isElsewhere(than: date) ? visitText : nil
    }

    /// "About 10:55 AM, 45 minutes": by the crew's own minutes for a home.
    var aboutWhen: String? {
        guard let aboutText, let minutes, minutes > 0 else { return nil }
        return "\(aboutText), \(minutes) \(minutes == 1 ? "minute" : "minutes")"
    }
}

struct CrewDayRouteTime: View {
    let time: CrewDayRouteTimeDTO
    /// Said when the day has routes on more than one date.
    let dateText: String?
    let takesHomes: Bool
    /// Whoever only works the route reads nothing about cards.
    var showsCards = true

    private var rows: [CrewDayRows.Row] {
        let more = takesHomes ? time.newHomesText : nil
        let cards = showsCards ? time.cardsText.flatMap { $0.isEmpty ? nil : $0 } : nil
        return (cards.map { [.init(label: "Cards held", value: $0)] } ?? [])
            + (more.map { [.init(label: "New homes", value: $0)] } ?? [])
    }

    /// The bar in words, for somebody who doesn't see it.
    private var spoken: String {
        time.spans.map { span in
            let name = span.label ?? CrewDaySpanKind(span).name
            return "\(name), from \(span.fromText), \(span.minutes) \(span.minutes == 1 ? "minute" : "minutes")"
        }
        .joined(separator: ". ")
    }

    var body: some View {
        CrewDayPanel(title: dateText.map { "Unbooked time, \($0)" } ?? "Unbooked time", identifier: "crewDay.route.time") {
            if let short = time.shortText {
                CrewDayStateCard(tone: "warn", title: short, words: nil) { EmptyView() }
            } else {
                Text(time.freeText).scaledFont(24, weight: .bold).foregroundStyle(Theme.Color.appText)
            }
            VStack(alignment: .leading, spacing: Spacing.s1) {
                bar
                HStack {
                    Text(time.fromText)
                    Spacer(minLength: Spacing.s2)
                    Text(time.toText)
                }
                .scaledFont(12)
                .foregroundStyle(Theme.Color.appTextSecondary)
                key
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(spoken)
            if !rows.isEmpty { CrewDayRows(rows: rows) }
            if let note = time.note { CrewDayWords(text: note, isQuiet: true) }
        }
    }

    private var bar: some View {
        CrewDayShares(shares: time.spans.map { CGFloat(max($0.minutes, 1)) }) {
            ForEach(Array(time.spans.enumerated()), id: \.offset) { _, span in
                CrewDaySpanKind(span).box
                    .overlay {
                        if CrewDaySpanKind(span) == .stop, let label = span.label {
                            Text(label)
                                .font(.system(size: 11, weight: .semibold))
                                .lineLimit(1)
                                .foregroundStyle(Theme.Color.appTextInverse)
                                .opacity(Double(span.minutes) > Double(time.totalMinutes) * 0.16 ? 1 : 0)
                        }
                    }
            }
        }
        .frame(height: 36)
    }

    private var key: some View {
        HStack(spacing: Spacing.s4) {
            ForEach(CrewDaySpanKind.allCases.filter { kind in time.spans.contains { CrewDaySpanKind($0) == kind } }, id: \.self) { kind in
                HStack(spacing: Spacing.s1) {
                    kind.box.frame(width: 12, height: 12)
                    Text(kind.name).scaledFont(12).foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
        }
        .padding(.top, Spacing.s1)
    }
}

private enum CrewDaySpanKind: CaseIterable {
    case stop, busy, free

    init(_ span: CrewDayRouteTimeDTO.Span) {
        self = span.kind == "stop" ? .stop : span.kind == "busy" ? .busy : .free
    }

    var name: String {
        switch self {
        case .stop: "Stop"
        case .busy: "Other job"
        case .free: "Unbooked"
        }
    }

    @ViewBuilder var box: some View {
        let shape = RoundedRectangle(cornerRadius: Radii.xs, style: .continuous)
        switch self {
        case .stop: shape.fill(Theme.Color.businessSolid)
        case .busy: shape.fill(Theme.Color.appTextSecondary)
        case .free:
            shape.fill(Theme.Color.appSurfaceSunken)
                .overlay(shape.strokeBorder(Theme.Color.appBorderStrong, style: StrokeStyle(lineWidth: 1, dash: [3, 2])))
        }
    }
}

/// One row whose parts share its width by their minutes.
private struct CrewDayShares: Layout {
    let shares: [CGFloat]
    private let gap: CGFloat = 2

    func sizeThatFits(proposal: ProposedViewSize, subviews _: Subviews, cache _: inout ()) -> CGSize {
        proposal.replacingUnspecifiedDimensions(by: CGSize(width: 240, height: 36))
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        let room = max(bounds.width - gap * CGFloat(max(subviews.count - 1, 0)), 0)
        let whole = max(shares.reduce(0, +), 1)
        var x = bounds.minX
        for (part, share) in zip(subviews, shares) {
            let width = room * share / whole
            part.place(at: CGPoint(x: x, y: bounds.minY), proposal: ProposedViewSize(width: width, height: bounds.height))
            x += width + gap
        }
    }
}
