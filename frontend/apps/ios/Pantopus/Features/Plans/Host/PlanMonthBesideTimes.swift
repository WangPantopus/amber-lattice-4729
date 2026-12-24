//
//  PlanMonthBesideTimes.swift
//  Pantopus
//
//  A plan's day on an open month, beside its times (the big screens build).
//  On a phone the day is in the "Starts" row and a tap opens the month over
//  the page. A big screen has the room to leave it open: beside the times
//  where the card holds both, and over them in an iPad's narrower column on a
//  page that is about the time. "Starts" then asks for the time alone.
//

import SwiftUI

/// Where a plan's day is picked: in the "Starts" row, or on a month beside the times or over them.
enum PlanMonthPlace {
    case inRow, beside, over

    /// The rows ask for the time alone.
    var isOpen: Bool {
        self != .inRow
    }

    /// The system's month at its narrowest, and as wide as it gets beside the times.
    fileprivate static let narrowest: CGFloat = 280
    fileprivate static let widest: CGFloat = 320
    /// What "Starts" and its time need beside the month, at the default text size. An iPad's narrowest sheet holds both.
    fileprivate static let times: CGFloat = 176
}

struct PlanMonthBesideTimes<Times: View>: View {
    @Binding var start: Date
    /// The days to pick from: those of the "Starts" row.
    let range: ClosedRange<Date>
    /// False while there is no start to pick ("Now").
    var picksDay = true
    /// The page is about the time: on an iPad, a column too narrow for the two side by side has the month over the times.
    var stacks = false
    /// In a sheet as tall as what is in it: about how wide this gets, so the sheet opens at its height.
    var expectedWidth: CGFloat = 0
    /// Where the month is, for a page that lays out by it.
    var shownAt: Binding<PlanMonthPlace>?
    /// The rows under each other: told where the month is.
    @ViewBuilder let times: (PlanMonthPlace) -> Times

    @State private var measured: CGFloat = 0
    /// A day where the plan's time isn't allowed (today, past that time) got the nearest one that is: what it was to be.
    @State private var cut: (asked: Date, start: Date)?
    @ScaledMetric(relativeTo: .body) private var textScale: CGFloat = 1
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.calendar) private var calendar

    var body: some View {
        if WideLayout.mayBeBigScreen {
            let place = place
            let layout = place == .beside
                ? AnyLayout(HStackLayout(alignment: .top, spacing: Spacing.s5))
                : AnyLayout(VStackLayout(spacing: 0))
            layout {
                if place.isOpen {
                    month
                        .frame(maxWidth: place == .beside ? PlanMonthPlace.widest : PlanMonth.width)
                        .layoutPriority(1)
                }
                if place == .over { Divider().overlay(Theme.Color.appBorder) }
                VStack(spacing: 0) { times(place) }
                    .frame(minWidth: place == .beside ? timesWidth : nil, maxWidth: .infinity)
            }
            .frame(minWidth: 0, maxWidth: .infinity)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { measured = $0 }
            .onChange(of: place, initial: true) { _, new in shownAt?.wrappedValue = new }
        } else {
            times(.inRow)
        }
    }

    private var timesWidth: CGFloat {
        PlanMonthPlace.times * max(1, textScale)
    }

    private var place: PlanMonthPlace {
        guard picksDay, PlanMonth.isDrawn(at: typeSize) else { return .inRow }
        let width = measured > 0 ? measured : expectedWidth
        if width >= PlanMonthPlace.narrowest + Spacing.s5 + timesWidth { return .beside }
        return stacks && WideLayout.isPad && width >= PlanMonthPlace.narrowest ? .over : .inRow
    }

    private var month: some View {
        DatePicker("Day", selection: day, in: range, displayedComponents: .date)
            .datePickerStyle(.graphical)
            .labelsHidden()
            .tint(Theme.Color.primary700)
            .accessibilityIdentifier("planWhenMonth")
    }

    /// The day tapped, at the time the plan has: only "Starts" changes the time. After a day that couldn't have it, the
    /// next one gets it again.
    private var day: Binding<Date> {
        Binding(get: { start }, set: { picked in
            let asked = cut.flatMap { $0.start == start ? $0.asked : nil } ?? start
            let time = calendar.dateComponents([.hour, .minute], from: asked)
            let moved = calendar.date(bySettingHour: time.hour ?? 0, minute: time.minute ?? 0, second: 0, of: picked) ?? picked
            let allowed = min(max(moved, range.lowerBound), range.upperBound)
            cut = allowed == moved ? nil : (asked: moved, start: allowed)
            start = allowed
        })
    }
}

/// A date row's "Starts", with the day under it while the month is open: the arrows can take the chosen day out of sight.
struct PlanDateLabel: View {
    let text: String
    var day: Date?
    @Environment(\.calendar) private var calendar

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(text).planFont(.body)
            if let day {
                Text(PlanRepeatRules.dayName(day, calendar))
                    .planFont(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.85)
            }
        }
    }
}
