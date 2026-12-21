//
//  TodayWidgetLarge.swift
//  PantopusWidgets
//
//  "Today at your address" in the large and extra-large sizes (iPad home
//  screens only, `PantopusWidgetSizes`): the same sky and one useful line as
//  the medium widget, with the room used for more of the day: the high and
//  low, sunrise and sunset, the air, and the next dates at the address as a
//  list. Large stacks the sky over the list; extra-large puts them side by
//  side. Same snapshot, same tap (`pantopus://today?src=widget`).
//

import SwiftUI
import UIKit
import WidgetKit

/// The home-screen sizes the Pantopus widgets offer. Large and Extra Large are for iPads only (the founder's "Large
/// iPad widgets"), so an iPhone's widget gallery, the iPhone Duo's included, offers exactly the sizes it always did.
enum PantopusWidgetSizes {
    @MainActor static var home: [WidgetFamily] {
        UIDevice.current.userInterfaceIdiom == .pad
            ? [.systemSmall, .systemMedium, .systemLarge, .systemExtraLarge]
            : [.systemSmall, .systemMedium]
    }
}

/// The big sizes' layout. `TodayWidgetView` draws it for `.systemLarge` and
/// `.systemExtraLarge` while there is a fresh snapshot; without one the big
/// sizes show the medium widget's prompt over the whole sky.
struct TodayWidgetBig: View {
    let snapshot: TodayWidgetSnapshot
    let date: Date
    let wide: Bool

    /// Large shows four dates under the sky; extra-large has room for eight beside it.
    private var maxRows: Int {
        wide ? 8 : 4
    }

