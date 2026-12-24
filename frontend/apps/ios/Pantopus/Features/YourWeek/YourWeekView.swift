//
//  YourWeekView.swift
//  Pantopus
//
//  "Your week", ready on Sunday. A phone: the house's jobs, then what sends a message, one after the other. Two columns
//  where they fit (the open Duo, an iPad): the house on the left, people on the right. An iPad wide enough: the week as
//  seven days across, with what is on each day already.
//

import SwiftUI

struct YourWeekView: View {
    let week: YourWeek
    let onBack: () -> Void
    let onTap: (YourWeekTap) -> Void
    /// The jobs left ticked.
    @State private var ticked: Set<String>
    /// The jobs were added: how many.
    @State private var added: Int?
    /// The asks answered already.
    @State private var answered: Set<String> = []
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var typeSize

    /// The narrowest page that holds seven days across with a word on a line.
    private static let sevenDays: CGFloat = 980

    init(week: YourWeek, added: Int? = nil, onBack: @escaping () -> Void, onTap: @escaping (YourWeekTap) -> Void) {
        self.week = week
        self.onBack = onBack
        self.onTap = onTap
        _ticked = State(initialValue: Set(week.jobs.map(\.id)))
        _added = State(initialValue: added)
    }

    private var isSevenAcross: Bool {
        WideLayout.isBigScreen && width >= Self.sevenDays && !typeSize.isAccessibilitySize
    }

    private var asks: [YourWeek.Ask] {
        week.asks.filter { !answered.contains($0.id) }
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            TakenCareTopBar(title: "Your week", subtitle: week.dates, onBack: onBack)
            ScrollView {
                Group {
                    if isSevenAcross { across } else { columns }
                }
                .wideColumnsMargins(Spacing.s4)
                .padding(.bottom, Spacing.s10)
            }
            .wideColumnsScreen()
        }
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("yourWeek.screen")
    }

    // MARK: One column, or the house beside people

    private var columns: some View {
        WideColumns {
            house
                .placeColumn(.leading, order: 0)
            people
                .placeColumn(.trailing, order: 1)
        }
    }

    @ViewBuilder private var house: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let added {
                addedCard(added)
                    .padding(.top, Spacing.s1)
            } else if !week.jobs.isEmpty {
                TakenCareHeading(title: "For the house")
                PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                    ForEach(week.jobs) { job in
                        if job.id != week.jobs.first?.id { PlaceRowDivider().padding(.leading, typeSize.isAccessibilitySize ? 0 : 59) }
                        jobRow(job)
                    }
                    addButton
                    if let words = week.whoSees {
                        Text(words)
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .multilineTextAlignment(.center)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity)
                            .padding(.top, 10)
                    }
                    Color.clear.frame(height: Spacing.s4)
                }
            }
        }
    }

    private func jobRow(_ job: YourWeek.Job) -> some View {
        let isTicked = ticked.contains(job.id)
        let day = week.days.indices.contains(job.day) ? week.days[job.day] : nil
        return Button { toggle(job) } label: {
            HStack(spacing: Spacing.s3) {
                if let day, !typeSize.isAccessibilitySize {
                    VStack(spacing: 3) {
                        Text(day.name)
                            .scaledFont(13, weight: .bold)
                            .foregroundStyle(Theme.Color.appText)
                        if let weather = day.weather {
                            Icon(weather.icon, size: 18, strokeWidth: 1.8, color: Theme.Color.appTextSecondary)
                            Text("\(weather.degrees)\u{00B0}")
                                .scaledFont(13, weight: .semibold)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                    }
                    .frame(width: 47)
                }
                VStack(alignment: .leading, spacing: 2) {
                    if let day, typeSize.isAccessibilitySize {
                        Text(day.name)
                            .scaledFont(13, weight: .bold)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    Text(job.title)
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text(job.why)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                YourWeekTick(isOn: isTicked)
            }
            .padding(.vertical, 14)
            .contentShape(Rectangle())
            .pointerTextRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([day?.name, job.title, job.why, day?.weather?.spoken].compactMap(\.self).joined(separator: ", "))
        .accessibilityValue(isTicked ? "Ticked" : "Left out")
        .accessibilityAddTraits(isTicked ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("yourWeek.job")
    }

    private func toggle(_ job: YourWeek.Job) {
        if ticked.remove(job.id) == nil { ticked.insert(job.id) }
    }

    private var addButton: some View {
        DecisionButton(act: Decision.Act(
            id: "add",
            title: ticked.count == 1 ? "Add this one" : "Add these \(ticked.count)",
            isEnabled: !ticked.isEmpty
        )) {
            onTap(.add(ticked))
            added = ticked.count
        }
        .disabled(ticked.isEmpty)
        .padding(.top, Spacing.s1)
    }

    /// "3 added for the house", with Undo.
    private func addedCard(_ count: Int) -> some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            HStack(spacing: 14) {
                if !typeSize.isAccessibilitySize {
                    Circle()
                        .fill(Theme.Color.success)
                        .frame(width: 40, height: 40)
                        .overlay(Icon(.check, size: 20, strokeWidth: 2.6, color: Theme.Color.appSurface))
                        .accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(count) added for the house")
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    if let words = week.whoSeesAdded {
                        Text(words)
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                Button {
                    onTap(.undoAdd)
                    added = nil
                } label: {
                    Text("Undo")
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("yourWeek.undo")
            }
            .padding(.vertical, Spacing.s4)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("yourWeek.added")
    }

    /// What sends a message. On a phone, the list first; its cards come one at a time once the house is settled.
    @ViewBuilder private var people: some View {
        if !asks.isEmpty {
            YourWeekAsks(asks: asks, isSettled: added != nil || week.jobs.isEmpty) { ask, yes in
                onTap(.answer(ask.id, yes: yes))
                answered.insert(ask.id)
            }
        }
    }

    // MARK: Seven days across

    private var across: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(ticked.count == 1
                ? "The one in blue is an idea for the house. Tap it to leave it out."
                : "The \(ticked.count) in blue are ideas for the house. Tap one to leave it out.")
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .padding(.bottom, Spacing.s6)
                .opacity(added == nil && !week.jobs.isEmpty ? 1 : 0)
            HStack(alignment: .top, spacing: 12) {
                ForEach(Array(week.days.enumerated()), id: \.element.id) { index, day in
                    YourWeekDayColumn(
                        day: day,
                        jobs: week.jobs.filter { $0.day == index },
                        events: week.events.filter { $0.day == index },
                        ticked: ticked,
                        canTick: added == nil,
                        onToggle: toggle
                    )
                }
            }
            HStack(spacing: Spacing.s4) {
                if let added {
                    addedCard(added).frame(maxWidth: 480)
                } else if !week.jobs.isEmpty {
                    addButton.frame(width: 180)
                    if let words = week.whoSees {
                        Text(words)
                            .scaledFont(15)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
            }
            .padding(.top, Spacing.s4)
            if !asks.isEmpty {
                TakenCareHeading(title: "Then, one at a time")
                    .padding(.top, Spacing.s4)
                HStack(alignment: .top, spacing: Spacing.s4) {
                    ForEach(asks) { ask in
                        YourWeekAskCard(ask: ask) { yes in
                            onTap(.answer(ask.id, yes: yes))
                            answered.insert(ask.id)
                        }
                    }
                }
            }
        }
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
