//
//  HomeAwayParts.swift
//  Pantopus
//
//  The pieces of "Home while you're away": one thing at home with who has it and its buttons, the page's shape while it
//  loads, the door to it under the travel dates, and its lines on Today.
//

import SwiftUI

/// "The bins · Wednesday, March 10 · Nobody's yet", with "Ask Sam" and "It can wait".
struct HomeAwayRow: View {
    let row: HomeAwayDTO.Row
    let busy: String?
    let onTap: (HomeAwayDTO.Action) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: Spacing.s3) {
                if !typeSize.isAccessibilitySize {
                    let look = NeedsYouLook.of(row.kind == "bins" ? "home_ask" : "task")
                    RoundedRectangle(cornerRadius: 11, style: .continuous)
                        .fill(look.background)
                        .frame(width: 38, height: 38)
                        .overlay(Icon(look.icon, size: 18, strokeWidth: 2.1, color: look.tint))
                        .accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.title)
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text(row.day)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    who
                    if let line = row.askLine, !line.isEmpty {
                        Text(line)
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .padding(.top, 2)
                            .accessibilityIdentifier("away.askLine")
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .accessibilityElement(children: .combine)
            if !row.buttons.isEmpty {
                let layout = typeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2))
                    : AnyLayout(HStackLayout(spacing: Spacing.s2))
                layout {
                    ForEach(row.buttons, id: \.self) { action in button(action) }
                }
                // A quiet button alone starts where the words above it do.
                .padding(.leading, (typeSize.isAccessibilitySize ? 0 : 50) - (row.buttons.first.map(isMain) == true ? 0 : Spacing.s2))
            }
        }
        .padding(.vertical, Spacing.s3)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("away.row.\(row.state)")
    }

    private var who: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s1) {
            if row.isTicked {
                Icon(.check, size: 13, strokeWidth: 2.75, color: Theme.Color.success)
                    .accessibilityHidden(true)
            }
            Text(row.who)
                .scaledFont(14, weight: row.state == "open" ? .semibold : .regular)
                .foregroundStyle(ink)
        }
    }

    private var ink: Color {
        switch row.state {
        case "open": Theme.Color.warning
        case "covered": Theme.Color.appText
        default: Theme.Color.appTextSecondary
        }
    }

    /// The first is the one that helps; the others are quiet.
    private func isMain(_ action: HomeAwayDTO.Action) -> Bool {
        action == row.buttons.first && action.known != .hide && action.known != .show
    }

    private func button(_ action: HomeAwayDTO.Action) -> some View {
        let isMain = isMain(action)
        let isBusy = busy == HomeAwayModel.key(action, row)
        return Button { onTap(action) } label: {
            Text(action.label)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryInk)
                .multilineTextAlignment(.leading)
                .opacity(isBusy ? 0 : 1)
                .overlay { if isBusy { ProgressView().controlSize(.small) } }
                .padding(.horizontal, isMain ? 14 : Spacing.s2)
                .padding(.vertical, Spacing.s2)
                .frame(minHeight: 44)
                .background(isMain ? Theme.Color.primary50 : Color.clear, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .contentShape(Rectangle())
                .pointerHighlight()
        }
        .buttonStyle(.plain)
        .disabled(busy != nil || !NetworkMonitor.shared.isOnline)
        .opacity(NetworkMonitor.shared.isOnline ? 1 : 0.45)
        .accessibilityLabel("\(action.label), \(row.title), \(row.day)")
        .accessibilityIdentifier("away.action.\(action.kind)")
    }
}

/// A part couldn't be read, or the page couldn't be read again: a tick on it may not be true any more.
struct HomeAwayNote: View {
    let title: String
    let line: String?
    let isTrying: Bool
    let onTryAgain: () -> Void

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(title)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                if let line {
                    Text(line)
                        .scaledFont(15)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Button(action: onTryAgain) {
                    Text(isTrying ? "Trying\u{2026}" : TakenCareSentences.tryAgain)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .disabled(isTrying)
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 14)
            .padding(.bottom, Spacing.s1)
        }
        .padding(.top, Spacing.s4)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("away.problem")
    }
}

/// The page's shape before its first answer.
struct HomeAwaySkeleton: View {
    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            TakenCareHeading(title: HomeAwaySentences.atHome)
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach([110, 150, 130] as [CGFloat], id: \.self) { width in
                    if width != 110 { TakenCareDivider() }
                    HStack(spacing: Spacing.s3) {
                        Shimmer(width: 38, height: 38, cornerRadius: 11)
                        VStack(alignment: .leading, spacing: Spacing.s2) {
                            Shimmer(width: width, height: 15, cornerRadius: Radii.sm)
                            Shimmer(width: width + 40, height: 12, cornerRadius: Radii.sm)
                        }
                        Spacer(minLength: Spacing.s0)
                    }
                    .padding(.vertical, Spacing.s3)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Checking what falls in those days")
        .accessibilityIdentifier("away.loading")
    }
}

/// Under the travel dates: the way to what falls in those days at home. Only with the switch on.
struct HomeAwayDoor: View {
    let onOpen: () -> Void

    var body: some View {
        if HomeAwayFlags.shared.isOn {
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                TakenCareRow(look: .of("home_invite"), title: HomeAwaySentences.door, identifier: "travel.away", onOpen: onOpen)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.top, 18)
        }
    }
}

/// Today, while away: one line about home.
struct TodayAtHome: View {
    let words: NeedsYouAnswer.Words
    let onOpen: () -> Void

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            TakenCareRow(look: .of("home_invite"), title: words.title, line: words.line, identifier: "today.atHome", onOpen: onOpen)
        }
        .padding(.top, Spacing.s3)
    }
}

/// "7:02 AM at home", running, and whose times the page tells: only where the phone tells another time than home.
struct TodayHomeClock: View {
    let clock: AINeedsYouTodayResponse.HomeClock

    var body: some View {
        if let zone = TimeZone(identifier: clock.timeZone) {
            TimelineView(.everyMinute) { context in
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                    Icon(.clock, size: 15, color: Theme.Color.appTextSecondary)
                        .accessibilityHidden(true)
                    words(at: context.date, zone: zone)
                        .scaledFont(14)
                        .monospacedDigit()
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .padding(.horizontal, 2)
            .padding(.top, Spacing.s4)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("today.homeClock")
        }
    }

    private func words(at date: Date, zone: TimeZone) -> Text {
        var style = Date.FormatStyle(date: .omitted, time: .shortened)
        style.timeZone = zone
        let now = Text("\(date.formatted(style)) \(clock.label).").fontWeight(.semibold).foregroundStyle(Theme.Color.appText)
        let rest = Text(clock.timesLine.map { " \($0)" } ?? "").foregroundStyle(Theme.Color.appTextSecondary)
        return Text("\(now)\(rest)")
    }
}
