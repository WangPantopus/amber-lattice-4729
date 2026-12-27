//
//  PlanPickDateCalendar.swift
//  Pantopus
//
//  Pick a date on a big screen: the offered days on their months, beside the
//  list of times (the big screens build). Each offered day says how many can
//  make it; a tap chooses its time, as the row does.
//

import SwiftUI

struct PlanPickDateCalendar: View {
    let options: [PlanDateOptionDTO]
    /// The device's, in the plan's time zone.
    let calendar: Calendar
    @Binding var chosen: String?

    var body: some View {
        let days = offered
        PlanCardBox(padding: 14) {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                ForEach(months(of: days), id: \.self) { month in
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        Text(PlanMonth.title(month, calendar))
                            .planFont(.bodyStrong)
                            .foregroundStyle(Theme.Color.appText)
                            .accessibilityAddTraits(.isHeader)
                        PlanMonthGrid(month: month, calendar: calendar) { date in
                            if let times = days[date] { offeredDay(date, times: times) } else { plainDay(date) }
                        }
                    }
                }
                Text("The number under a day is how many can make it.")
                    .planFont(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityHidden(true)
            }
            .frame(maxWidth: PlanMonth.width, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planPickCalendar")
    }

    /// The offered times by their day, in time order.
    private var offered: [Date: [PlanDateOptionDTO]] {
        let timed = options.compactMap { option in PlanTime.parse(option.startsAt).map { (start: $0, option: option) } }
            .sorted { $0.start < $1.start }
        return Dictionary(grouping: timed) { calendar.startOfDay(for: $0.start) }.mapValues { $0.map(\.option) }
    }

    private func months(of days: [Date: [PlanDateOptionDTO]]) -> [Date] {
        Set(days.keys.map { PlanMonth.start(of: $0, calendar) }).sorted()
    }

    private func plainDay(_ date: Date) -> some View {
        PlanMonthDayNumber(number: calendar.component(.day, from: date), look: .plain)
            .accessibilityHidden(true)
    }

    private func offeredDay(_ date: Date, times: [PlanDateOptionDTO]) -> some View {
        let picked = times.first { $0.id == chosen }
        // The day's chosen time, or the one a tap chooses.
        let shown = picked ?? best(of: times)
        return Button { choose(from: times) } label: {
            VStack(spacing: 0) {
                PlanMonthDayNumber(
                    number: calendar.component(.day, from: date),
                    look: picked != nil ? .chosen : times.contains(where: \.most) ? .favorite : .marked
                )
                Text("\(shown?.can ?? 0)")
                    .planFont(.caption)
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appTextStrong)
                if times.count > 1 { dots(times, shown: shown) }
            }
            .frame(maxWidth: .infinity, minHeight: 52, alignment: .top)
            .contentShape(Rectangle())
            .pointerRowHover(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel((picked.map { [$0] } ?? times).map { "\($0.text), \($0.can) can" }.joined(separator: ". "))
        .accessibilityHint(picked != nil && times.count > 1 ? "Chooses another time that day" : "")
        .accessibilityAddTraits(picked != nil ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("planPickDay")
    }

    /// A dot for each of the day's times, the one the number is about in blue: a second tap goes to the next.
    private func dots(_ times: [PlanDateOptionDTO], shown: PlanDateOptionDTO?) -> some View {
        HStack(spacing: 3) {
            ForEach(times) { time in
                Circle()
                    .fill(time.id == shown?.id ? Theme.Color.primary600 : Theme.Color.appBorderStrong)
                    .frame(width: 5, height: 5)
            }
        }
        .padding(.bottom, 3)
    }

    /// The day's time that most can make, the earlier of two alike: its number is under the day.
    private func best(of times: [PlanDateOptionDTO]) -> PlanDateOptionDTO? {
        times.first(where: \.most) ?? times.max { $0.can < $1.can }
    }

    /// The day's best time; with one of the day's times chosen already, the next of them.
    private func choose(from times: [PlanDateOptionDTO]) {
        if let index = times.firstIndex(where: { $0.id == chosen }) {
            chosen = times[(index + 1) % times.count].id
        } else {
            chosen = best(of: times)?.id
        }
    }
}