    var body: some View {
        if wide {
            HStack(spacing: 0) {
                reading.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                details.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        } else {
            GeometryReader { proxy in
                VStack(spacing: 0) {
                    reading.frame(height: proxy.size.height * TodayWidgetBigBackground.skyShare)
                    details.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                }
            }
        }
    }

    // MARK: Over the sky

    private var line: TodayWidgetLine {
        TodayWidgetLine.pick(snapshot, at: date)
    }

    /// The reading over the sky, left of the house, as on the medium widget.
    private var reading: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(line.headline)
                .font(.system(size: 18, weight: .bold))
                .lineLimit(2)
                .minimumScaleFactor(0.85)
            if let caption = line.caption {
                Text(caption)
                    .font(.system(size: 13, weight: .semibold))
                    .opacity(0.88)
                    .lineLimit(1)
            }
            Spacer(minLength: 4)
            if let weather = snapshot.weather {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text("\(Int(weather.tempF.rounded()))°").font(.system(size: 40, weight: .light))
                    Text(weather.label).font(.system(size: 14, weight: .semibold)).lineLimit(1)
                }
            }
            Text(snapshot.placeLabel).font(.system(size: 12, weight: .medium)).opacity(0.8).lineLimit(1)
        }
        .foregroundStyle(SkyPalette.white.color)
        .shadow(color: SkyPalette.black.color(opacity: 0.35), radius: 3, y: 1)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(.leading, 16)
        .padding(.top, 15)
        .padding(.bottom, 13)
        // Clear of the house, which stands at 70% of the sky's width.
        .padding(.trailing, wide ? 112 : 128)
    }

    // MARK: Beside or under the sky

    private var details: some View {
        VStack(alignment: .leading, spacing: 10) {
            facts
            Text("Coming up")
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(.secondary)
                .textCase(.uppercase)
            let rows = TodayWidgetDates.upcoming(snapshot, at: date, limit: maxRows)
            if rows.isEmpty {
                Text("Nothing on the calendar at \(snapshot.placeLabel) for the next two weeks.")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            } else {
                VStack(alignment: .leading, spacing: 7) {
                    ForEach(rows) { row in
                        TodayWidgetDateRow(row: row)
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16)
        .padding(.top, 12)
        .padding(.bottom, 12)
    }

    /// High and low, sunrise and sunset, the air: whichever the snapshot has.
    private var facts: some View {
        HStack(alignment: .top, spacing: 8) {
            if let high = snapshot.weather?.highF, let low = snapshot.weather?.lowF {
                TodayWidgetFact(title: "High · Low", value: "\(Int(high.rounded()))° · \(Int(low.rounded()))°")
            }
            if let sun = sunTimes {
                TodayWidgetFact(title: "Sunrise · Sunset", value: sun)
            }
            if let air = snapshot.air {
                TodayWidgetFact(title: "Air", value: "\(air.aqi) · \(air.label)")
            }
        }
    }

    private var sunTimes: String? {
        guard let rise = SkyMoment.clockMinutes(snapshot.sun?.sunrise),
              let set = SkyMoment.clockMinutes(snapshot.sun?.sunset) else { return nil }
        return "\(SkyMoment.clockText(rise)) · \(SkyMoment.clockText(set))"
    }
}

/// The big sizes' background: the sky where the reading sits (the top part
/// of large, the left half of extra-large) and the plain widget background
/// under the facts and dates. A background, so tinted and clear home screens
/// drop it as they drop the small and medium widgets' sky.
struct TodayWidgetBigBackground: View {
    let snapshot: TodayWidgetSnapshot
    let date: Date
    let wide: Bool

    /// How much of the large widget's height is sky.
    static let skyShare: CGFloat = 0.46

    var body: some View {
        GeometryReader { proxy in
            if wide {
                HStack(spacing: 0) {
                    TodayWidgetSky(snapshot: snapshot, date: date).frame(width: proxy.size.width / 2)
                    Rectangle().fill(.background)
                }
            } else {
                VStack(spacing: 0) {
                    TodayWidgetSky(snapshot: snapshot, date: date).frame(height: proxy.size.height * Self.skyShare)
                    Rectangle().fill(.background)
                }
            }
        }
    }
}

private struct TodayWidgetFact: View {
    let title: String
    let value: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .font(.system(size: 10.5, weight: .semibold))
                .foregroundStyle(.secondary)
                .lineLimit(1)
            Text(value)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(.primary)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct TodayWidgetDateRow: View {
    let row: TodayWidgetDates.Row

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(row.day)
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(row.isToday ? Color.accentColor : .secondary)
                .frame(width: 74, alignment: .leading)
                .lineLimit(1)
            VStack(alignment: .leading, spacing: 1) {
                Text(row.title)
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                if row.unconfirmed {
                    Text("Unconfirmed")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 0)
        }
    }
}

/// The next dates at the address, worked out when the entry is drawn (the
/// day words are never stored), as the Today tab lists them.
enum TodayWidgetDates {
    struct Row: Identifiable, Equatable {
        let id: String
        let day: String
        let title: String
        let isToday: Bool
        /// A city pickup day the household hasn't made its own yet.
        let unconfirmed: Bool
    }

    private static let pickupKinds = ["garbage", "recycling", "yard_waste"]

    static func upcoming(
        _ snapshot: TodayWidgetSnapshot,
        at now: Date,
        limit: Int,
        calendar: Calendar = .autoupdatingCurrent
    ) -> [Row] {
        let today = SkyNote.dayKey(now, calendar: calendar)
        let parser = DateFormatter()
        parser.calendar = calendar
        parser.timeZone = calendar.timeZone
        parser.dateFormat = "yyyy-MM-dd"
        let start = parser.date(from: today)
        return snapshot.dates
            .filter { String($0.date.prefix(10)) >= today }
            .sorted { $0.date < $1.date }
            .prefix(limit)
            .enumerated()
            .map { index, item in
                let key = String(item.date.prefix(10))
                let days = parser.date(from: key).flatMap { date in
                    start.flatMap { calendar.dateComponents([.day], from: $0, to: date).day }
                }
                let day: String = switch days {
                case 0: "Today"
                case 1: "Tomorrow"
                default: parser.date(from: key)?.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day()) ?? key
                }
                return Row(
                    id: "\(index)-\(item.kind)-\(key)",
                    day: day,
                    title: item.title,
                    isToday: days == 0,
                    unconfirmed: pickupKinds.contains(item.kind) && item.scope != "home"
                )
            }
    }
}
