//
//  PlanRepeatCalendar.swift
//  Pantopus
//
//  Repeats on a big screen: the series' dates on a month, beside what the
//  host is choosing (the big screens build). Only shown, not tapped; the
//  arrows go through the months the series has. Weeks start on Monday, as the
//  day buttons do and as "every 2 weeks" is counted.
//

import SwiftUI

struct PlanRepeatCalendar: View {
    let draft: PlanRepeatDraft
    /// The month the arrows went to; the start's own until then.
    @State private var month: Date?

    var body: some View {
        let calendar = draft.calendar
        let dates = allDates
        let first = PlanMonth.start(of: draft.start, calendar)
        let last = PlanMonth.start(of: dates.max() ?? draft.start, calendar)
        // A pattern that ends sooner than the month looked at shows its last month.
        let shown = min(max(month ?? first, first), last)
        PlanCardBox(padding: 14) {
            VStack(spacing: Spacing.s2) {
                HStack(spacing: 0) {
                    Text(PlanMonth.title(shown, calendar))
                        .planFont(.bodyStrong)
                        .foregroundStyle(Theme.Color.appText)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityAddTraits(.isHeader)
                    if last > first {
                        arrow(.chevronLeft, "Previous month", isOn: shown > first) {
                            month = PlanMonth.add(months: -1, to: shown, calendar)
                        }
                        arrow(.chevronRight, "Next month", isOn: shown < last) {
                            month = PlanMonth.add(months: 1, to: shown, calendar)
                        }
                    }
                }
                .frame(minHeight: 44)
                PlanMonthGrid(month: shown, calendar: calendar) { date in
                    PlanMonthDayNumber(
                        number: calendar.component(.day, from: date),
                        look: date == draft.startDay ? .chosen : dates.contains(date) ? .marked : .plain
                    )
                    .frame(minHeight: 40)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(spoken(dates, in: shown))
            }
            .frame(maxWidth: PlanMonth.width)
            .frame(maxWidth: .infinity)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planRepeatCalendar")
    }

    /// This plan's day and the pattern's days after it.
    private var allDates: Set<Date> {
        guard let pattern = draft.pattern else { return [draft.startDay] }
        let later = PlanRepeatRules.days(
            after: draft.start,
            pattern: pattern,
            anchor: draft.start,
            limit: pattern.count.map { max($0 - 1, 0) } ?? Int.max,
            draft.calendar
        )
        return Set(later).union([draft.startDay])
    }

    /// "On the 3rd, 10th and 17th".
    private func spoken(_ dates: Set<Date>, in month: Date) -> String {
        let calendar = draft.calendar
        let days = dates.filter { calendar.isDate($0, equalTo: month, toGranularity: .month) }.sorted()
        let words = days.map { PlanRepeatRules.nth(calendar.component(.day, from: $0)) }
        return words.isEmpty ? "No dates this month" : "On the \(PlanRepeatRules.list(words))"
    }

    private func arrow(_ icon: PantopusIcon, _ label: String, isOn: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Icon(icon, size: 18, color: isOn ? Theme.Color.appText : Theme.Color.appTextMuted)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
                .pointerHighlight()
        }
        .buttonStyle(.plain)
        .disabled(!isOn)
        .accessibilityLabel(label)
    }
}
