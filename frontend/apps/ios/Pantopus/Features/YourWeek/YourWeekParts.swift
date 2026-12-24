//
//  YourWeekParts.swift
//  Pantopus
//
//  "Your week"'s people and its days: what sends a message, one card at a time, and a day of the week across an iPad.
//

import SwiftUI

/// The things that send a message. While the house's jobs wait, a phone lists them; then each comes by itself, "1 more
/// after this". Where they stand beside the house, all their cards show.
struct YourWeekAsks: View {
    let asks: [YourWeek.Ask]
    let isSettled: Bool
    let onAnswer: (YourWeek.Ask, Bool) -> Void
    @Environment(\.wideColumnsSplit) private var isBeside
    /// Opened from the list before the house was settled.
    @State private var opened: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            TakenCareHeading(title: isSettled && !isBeside ? "Now, one at a time" : "Then, one at a time")
            if isBeside {
                VStack(spacing: 10) {
                    ForEach(asks) { ask in YourWeekAskCard(ask: ask) { onAnswer(ask, $0) } }
                }
            } else if let current = isSettled ? asks.first : asks.first(where: { $0.id == opened }) {
                YourWeekAskCard(ask: current) { onAnswer(current, $0) }
                if asks.count > 1 {
                    Text("\(asks.count - 1) more after this")
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .frame(maxWidth: .infinity)
                        .padding(.top, Spacing.s3)
                }
            } else {
                list
                Text("These send a message, so we ask you one at a time.")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 2)
                    .padding(.top, Spacing.s3)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("yourWeek.people")
    }

    private var list: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            ForEach(asks) { ask in
                if ask.id != asks.first?.id { TakenCareDivider() }
                Button { opened = ask.id } label: {
                    HStack(spacing: Spacing.s3) {
                        YourWeekPicture(ask: ask, size: 38)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(ask.shortTitle)
                                .scaledFont(16, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                            Text(ask.shortLine)
                                .scaledFont(14)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                            .accessibilityHidden(true)
                    }
                    .padding(.vertical, Spacing.s3)
                    .contentShape(Rectangle())
                    .pointerTextRowHover()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("yourWeek.ask")
            }
        }
    }
}

/// One of them, with the exact words and its two answers.
struct YourWeekAskCard: View {
    let ask: YourWeek.Ask
    let onAnswer: (Bool) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .top, spacing: 14) {
                    if !typeSize.isAccessibilitySize { YourWeekPicture(ask: ask, size: 46) }
                    VStack(alignment: .leading, spacing: 4) {
                        Text(ask.title)
                            .scaledFont(18, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                        Text(ask.line)
                            .scaledFont(15)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                let acts = [
                    NeedsYouActLabel(title: ask.yes, isMain: true) { onAnswer(true) },
                    NeedsYouActLabel(title: ask.no, isMain: false) { onAnswer(false) }
                ]
                NeedsYouActs(acts: acts)
            }
            .padding(.vertical, Spacing.s4)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("yourWeek.askCard")
    }
}

/// A picture, or the faces of the people it is about.
struct YourWeekPicture: View {
    let ask: YourWeek.Ask
    let size: CGFloat

    var body: some View {
        if ask.faces.isEmpty || size <= 40, let look = ask.look {
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .fill(look.background)
                .frame(width: size, height: size)
                .overlay(Icon(look.icon, size: size * 0.48, strokeWidth: 2.1, color: look.tint))
                .accessibilityHidden(true)
        } else {
            HStack(spacing: -size * 0.22) {
                ForEach(Array(ask.faces.prefix(size > 40 ? 2 : 1).enumerated()), id: \.offset) { _, face in
                    Circle()
                        .fill(face.background)
                        .frame(width: size, height: size)
                        .overlay(Text(face.initial).font(.system(size: size * 0.4, weight: .bold)).foregroundStyle(face.tint))
                        .overlay(Circle().strokeBorder(Theme.Color.appSurface, lineWidth: 2))
                }
            }
            .accessibilityHidden(true)
        }
    }
}

/// A day of the week, where seven stand side by side.
struct YourWeekDayColumn: View {
    let day: YourWeek.Day
    let jobs: [YourWeek.Job]
    let events: [YourWeek.Event]
    let ticked: Set<String>
    let canTick: Bool
    let onToggle: (YourWeek.Job) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .bottom) {
                VStack(alignment: .leading, spacing: 0) {
                    Text(day.name.uppercased())
                        .scaledFont(13, weight: .bold)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Text("\(day.number)")
                        .scaledFont(22, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                }
                Spacer(minLength: 0)
                if let weather = day.weather {
                    VStack(spacing: 2) {
                        Icon(weather.icon, size: 18, strokeWidth: 1.8, color: Theme.Color.appTextSecondary)
                        Text("\(weather.degrees)\u{00B0}")
                            .scaledFont(13, weight: .semibold)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(weather.spoken)
                }
            }
            .padding(.horizontal, Spacing.s1)
            .accessibilityElement(children: .combine)
            ForEach(jobs) { job in jobCard(job) }
            ForEach(events) { event in
                card(isOn: false) {
                    words(event.title, event.line)
                }
                .accessibilityElement(children: .combine)
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .topLeading)
    }

    private func jobCard(_ job: YourWeek.Job) -> some View {
        let isOn = ticked.contains(job.id)
        return Button { onToggle(job) } label: {
            card(isOn: isOn) {
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    YourWeekTick(isOn: isOn)
                    words(job.title, job.why)
                }
            }
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .disabled(!canTick)
        .accessibilityElement(children: .combine)
        .accessibilityValue(isOn ? "Ticked" : "Left out")
        .accessibilityIdentifier("yourWeek.job")
    }

    private func words(_ title: String, _ line: String) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(title)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            Text(line)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func card(isOn: Bool, @ViewBuilder content: () -> some View) -> some View {
        let shape = RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
        return content()
            .padding(13)
            .background(isOn ? Theme.Color.primary50 : Theme.Color.appSurface, in: shape)
            .overlay(shape.strokeBorder(isOn ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: isOn ? 2 : 1))
    }
}
