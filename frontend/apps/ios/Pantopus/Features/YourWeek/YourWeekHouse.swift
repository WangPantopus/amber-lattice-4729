//
//  YourWeekHouse.swift
//  Pantopus
//
//  "Your week"'s jobs for the house: already ticked, added with one button, and "3 added for the house" with Undo.
//

import SwiftUI

struct YourWeekHouse: View {
    let model: YourWeekModel
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            TakenCareHeading(title: model.week?.house?.title ?? "")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(model.listedRows) { row in
                    if row.id != model.listedRows.first?.id {
                        PlaceRowDivider().padding(.leading, typeSize.isAccessibilitySize ? 0 : 59)
                    }
                    YourWeekJobRow(row: row, day: model.week?.days.first { $0.date == row.date }, isTicked: model.ticked.contains(row.id)) {
                        model.toggle(row)
                    }
                }
                if model.added == nil, let words = model.alreadyThere {
                    YourWeekRefusal(words: words)
                        .padding(.vertical, Spacing.s3)
                }
                if !model.openRows.isEmpty {
                    YourWeekAdd(model: model)
                        .belowCrease()
                        .padding(.top, Spacing.s1)
                        .padding(.bottom, Spacing.s4)
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("yourWeek.house")
    }
}

/// A job: its day with the weather, its name, why, and its tick. One that is on the list already says so instead.
private struct YourWeekJobRow: View {
    let row: WeekDTO.Row
    let day: WeekDTO.Day?
    let isTicked: Bool
    let onToggle: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Why, or for one that can't be added any more: "Already on the list".
    private var line: String {
        row.isOpen ? row.reason : row.note ?? (row.state == "added" ? YourWeekSentences.added : row.reason)
    }

    var body: some View {
        if row.isOpen {
            Button(action: onToggle) { content }
                .buttonStyle(.plain)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(spoken)
                .accessibilityValue(isTicked ? "Ticked" : "Left out")
                .accessibilityAddTraits(isTicked ? [.isButton, .isSelected] : .isButton)
                .accessibilityIdentifier("yourWeek.job")
        } else {
            content
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(spoken)
                .accessibilityIdentifier("yourWeek.settledJob")
        }
    }

    private var spoken: String {
        let weather = row.high.map { high in ["\(high) degrees", day?.condition].compactMap(\.self).joined(separator: ", ") }
        return [row.label, row.title, line, weather].compactMap(\.self).joined(separator: ", ")
    }

