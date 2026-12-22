//
//  TodayWidgetLarge.swift
//  PantopusWidgets
//
//  "Today at your address" in the large and extra-large sizes (iPad home
//  screens only, `PantopusWidgetSizes`): the same sky and one useful line as
//  the medium widget, with the room used for more of the day: the high and
//  low, sunrise and sunset, the air, the hours ahead, and the next dates at
//  the address as a list. Large stacks the sky over the list and has the
//  hours only where all the dates still fit under them; extra-large puts
//  sky and list side by side. Where few dates are coming up, the days ahead
//  take the room they leave. Same snapshot, same tap
//  (`pantopus://today?src=widget`).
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
    private static let margin: CGFloat = 16

    /// Extra-large has the room for slightly larger type beside the sky.
    private var type: CGFloat {
        wide ? 1.1 : 1
    }

    var body: some View {
        let line = TodayWidgetLine.pick(snapshot, at: date, calendar: TodayWidgetDates.calendar, marksUnconfirmed: true)
        if wide {
            HStack(spacing: 0) {
                reading(line).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                GeometryReader { details(line, width: $0.size.width) }
            }
        } else {
            GeometryReader { proxy in
                VStack(spacing: 0) {
                    reading(line).frame(height: TodayWidgetBigBackground.skyHeight(in: proxy.size.height))
                    details(line, width: proxy.size.width)
                }
            }
        }
    }

    // MARK: Over the sky

    /// The reading over the sky, left of the house, as on the medium widget.
    private func reading(_ line: TodayWidgetLine) -> some View {
        // Large has no room to spare over its sky.
        TodayWidgetClearOfHouse(bottom: wide ? 13 : 9) {
            ViewThatFits(in: .vertical) {
                reading(line, compact: false, source: snapshot.weather?.source)
                reading(line, compact: true, source: snapshot.weather?.source)
                reading(line, compact: true, source: nil)
            }
        }
    }

    /// `source`: whose weather it is, on a line of its own.
    private func reading(_ line: TodayWidgetLine, compact: Bool, source: String?) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(line.headline)
                .font(.system(size: compact ? 15 : 18, weight: .bold))
                .lineLimit(3)
                .minimumScaleFactor(0.85)
            if let caption = line.caption {
                Text(caption)
                    .font(.system(size: 13, weight: .semibold))
                    .opacity(0.88)
                    .lineLimit(2)
                    .minimumScaleFactor(0.8)
                    .padding(.top, 2)
            }
            Spacer(minLength: 0)
            // The bottom lines stand beside the house, so they stop short of its roof too; the last, of the bins at its curb.
            if let weather = snapshot.weather {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text("\(Int(weather.tempF.rounded()))°").font(.system(size: compact ? 28 : 40, weight: .light))
                    Text(weather.label).font(.system(size: 14, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.75)
                }
                .padding(.trailing, 18)
            }
            Text(snapshot.placeLabel)
                .font(.system(size: 12, weight: .medium))
                .opacity(0.8)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .padding(.trailing, source == nil ? curb : 18)
            if let source {
                Text(source)
                    .font(.system(size: 11))
                    .opacity(0.8)
                    .lineLimit(1)
                    .minimumScaleFactor(0.9)
                    .padding(.trailing, curb)
            }
        }
    }

    /// What the last line leaves free: the roof's room, or that of the bins at the curb, each 9 pt wide (`TodaySkyGround`).
    private var curb: CGFloat {
        let bins = TodayWidgetSky.bins(snapshot, at: date, calendar: TodayWidgetDates.calendar)?.bins.count ?? 0
        return bins == 0 ? 18 : CGFloat(bins) * 9 + 12
    }

    // MARK: Beside or under the sky

    /// `width`: how wide this side is.
    private func details(_ line: TodayWidgetLine, width: CGFloat) -> some View {
        let room = width - 2 * Self.margin
        let facts = facts(air: line.namesAir ? nil : snapshot.air)
        let hours = TodayWidgetHours.ahead(snapshot, at: date, width: room)
        let days = TodayWidgetDays.ahead(snapshot, at: date)
        // The list goes on after the dates the sky names, and says them again only where nothing else would stand here.
        let next = TodayWidgetDates.upcoming(snapshot, at: date, limit: Self.maxRows, after: line.dates)
        let repeats = next.isEmpty && hours.isEmpty && days.isEmpty
        let rows = repeats ? TodayWidgetDates.upcoming(snapshot, at: date, limit: Self.maxRows) : next
        let whole = dates(rows).wholeHeight(width: room)
        let roomy = dates(rows).wholeHeight(width: room, gap: 10)
        // The days ahead take only what every date leaves. Extra-large has the room for the hours; large only while no date
        // has to make way for them. Both come before words about dates to come.
        return ViewThatFits(in: .vertical) {
            if !hours.isEmpty, !days.isEmpty {
                details(facts, hours: hours, days: days, dates: rows, height: roomy...roomy)
                if rows.isEmpty { details(facts, hours: hours, days: days, dates: rows, explains: false) }
            }
            if !hours.isEmpty {
                details(facts, hours: hours, dates: rows, height: (wide ? 0 : whole)...(.infinity))
                if rows.isEmpty { details(facts, hours: hours, dates: rows, explains: false) }
            }
            if !days.isEmpty { details(facts, days: days, dates: rows, height: roomy...roomy) }
            details(facts, dates: rows)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    /// `height`: what the list of dates may take. `explains`: says what will stand there while there are none at all.
    private func details(
        _ facts: some View,
        hours: [TodayWidgetSnapshot.Hour] = [],
        days: [TodayWidgetSnapshot.Day] = [],
        dates rows: [TodayWidgetDates.Row],
        height: ClosedRange<CGFloat> = 0...(.infinity),
        explains: Bool = true
    ) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            // Its full height first: squeezed by the dates below, the values would shrink.
            facts.fixedSize(horizontal: false, vertical: true)
            if !hours.isEmpty {
                TodayWidgetHours(hours: hours, sun: snapshot.sun, type: type)
                    .padding(.top, 12)
                    .padding(.bottom, 2)
            }
            if !days.isEmpty {
                self.days(days)
                    .frame(minHeight: self.days(Array(days.prefix(1))).wholeHeight(width: 0))
                    .padding(.top, 4)
            }
            if !rows.isEmpty {
                comingUp
                dates(rows).frame(minHeight: height.lowerBound, maxHeight: height.upperBound)
            } else if explains, hasNoDates {
                comingUp
                // Never "nothing on the calendar": a calendar that couldn't be read, or an address with no Home yet, has no
                // dates here either.
                Text("Pickup days and other dates for \(snapshot.placeLabel) show here.")
                    .font(.system(size: 13 * type, weight: .medium))
                    .foregroundStyle(WidgetInk.secondary)
                    .lineLimit(4)
                    .padding(.top, 3)
            }
        }
        .padding(.horizontal, Self.margin)
        .padding(.top, 10)
        .padding(.bottom, 8)
    }

    private var comingUp: some View {
        Text("Coming up")
            .font(.system(size: 12 * type, weight: .bold))
            .foregroundStyle(WidgetInk.secondary)
            .textCase(.uppercase)
            .padding(.top, 10)
            .padding(.bottom, 3)
    }

    /// Not even one that the sky names.
    private var hasNoDates: Bool {
        TodayWidgetDates.upcoming(snapshot, at: date, limit: 1).isEmpty
    }

    /// As many dates as fit under the facts, each title in full where it can be.
    private func dates(_ rows: [TodayWidgetDates.Row]) -> WidgetFittingRows<TodayWidgetDates.Row, some View> {
        WidgetFittingRows(
            items: rows,
            gaps: 6...16,
            height: { row, width in TodayWidgetDateRow(row: row, type: type).height(width: width) },
            row: { row, gap, isWhole in
                TodayWidgetDateRow(row: row, type: type, isWhole: isWhole).padding(.vertical, gap / 2)
            }
        )
    }

    /// As many of the days ahead as fit.
    private func days(_ days: [TodayWidgetSnapshot.Day]) -> WidgetFittingRows<TodayWidgetSnapshot.Day, some View> {
        let height = TodayWidgetDayRow.height(type: type)
        return WidgetFittingRows(
            items: days,
            gaps: 6...16,
            height: { _, _ in height },
            row: { day, gap, _ in TodayWidgetDayRow(day: day, date: date, type: type).padding(.vertical, gap / 2) }
        )
    }

    /// High and low, sunrise and sunset, the air: whichever there is. In one row when all three fit at full
    /// size, the air in its word alone if need be ("Moderate" on an iPad mini, where each row costs a date); else the air
    /// ("142 · Unhealthy for Sensitive Groups") gets a row of its own; else one fact a row.
    private func facts(air: TodayWidgetSnapshot.Air?) -> some View {
        ViewThatFits(in: .horizontal) {
            ForEach([18, 10] as [CGFloat], id: \.self) { spacing in
                HStack(alignment: .top, spacing: spacing) {
                    weatherFacts
                    airFact(air)
                }
            }
            HStack(alignment: .top, spacing: 10) {
                weatherFacts
                airFact(air, wordOnly: true)
            }
            VStack(alignment: .leading, spacing: 5) {
                HStack(alignment: .top, spacing: 18) { weatherFacts }
                airFact(air)
            }
            VStack(alignment: .leading, spacing: 5) {
                weatherFacts
                airFact(air)
            }
        }
    }

    @ViewBuilder private var weatherFacts: some View {
        if let (high, low) = TodayWidgetDays.range(snapshot, at: date) {
            TodayWidgetFact(title: "High · Low", value: "\(high)° · \(low)°", spoken: "High \(high)°, low \(low)°", type: type)
        }
        if let (rise, set) = sunTimes {
            TodayWidgetFact(title: "Sunrise · Sunset", value: "\(rise) · \(set)", spoken: "Sunrise \(rise), sunset \(set)", type: type)
        }
    }

    @ViewBuilder
    private func airFact(_ air: TodayWidgetSnapshot.Air?, wordOnly: Bool = false) -> some View {
        if let air {
            TodayWidgetFact(
                title: "Air quality",
                value: wordOnly ? air.label : "\(air.aqi) · \(air.label)",
                spoken: "Air quality \(air.aqi), \(air.label)",
                type: type
            )
        }
    }

    private var sunTimes: (rise: String, set: String)? {
        guard let rise = SkyMoment.clockMinutes(snapshot.sun?.sunrise),
              let set = SkyMoment.clockMinutes(snapshot.sun?.sunset) else { return nil }
        return (SkyMoment.clockText(rise), SkyMoment.clockText(set))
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
                    sky.frame(width: proxy.size.width / 2)
                    Rectangle().fill(.background)
                }
            } else {
                VStack(spacing: 0) {
                    sky.frame(height: Self.skyHeight(in: proxy.size.height))
                    Rectangle().fill(.background)
                }
            }
        }
    }

    /// Its bins read the dates in the calendar the list does.
    private var sky: some View {
        TodayWidgetSky(snapshot: snapshot, date: date, calendar: TodayWidgetDates.calendar)
    }
}

