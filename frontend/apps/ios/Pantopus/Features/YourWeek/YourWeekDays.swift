//
//  YourWeekDays.swift
//  Pantopus
//
//  "Your week"'s days: seven side by side on a wide iPad, with the ideas for the house among what is on each day already;
//  and a quiet week's days as a list.
//

import SwiftUI

/// A day of the week, where seven stand side by side.
struct YourWeekDayColumn: View {
    let day: WeekDTO.Day
    let model: YourWeekModel
    let onOpen: (String) -> Void

    /// One that is on the list already is there as the household's own task.
    private var rows: [WeekDTO.Row] {
        model.rows.filter { row in
            row.date == day.date && (row.isOpen || !day.has.contains { $0.title == row.title })
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            header
            ForEach(rows) { row in
                if row.isOpen {
                    job(row)
                } else {
                    card { words(row.title, row.note ?? (row.state == "added" ? YourWeekSentences.added : row.reason)) }
                        .accessibilityElement(children: .combine)
                }
            }
            ForEach(Array(day.has.enumerated()), id: \.offset) { _, thing in
                if let link = thing.link {
                    Button { onOpen(link) } label: {
                        card { words(thing.title, thing.line) }
                            .contentShape(Rectangle())
                            .pointerCardHover(cornerRadius: Radii.xl)
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("yourWeek.thing")
                } else {
                    card { words(thing.title, thing.line) }
                        .accessibilityElement(children: .combine)
                }
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .topLeading)
    }

    private var header: some View {
        HStack(alignment: .bottom) {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                Text(day.label.uppercased())
                    .scaledFont(13, weight: .bold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Text(day.number)
                    .scaledFont(22, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
            }
            Spacer(minLength: 0)
            if let icon = YourWeekWeather.icon(day.condition), let high = day.high {
                VStack(spacing: 2) {
                    Icon(icon, size: 18, strokeWidth: 1.8, color: Theme.Color.appTextSecondary)
                    Text("\(high)\u{00B0}")
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
        }
        .padding(.horizontal, Spacing.s1)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([day.label, day.number, day.weather].compactMap(\.self).joined(separator: ", "))
        .accessibilityAddTraits(.isHeader)
    }

    private func job(_ row: WeekDTO.Row) -> some View {
        let isOn = model.ticked.contains(row.id)
        return Button { model.toggle(row) } label: {
            card(isOn: isOn) {
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    YourWeekTick(isOn: isOn)
                    words(row.title, row.reason)
                }
            }
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityValue(isOn ? "Ticked" : "Left out")
        .accessibilityAddTraits(isOn ? .isSelected : [])
        .accessibilityIdentifier("yourWeek.job")
    }

    private func words(_ title: String, _ line: String?) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(title)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            if let line {
                Text(line)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func card(isOn: Bool = false, @ViewBuilder content: () -> some View) -> some View {
        let shape = RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
        return content()
            .padding(13)
            .background(isOn ? Theme.Color.primary50 : Theme.Color.appSurface, in: shape)
            .overlay(shape.strokeBorder(isOn ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: isOn ? 2 : 1))
    }
}

/// The seven days as rows: a quiet week still says what is on them.
struct YourWeekDayList: View {
    let days: [WeekDTO.Day]
    let onOpen: (String) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            ForEach(days) { day in
                if day.id != days.first?.id { PlaceRowDivider().padding(.leading, typeSize.isAccessibilitySize ? 0 : 59) }
                row(day)
            }
        }
        .padding(.top, Spacing.s4)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("yourWeek.days")
    }

    @ViewBuilder
    private func row(_ day: WeekDTO.Day) -> some View {
        if day.has.count == 1, let link = day.has.first?.link {
            Button { onOpen(link) } label: { content(day, opens: true) }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("yourWeek.thing")
        } else {
            content(day, opens: false)
                .accessibilityElement(children: .combine)
        }
    }

    private func content(_ day: WeekDTO.Day, opens: Bool) -> some View {
        let titles = day.has.map(\.title).joined(separator: ", ")
        let line = [day.has.count == 1 ? day.has.first?.line : nil, day.weather].compactMap(\.self).joined(separator: " \u{00B7} ")
        return HStack(spacing: Spacing.s3) {
            VStack(spacing: 1) {
                Text(day.label)
                    .scaledFont(13, weight: .bold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Text(day.number)
                    .scaledFont(18, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
            }
            .frame(minWidth: 47)
            VStack(alignment: .leading, spacing: 2) {
                if !titles.isEmpty {
                    Text(titles)
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                }
                if !line.isEmpty || titles.isEmpty {
                    Text(line.isEmpty ? YourWeekSentences.noForecast : line)
                        .scaledFont(titles.isEmpty ? 15 : 14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            if opens {
                Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                    .accessibilityHidden(true)
            }
        }
        .padding(.vertical, Spacing.s3)
        .frame(minHeight: 48)
        .contentShape(Rectangle())
    }
}

private extension WeekDTO.Day {
    /// "3", from its date.
    var number: String {
        date.split(separator: "-").last.flatMap { Int($0) }.map(String.init) ?? ""
    }

    /// "59°, Partly Cloudy".
    var weather: String? {
        let parts = [high.map { "\($0)\u{00B0}" }, condition].compactMap(\.self)
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }
}