    private var content: some View {
        HStack(spacing: Spacing.s3) {
            if !typeSize.isAccessibilitySize {
                VStack(spacing: 3) {
                    Text(row.label)
                        .scaledFont(13, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                    YourWeekWeather(condition: day?.condition, high: row.high)
                }
                .frame(width: 47)
            }
            VStack(alignment: .leading, spacing: 2) {
                if typeSize.isAccessibilitySize {
                    Text(row.label)
                        .scaledFont(13, weight: .bold)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Text(row.title)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(row.isOpen ? Theme.Color.appText : Theme.Color.appTextSecondary)
                Text(line)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            if row.isOpen {
                YourWeekTick(isOn: isTicked)
            } else {
                Icon(.check, size: 18, strokeWidth: 2.6, color: Theme.Color.success)
                    .frame(width: 28, height: 28)
            }
        }
        .padding(.vertical, 14)
        .contentShape(Rectangle())
        .pointerTextRowHover()
    }
}

/// "Add these 3", who will see them, and what the server said when it couldn't.
struct YourWeekAdd: View {
    let model: YourWeekModel
    /// Under seven days across: the words stand beside the button.
    var isWide = false

    var body: some View {
        let layout = isWide
            ? AnyLayout(HStackLayout(alignment: .center, spacing: Spacing.s4))
            : AnyLayout(VStackLayout(alignment: .center, spacing: 10))
        VStack(alignment: .leading, spacing: Spacing.s3) {
            layout {
                button.frame(maxWidth: isWide ? 240 : .infinity)
                if let words = model.week?.house?.seenBy {
                    Text(words)
                        .scaledFont(isWide ? 15 : 14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(isWide ? .leading : .center)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: isWide ? .leading : .center)
            // None could be added: there is no card above to say it on.
            if model.added == nil, let words = model.partly { YourWeekRefusal(words: words) }
            if let words = model.refused(.house) { YourWeekRefusal(words: words) }
            if model.unsure?.spot == .house { YourWeekUnsure(model: model) }
        }
    }

    private var button: some View {
        let isAdding = model.busy == "add"
        return DecisionButton(act: Decision.Act(
            id: "add",
            title: YourWeekSentences.add(model.ticked.count),
            isBusy: isAdding,
            isEnabled: !model.ticked.isEmpty && (isAdding || model.canSend)
        )) { model.add() }
            .disabled(model.ticked.isEmpty || !model.canSend)
    }
}

/// "3 added for the house", with Undo.
struct YourWeekAddedCard: View {
    let model: YourWeekModel
    let added: WeekDTO.Added
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                let layout = typeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2))
                    : AnyLayout(HStackLayout(spacing: 14))
                layout {
                    if !typeSize.isAccessibilitySize {
                        Circle()
                            .fill(Theme.Color.success)
                            .frame(width: 40, height: 40)
                            .overlay(Icon(.check, size: 20, strokeWidth: 2.6, color: Theme.Color.appSurface))
                            .accessibilityHidden(true)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(added.line ?? "")
                            .scaledFont(16, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                        if let words = added.seenLine {
                            Text(words)
                                .scaledFont(14)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityElement(children: .combine)
                    if added.canUndo { undo }
                }
                if let words = model.partly { YourWeekRefusal(words: words) }
                if let words = model.alreadyThere { YourWeekRefusal(words: words) }
                if model.unsure?.spot == .added { YourWeekUnsure(model: model) }
                if let words = model.refused(.added) { YourWeekRefusal(words: words) }
            }
            .padding(.vertical, Spacing.s4)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("yourWeek.added")
    }

    private var undo: some View {
        let isUndoing = model.busy == "undo"
        return Button { model.undo() } label: {
            Text(YourWeekSentences.undo)
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryInk)
                .opacity(isUndoing ? 0 : 1)
                .overlay { if isUndoing { ProgressView().controlSize(.small) } }
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .disabled(!model.canSend)
        .opacity(isUndoing || model.canSend ? 1 : 0.45)
        .accessibilityIdentifier("yourWeek.undo")
    }
}

/// A job's tick.
struct YourWeekTick: View {
    let isOn: Bool

    var body: some View {
        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
            .fill(isOn ? Theme.Color.primarySolid : Theme.Color.appSurface)
            .overlay {
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .strokeBorder(isOn ? Color.clear : Theme.Color.appBorderStrong, lineWidth: 2)
            }
            .overlay { if isOn { Icon(.check, size: 17, strokeWidth: 3, color: Theme.Color.appTextInverse) } }
            .frame(width: 28, height: 28)
            .accessibilityHidden(true)
    }
}

/// A day's weather: its picture and its high, or a dash while there is no forecast.
struct YourWeekWeather: View {
    let condition: String?
    let high: Int?

    var body: some View {
        if let icon = Self.icon(condition) {
            Icon(icon, size: 18, strokeWidth: 1.8, color: Theme.Color.appTextSecondary)
        }
        Text(high.map { "\($0)\u{00B0}" } ?? "\u{2013}")
            .scaledFont(13, weight: .semibold)
            .foregroundStyle(Theme.Color.appTextSecondary)
    }

    /// The forecast's words, "Slight Rain", as a picture.
    static func icon(_ condition: String?) -> PantopusIcon? {
        guard let said = condition?.lowercased(), !said.isEmpty else { return nil }
        let pictures: [(words: [String], icon: PantopusIcon)] = [
            (["thunder", "storm"], .cloudLightning),
            (["snow", "sleet", "ice", "flurr"], .cloudSnow),
            (["rain", "drizzle", "shower"], .cloudRain),
            (["fog", "mist", "haz"], .cloudFog),
            (["wind", "breez"], .wind),
            (["partly", "mostly sunny", "mostly clear"], .cloudSun),
            (["cloud", "overcast"], .cloud)
        ]
        return pictures.first { picture in picture.words.contains { said.contains($0) } }?.icon ?? .sun
    }
}
