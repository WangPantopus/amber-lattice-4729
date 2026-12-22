//
//  ReminderTimeline.swift
//  Pantopus
//
//  Default reminders on a big screen (the big screens build, 2026-12-20): when each picked reminder goes out, for an
//  example event, beside the list they are picked from. It changes with every pick.
//

import SwiftUI

/// The reminders of one example event, from the first that goes out to the event itself.
struct ReminderTimeline: View {
    /// Minutes before the start, longest first.
    let minutes: [Int]
    let accent: Color
    let accentBg: Color
    /// Set once, so the days don't move while the reminders are picked.
    @State private var start = ReminderTimeline.exampleStart()

    var body: some View {
        AutoCard(padding: EdgeInsets(top: 14, leading: 14, bottom: 14, trailing: 14)) {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("When they go out")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityAddTraits(.isHeader)
                    Text("For example, an event on \(Self.day(start)) at \(Self.time(start)).")
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                if minutes.isEmpty {
                    Text("No reminders go out. Pick a time to add one.")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                } else {
                    VStack(alignment: .leading, spacing: Spacing.s0) {
                        ForEach(minutes, id: \.self) { lead in
                            moment(
                                at: start.addingTimeInterval(-Double(lead) * 60),
                                what: AutomationsFormat.reminderRowLabel(lead),
                                icon: .bell
                            )
                        }
                        moment(at: start, what: "The event starts", icon: .calendar, isEvent: true)
                    }
                }
            }
        }
        .accessibilityIdentifier("reminderTimeline")
    }

    /// One time on the line: its day and time over what happens then. The line runs on to the event.
    private func moment(at date: Date, what: String, icon: PantopusIcon, isEvent: Bool = false) -> some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            ZStack {
                Circle().fill(isEvent ? accent : accentBg)
                Icon(icon, size: 14, color: isEvent ? Theme.Color.appTextInverse : accent)
            }
            .frame(width: 30, height: 30)
            VStack(alignment: .leading, spacing: 1) {
                Text("\(Self.day(date)), \(Self.time(date))")
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text(what)
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .padding(.bottom, isEvent ? 0 : Spacing.s4)
        }
        .background(alignment: .topLeading) {
            if !isEvent {
                Rectangle()
                    .fill(Theme.Color.appBorder)
                    .frame(width: 1.5)
                    .padding(.top, 30)
                    .padding(.leading, 14)
            }
        }
        .accessibilityElement(children: .combine)
    }

    /// The first Thursday at 2:00 PM more than a week from now, so a reminder a week before is still to come.
    private static func exampleStart() -> Date {
        let calendar = Calendar.current
        let from = Date.now.addingTimeInterval(8 * 24 * 60 * 60)
        return calendar.nextDate(after: from, matching: DateComponents(hour: 14, weekday: 5), matchingPolicy: .nextTime) ?? from
    }

    private static func day(_ date: Date) -> String {
        date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
    }

    private static func time(_ date: Date) -> String {
        date.formatted(date: .omitted, time: .shortened)
    }
}

#if DEBUG
#Preview {
    ReminderTimeline(minutes: [10080, 1440, 60, 0], accent: Theme.Color.primary600, accentBg: Theme.Color.primary50)
        .padding(Spacing.s4)
        .frame(width: 380)
}
#endif
