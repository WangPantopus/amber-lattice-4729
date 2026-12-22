//
//  TodayWidgetHours.swift
//  PantopusWidgets
//
//  The hours ahead in the large and extra-large sizes of "Today at your address" (iPads only), as the Today tab's strip
//  has them: the hour, its sky, its temperature and, when there is a real chance of it, rain or snow. The app puts the
//  forecast in the snapshot, so on an iPad the reading goes on with the day too between two visits to the app.
//

import SwiftUI
import WidgetKit

extension TodayWidgetSnapshot {
    /// As things stand at `date`: the reading the Today tab had, for its first hour; then the forecast for the hour `date`
    /// falls in, its wind blowing from where it blew then (as the Now card does when it is dragged through the day).
    func asOf(_ date: Date) -> TodayWidgetSnapshot {
        guard date.timeIntervalSince(generatedAt) >= 3600, let weather,
              let hour = weather.hours?.last(where: { $0.start <= date && date < $0.start.addingTimeInterval(3600) })
        else { return self }
        return TodayWidgetSnapshot(
            generatedAt: generatedAt,
            placeLabel: placeLabel,
            weather: Weather(
                tempF: hour.tempF,
                condition: hour.condition,
                label: hour.label,
                highF: weather.highF,
                lowF: weather.lowF,
                windMph: hour.windMph,
                windDirection: weather.windDirection,
                hours: weather.hours,
                days: weather.days,
                source: weather.source
            ),
            sun: sun,
            air: air,
            dates: dates
        )
    }
}

struct TodayWidgetHours: View {
    let hours: [TodayWidgetSnapshot.Hour]
    let sun: TodayWidgetSnapshot.Sun?
    let type: CGFloat

    /// The next ones after `date`, as many as stand well in `width`; none when the forecast ends too soon to fill it.
    static func ahead(_ snapshot: TodayWidgetSnapshot, at date: Date, width: CGFloat) -> [TodayWidgetSnapshot.Hour] {
        let count = Int(width / 50)
        let ahead = (snapshot.weather?.hours ?? []).filter { $0.start > date }.prefix(count)
        return count > 0 && ahead.count == count ? Array(ahead) : []
    }

    var body: some View {
        // The line for rain only when some hour has a real chance of it, and then every hour keeps its place.
        let showsRain = hours.contains { Self.chance($0.precipChance) != nil }
        HStack(alignment: .top, spacing: 0) {
            ForEach(Array(hours.enumerated()), id: \.element.start) { index, hour in
                if index > 0 { Spacer(minLength: 2) }
                column(hour, showsRain: showsRain)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Hours ahead. " + hours.map(spoken).joined(separator: ". "))
    }

    private func column(_ hour: TodayWidgetSnapshot.Hour, showsRain: Bool) -> some View {
        VStack(spacing: 4) {
            Text(name(hour))
                .font(.system(size: 11 * type, weight: .medium))
                .foregroundStyle(WidgetInk.secondary)
            Image(systemName: Self.symbol(hour.condition, night: isNight(hour)))
                .font(.system(size: 14 * type, weight: .medium))
                .foregroundStyle(.primary)
                .frame(height: 18 * type)
            Text("\(Int(hour.tempF.rounded()))°")
                .font(.system(size: 13.5 * type, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(.primary)
            if showsRain {
                Text(Self.chance(hour.precipChance) ?? " ")
                    .font(.system(size: 11 * type, weight: .semibold))
                    .monospacedDigit()
                    .foregroundStyle(WidgetInk.info)
            }
        }
        .lineLimit(1)
        .fixedSize()
    }

    /// "5 PM"; the first hour of a new day says the day ("Mon"), as in the app.
    private func name(_ hour: TodayWidgetSnapshot.Hour) -> String {
        TodayWidgetDates.calendar.component(.hour, from: hour.start) == 0
            ? hour.start.formatted(.dateTime.weekday(.abbreviated))
            : hour.start.formatted(.dateTime.hour())
    }

    /// "40%", only from 10%, as in the app.
    static func chance(_ percent: Double) -> String? {
        percent >= 10 ? "\(Int(percent.rounded()))%" : nil
    }

    private func spoken(_ hour: TodayWidgetSnapshot.Hour) -> String {
        let chance = Self.chance(hour.precipChance).map { "\($0) chance of rain or snow" }
        let words = [name(hour), "\(Int(hour.tempF.rounded())) degrees", hour.label, chance]
        return words.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
    }

    private func isNight(_ hour: TodayWidgetSnapshot.Hour) -> Bool {
        SkyMoment.at(hour.start, sunrise: sun?.sunrise, sunset: sun?.sunset, calendar: TodayWidgetDates.calendar).phase == .night
    }

    /// `condition`: a `WeatherConditionCode` raw value.
    static func symbol(_ condition: String, night: Bool) -> String {
        switch WeatherConditionCode(rawValue: condition) ?? .unknown {
        case .clear: night ? "moon.stars" : "sun.max"
        case .partlyCloudy: night ? "cloud.moon" : "cloud.sun"
        case .cloudy, .unknown: "cloud"
        case .fog: "cloud.fog"
        case .rain: "cloud.rain"
        case .sleet: "cloud.sleet"
        case .snow: "cloud.snow"
        case .thunderstorm: "cloud.bolt"
        case .wind: "wind"
        }
    }
}
