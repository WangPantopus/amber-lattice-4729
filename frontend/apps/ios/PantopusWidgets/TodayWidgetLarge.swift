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

/// The big sizes' layout. `TodayWidgetView` draws it for `.systemLarge` and
/// `.systemExtraLarge` while there is a fresh snapshot; without one the big
/// sizes show a larger prompt over the whole sky.
struct TodayWidgetBig: View {
    let snapshot: TodayWidgetSnapshot
    let date: Date
    let wide: Bool

    /// The most dates either size lists; how many show is what fits the widget's height on this iPad.
    private static let maxRows = 10

    /// Extra-large has the room for slightly larger type beside the sky.
    private var type: CGFloat {
        wide ? 1.1 : 1
    }

    var body: some View {
        let line = TodayWidgetLine.pick(snapshot, at: date, calendar: TodayWidgetDates.calendar)
        if wide {
            HStack(spacing: 0) {
                reading(line).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                details.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        } else {
            GeometryReader { proxy in
                VStack(spacing: 0) {
                    reading(line).frame(height: TodayWidgetBigBackground.skyHeight(in: proxy.size.height))
                    details.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                }
            }
        }
    }

    // MARK: Over the sky

    /// The reading over the sky, left of the house, as on the medium widget.
    private func reading(_ line: TodayWidgetLine) -> some View {
        TodayWidgetClearOfHouse {
            ViewThatFits(in: .vertical) {
                reading(line, compact: false)
                reading(line, compact: true)
            }
        }
    }

    private func reading(_ line: TodayWidgetLine, compact: Bool) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(line.headline)
                .font(.system(size: compact ? 15 : 18, weight: .bold))
                .lineLimit(2)
                .minimumScaleFactor(0.85)
            if let caption = line.caption {
                Text(caption)
                    .font(.system(size: 13, weight: .semibold))
                    .opacity(0.88)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            Spacer(minLength: 4)
            // The bottom lines stand beside the house, so they stop short of its roof too.
            Group {
                if let weather = snapshot.weather {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text("\(Int(weather.tempF.rounded()))°").font(.system(size: compact ? 28 : 40, weight: .light))
                        Text(weather.label).font(.system(size: 14, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.75)
                    }
                }
                Text(snapshot.placeLabel).font(.system(size: 12, weight: .medium)).opacity(0.8).lineLimit(1)
            }
            .padding(.trailing, 18)
        }
    }

    // MARK: Beside or under the sky

    private var details: some View {
        VStack(alignment: .leading, spacing: 0) {
            facts
            Text("Coming up")
                .font(.system(size: 12 * type, weight: .bold))
                .foregroundStyle(.secondary)
                .textCase(.uppercase)
                .padding(.top, 10)
                .padding(.bottom, 3)
            let rows = TodayWidgetDates.upcoming(snapshot, at: date, limit: Self.maxRows)
            if rows.isEmpty {
                Text("Nothing on the calendar at \(snapshot.placeLabel) for the next two weeks.")
                    .font(.system(size: 13 * type, weight: .medium))
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
                    .padding(.top, 3)
                Spacer(minLength: 0)
            } else {
                // As many dates as fit under the facts, each title in full where it can be.
                WidgetFittingRows(
                    items: rows,
                    gaps: 6...16,
                    height: { row, width in TodayWidgetDateRow(row: row, type: type).height(width: width) },
                    row: { row, gap in TodayWidgetDateRow(row: row, type: type).padding(.vertical, gap / 2) }
                )
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 10)
        .padding(.bottom, 8)
    }

    /// High and low, sunrise and sunset, the air: whichever the snapshot has. In one row when all three fit at full
    /// size; else the air ("151 · Unhealthy for Sensitive Groups") gets a row of its own; else one fact a row.
    private var facts: some View {
        ViewThatFits(in: .horizontal) {
            ForEach([18, 10], id: \.self) { spacing in
                HStack(alignment: .top, spacing: spacing) {
                    weatherFacts
                    airFact
                }
            }
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .top, spacing: 18) { weatherFacts }
                airFact
            }
            VStack(alignment: .leading, spacing: 8) {
                weatherFacts
                airFact
            }
        }
    }

    @ViewBuilder private var weatherFacts: some View {
        if let high = snapshot.weather?.highF, let low = snapshot.weather?.lowF {
            TodayWidgetFact(title: "High · Low", value: "\(Int(high.rounded()))° · \(Int(low.rounded()))°", type: type)
        }
        if let sun = sunTimes {
            TodayWidgetFact(title: "Sunrise · Sunset", value: sun, type: type)
        }
    }

    @ViewBuilder private var airFact: some View {
        if let air = snapshot.air {
            TodayWidgetFact(title: "Air", value: "\(air.aqi) · \(air.label)", type: type)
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

    /// How much of the large widget's height is sky: the medium widget's sky at least, so the reading fits over it on
    /// an iPad mini, and no more than it needs on a larger iPad, where the dates get the room.
    static func skyHeight(in height: CGFloat) -> CGFloat {
        max(140, height * 0.42)
    }

    var body: some View {
        GeometryReader { proxy in
            if wide {
                HStack(spacing: 0) {
                    TodayWidgetSky(snapshot: snapshot, date: date).frame(width: proxy.size.width / 2)
                    Rectangle().fill(.background)
                }
            } else {
                VStack(spacing: 0) {
                    TodayWidgetSky(snapshot: snapshot, date: date).frame(height: Self.skyHeight(in: proxy.size.height))
                    Rectangle().fill(.background)
                }
            }
        }
    }
}

private struct TodayWidgetFact: View {
    let title: String
    let value: String
    let type: CGFloat

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .font(.system(size: 10.5 * type, weight: .semibold))
                .foregroundStyle(.secondary)
                .lineLimit(1)
            Text(value)
                .font(.system(size: 13 * type, weight: .semibold))
                .foregroundStyle(.primary)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .accessibilityElement(children: .combine)
    }
}

