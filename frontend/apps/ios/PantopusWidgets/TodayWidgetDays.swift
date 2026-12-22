//
//  TodayWidgetDays.swift
//  PantopusWidgets
//
//  The days ahead in the large and extra-large sizes of "Today at your address" (iPads only), where few dates are coming
//  up and the room would stand empty: the day, its sky, the chance of rain or snow, its low and high, as the Today tab's
//  forecast lists them.
//

import SwiftUI
import WidgetKit

extension TodayWidgetSnapshot.Day: Identifiable {
    public var id: String {
        date
    }
}

enum TodayWidgetDays {
    /// Fewer than this aren't worth a list.
    static let fewest = 2

    /// From tomorrow on: today's high and low stand above.
    static func ahead(_ snapshot: TodayWidgetSnapshot, at date: Date) -> [TodayWidgetSnapshot.Day] {
        let today = SkyNote.dayKey(date, calendar: TodayWidgetDates.calendar)
        let ahead = (snapshot.weather?.days ?? []).filter { $0.date > today }
        return ahead.count >= fewest ? ahead : []
    }

    /// The high and low of the day `date` falls in: what the Now card said, or past midnight the forecast for the new day.
    static func range(_ snapshot: TodayWidgetSnapshot, at date: Date) -> (high: Int, low: Int)? {
        let calendar = TodayWidgetDates.calendar
        let high: Double?
        let low: Double?
        if calendar.isDate(snapshot.generatedAt, inSameDayAs: date) {
            (high, low) = (snapshot.weather?.highF, snapshot.weather?.lowF)
        } else {
            let day = snapshot.weather?.days?.first { $0.date == SkyNote.dayKey(date, calendar: calendar) }
            (high, low) = (day?.highF, day?.lowF)
        }
        guard let high, let low else { return nil }
        return (Int(high.rounded()), Int(low.rounded()))
    }
}

struct TodayWidgetDayRow: View {
    let day: TodayWidgetSnapshot.Day
    let date: Date
    let type: CGFloat

    static func height(type: CGFloat) -> CGFloat {
        ceil(18 * type)
    }

    var body: some View {
        // The day stands where the dates' days do, its sky where their titles start.
        HStack(spacing: 10) {
            Text(TodayWidgetDates.weekday(day.date, at: date))
                .font(.system(size: 12 * type, weight: .bold))
                .foregroundStyle(.secondary)
                .minimumScaleFactor(0.8)
                .frame(width: 78 * type, alignment: .leading)
            HStack(spacing: 6) {
                Image(systemName: TodayWidgetHours.symbol(day.condition, night: false))
                    .font(.system(size: 14 * type, weight: .medium))
                    .foregroundStyle(.primary)
                    .frame(width: 22 * type)
                if let chance = TodayWidgetHours.chance(day.precipChance) {
                    Text(chance)
                        .font(.system(size: 11 * type, weight: .semibold))
                        .foregroundStyle(GigWidgetPalette.brand)
                }
            }
            Spacer(minLength: 0)
            Text("\(low)° – \(high)°")
                .font(.system(size: 13.5 * type, weight: .semibold))
                .foregroundStyle(.primary)
        }
        .monospacedDigit()
        .lineLimit(1)
        .frame(height: Self.height(type: type))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
    }

    private var low: Int {
        Int(day.lowF.rounded())
    }

    private var high: Int {
        Int(day.highF.rounded())
    }

    private var spoken: String {
        let chance = TodayWidgetHours.chance(day.precipChance).map { "\($0) chance of rain or snow" }
        let words = [TodayWidgetDates.weekday(day.date, at: date), day.label, "low \(low)°", "high \(high)°", chance]
        return words.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
    }
}
