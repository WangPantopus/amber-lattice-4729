//
//  TodayWidgetSnapshot+Intel.swift
//  Pantopus
//
//  Builds the "Today at your address" widget's snapshot from what the
//  Today tab just loaded: the weather, sun and air sections it showed and
//  the address calendar's upcoming dates (live, or the fallback load).
//  Only the street name goes in, never the house number.
//

import Foundation

extension TodayWidgetSnapshot {
    @MainActor
    init(intel: PlaceIntelligence, viewModel: PlaceDetailViewModel, now: Date = Date()) {
        let live: (PlaceSectionEnvelope?) -> PlaceSectionEnvelope? = { section in
            section.flatMap { $0.status == .ready || $0.status == .stale ? $0 : nil }
        }
        let weatherSection = live(viewModel.section(.weather, in: intel))
        let weather = weatherSection?.weather
        let airSection = live(viewModel.section(.airQuality, in: intel))
        let sun = viewModel.section(.sunriseSunset, in: intel)?.sunriseSunset
        var events = viewModel.fallbackCalendar?.upcoming ?? []
        if let calendar = viewModel.section(.addressCalendar, in: intel), let data = calendar.addressCalendar,
           [.ready, .stale, .partial].contains(calendar.status) {
            events = data.upcoming
        }
        let street = intel.place.line1.trimmingCharacters(in: .whitespaces)
        self.init(
            generatedAt: now,
            placeLabel: street.isEmpty ? intel.place.city : TodayWidgetSnapshotContract.streetOnly(street),
            weather: weather.map {
                Weather(
                    tempF: $0.currentTempF,
                    condition: $0.conditionCode.rawValue,
                    label: $0.conditionLabel,
                    highF: $0.highF,
                    lowF: $0.lowF,
                    windMph: $0.windMph,
                    windDirection: $0.windDirection,
                    // From the hour that holds now.
                    hours: SkyScrub.hours($0.hourly, after: now.addingTimeInterval(-3600)).map {
                        Hour(
                            start: $0.date,
                            tempF: $0.hour.tempF,
                            condition: $0.hour.conditionCode.rawValue,
                            label: SkyScrub.label($0.hour.conditionCode),
                            precipChance: $0.hour.precipChance,
                            windMph: $0.hour.windMph
                        )
                    },
                    days: $0.daily.map {
                        Day(
                            date: String($0.date.prefix(10)),
                            condition: $0.conditionCode.rawValue,
                            label: SkyScrub.label($0.conditionCode),
                            highF: $0.highF,
                            lowF: $0.lowF,
                            precipChance: $0.precipChance
                        )
                    },
                    source: Self.source(of: weatherSection, timeZone: intel.timeZone)
                )
            },
            sun: sun.map { Sun(sunrise: $0.sunrise, sunset: $0.sunset) },
            air: airSection?.airQuality.map {
                Air(aqi: $0.index, label: $0.categoryLabel, source: airSection?.source, smoky: $0.dominantPollutant == "pm25")
            },
            dates: events.map {
                DateItem(kind: $0.kind, title: $0.title, date: $0.date, scope: $0.scope, confidence: $0.confidence)
            }
        )
    }

    /// "Apple WeatherKit · 1:21 AM": where a section comes from and when it was read, as the Now card says it.
    @MainActor
    private static func source(of section: PlaceSectionEnvelope?, timeZone: String?) -> String? {
        guard let section, let source = section.source else { return nil }
        let time = timeZone.flatMap(TimeZone.init(identifier:)).flatMap { PlacePresentation.fmtTime(section.asOf, timeZone: $0) }
        return [source, time].compactMap { $0 }.joined(separator: " · ")
    }
}