private struct TodayWidgetDateRow: View {
    let row: TodayWidgetDates.Row
    let type: CGFloat

    /// After a city pickup day the household hasn't made its own yet.
    private static let unconfirmed = " · Unconfirmed"

    /// The title's lines: a long one takes two.
    func height(width: CGFloat) -> CGFloat {
        let words: [(String, UIFont.Weight)] = [(row.title, .semibold)] + (row.unconfirmed ? [(Self.unconfirmed, .medium)] : [])
        return WidgetText.height(words, size: 13.5 * type, width: width - 78 * type - 10, maxLines: 2)
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            // A day's name once, beside the first of its dates.
            Text(row.startsDay ? row.day : "")
                .font(.system(size: 12 * type, weight: .bold))
                // The app's primary600 (the extension has no accent colour of its own).
                .foregroundStyle(row.isToday ? GigWidgetPalette.brand : .secondary)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .frame(width: 78 * type, alignment: .leading)
            title
                .font(.system(size: 13.5 * type, weight: .semibold))
                .foregroundStyle(.primary)
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([row.day, row.title, row.unconfirmed ? "Unconfirmed" : nil].compactMap { $0 }.joined(separator: ", "))
    }

    private var title: Text {
        guard row.unconfirmed else { return Text(row.title) }
        return Text(row.title) + Text(Self.unconfirmed).fontWeight(.medium).foregroundStyle(.secondary)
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
        /// The first date listed for its day.
        let startsDay: Bool
        /// A city pickup day the household hasn't made its own yet.
        let unconfirmed: Bool
    }

    /// The server's dates are Gregorian "yyyy-MM-dd" whatever calendar the iPad shows (Buddhist, Japanese, …), so
    /// they are read and compared in the Gregorian calendar, in the iPad's time zone; the day words are then written
    /// in the iPad's own calendar and language.
    static var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .autoupdatingCurrent
        return calendar
    }

    private static let parser: DateFormatter = {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.calendar = calendar
        format.timeZone = .autoupdatingCurrent
        format.dateFormat = "yyyy-MM-dd"
        return format
    }()

    static func upcoming(_ snapshot: TodayWidgetSnapshot, at now: Date, limit: Int) -> [Row] {
        let calendar = Self.calendar
        let today = SkyNote.dayKey(now, calendar: calendar)
        let tomorrow = SkyNote.dayKey(calendar.date(byAdding: .day, value: 1, to: now) ?? now, calendar: calendar)
        var previous: String?
        return snapshot.dates
            .filter { String($0.date.prefix(10)) >= today }
            .sorted { $0.date < $1.date }
            .prefix(limit)
            .enumerated()
            .map { index, item in
                let key = String(item.date.prefix(10))
                defer { previous = key }
                let day: String = switch key {
                case today: "Today"
                case tomorrow: "Tomorrow"
                default: parser.date(from: key)?.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day()) ?? key
                }
                return Row(
                    id: "\(index)-\(item.kind)-\(key)",
                    day: day,
                    title: item.title,
                    isToday: key == today,
                    startsDay: key != previous,
                    unconfirmed: TodayWidgetLine.pickupKinds.contains(item.kind) && item.scope != "home"
                )
            }
    }
}

/// Over the sky, clear of the house, which stands at 70% of the sky's width: the medium widget's 128 pt, kept in
/// proportion on every big size.
struct TodayWidgetClearOfHouse<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        GeometryReader { proxy in
            content()
                .foregroundStyle(SkyPalette.white.color)
                .shadow(color: SkyPalette.black.color(opacity: 0.35), radius: 3, y: 1)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .padding(.leading, 16)
                .padding(.top, 15)
                .padding(.bottom, 13)
                .padding(.trailing, proxy.size.width * 0.3 + 14)
        }
    }
}