private struct TodayWidgetFact: View {
    let title: String
    let value: String
    /// Title and value as VoiceOver says them, in the Today tab's words.
    let spoken: String
    let type: CGFloat

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .font(.system(size: 11 * type, weight: .semibold))
                .foregroundStyle(WidgetInk.secondary)
                .lineLimit(1)
            Text(value)
                .font(.system(size: 13 * type, weight: .semibold))
                .foregroundStyle(.primary)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
    }
}

private struct TodayWidgetDateRow: View {
    let row: TodayWidgetDates.Row
    let type: CGFloat
    /// It gets the height it asked for (`WidgetFittingRows`); else its title shortens to the lines there is room for.
    var isWhole = true

    /// After a date not confirmed for the address. It wraps whole, the dot with its word.
    private static let unconfirmed = " ·\u{00A0}Unconfirmed"
    /// Room for the longest there are ("Property tax due — in full, or the first of four installments" on an iPad mini).
    private static let titleLines = 3

    /// The title's lines: a long one takes two or three.
    func height(width: CGFloat) -> CGFloat {
        let words: [(String, UIFont.Weight)] = [(name, .semibold)] + (row.unconfirmed ? [(Self.unconfirmed, .medium)] : [])
        return WidgetText.height(words, size: 13.5 * type, width: width - 78 * type - 10, maxLines: Self.titleLines)
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            // A day's name once, beside the first of its dates.
            Text(row.startsDay ? row.day : "")
                .font(.system(size: 12 * type, weight: .bold))
                .foregroundStyle(row.isToday ? WidgetInk.info : .secondary)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .frame(width: 78 * type, alignment: .leading)
            title
                .font(.system(size: 13.5 * type, weight: .semibold))
                .foregroundStyle(.primary)
                .lineLimit(Self.titleLines)
                .fixedSize(horizontal: false, vertical: isWhole)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([row.day, row.title, row.unconfirmed ? "Unconfirmed" : nil].compactMap { $0 }.joined(separator: ", "))
    }

    private var title: Text {
        guard row.unconfirmed else { return Text(name) }
        // A title that shortens would cut the mark off its end, so there it comes first.
        guard isWhole else { return mark("Unconfirmed\u{00A0}· ") + Text(name) }
        return Text(name) + mark(Self.unconfirmed)
    }

    /// The title, a short last word held to the one before it ("December 28"), so it never stands on a line of its own.
    private var name: String {
        guard let space = row.title.lastIndex(of: " "), row.title[space...].count <= 4 else { return row.title }
        return row.title.replacingCharacters(in: space...space, with: "\u{00A0}")
    }

    private func mark(_ words: String) -> Text {
        Text(words).fontWeight(.medium).foregroundStyle(WidgetInk.secondary)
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

    /// "Tomorrow", then the weekday alone ("Fri"): a day of the forecast.
    static func weekday(_ key: String, at now: Date) -> String {
        let tomorrow = SkyNote.dayKey(calendar.date(byAdding: .day, value: 1, to: now) ?? now, calendar: calendar)
        return key == tomorrow ? "Tomorrow" : parser.date(from: key)?.formatted(.dateTime.weekday(.abbreviated)) ?? key
    }

    /// `named`: dates already said above the list, which it leaves out.
    static func upcoming(
        _ snapshot: TodayWidgetSnapshot,
        at now: Date,
        limit: Int,
        after named: [TodayWidgetSnapshot.DateItem] = []
    ) -> [Row] {
        let calendar = Self.calendar
        let today = SkyNote.dayKey(now, calendar: calendar)
        let tomorrow = SkyNote.dayKey(calendar.date(byAdding: .day, value: 1, to: now) ?? now, calendar: calendar)
        var previous: String?
        return snapshot.dates
            .filter { String($0.date.prefix(10)) >= today && !named.contains($0) }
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
                    unconfirmed: item.isUnconfirmed
                )
            }
    }
}

/// Over the sky, clear of the house, which stands at 70% of the sky's width: the medium widget's 128 pt, kept in
/// proportion on every big size.
struct TodayWidgetClearOfHouse<Content: View>: View {
    var bottom: CGFloat = 13
    @ViewBuilder let content: () -> Content
    /// A tinted or clear home screen draws no sky and paints every colour white, the shadow too: none there.
    @Environment(\.widgetRenderingMode) private var renderingMode

    var body: some View {
        GeometryReader { proxy in
            content()
                .foregroundStyle(SkyPalette.white.color)
                .shadow(color: SkyPalette.black.color(opacity: renderingMode == .fullColor ? 0.35 : 0), radius: 3, y: 1)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .padding(.leading, 16)
                .padding(.top, 15)
                .padding(.bottom, bottom)
                .padding(.trailing, proxy.size.width * 0.3 + 14)
        }
    }
}
