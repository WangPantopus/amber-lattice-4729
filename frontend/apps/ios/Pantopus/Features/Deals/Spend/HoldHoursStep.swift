//
//  HoldHoursStep.swift
//  Pantopus
//
//  "When Pantopus can purchase for me" (`docs/product/deal-agent/13-spending-design.html`, 2 of 5): narrower than 8 AM to 9 PM, never
//  wider, apart for weekdays and the weekend. What can't be isn't offered.
//

import SwiftUI

/// "09:00" as the server writes it, and as it is read: "9 AM".
enum HoldClock {
    static func minutes(_ text: String) -> Int {
        let parts = text.split(separator: ":").compactMap { Int($0) }
        return parts.count == 2 ? parts[0] * 60 + parts[1] : 0
    }

    static func text(_ minutes: Int) -> String {
        String(format: "%02d:%02d", minutes / 60, minutes % 60)
    }

    static func words(_ text: String) -> String {
        guard let utc = TimeZone(identifier: "UTC") else { return text }
        return DealTimes.hour(Date(timeIntervalSinceReferenceDate: Double(minutes(text)) * 60), zone: utc)
    }

    static func range(_ day: HoldHours.Day) -> String {
        "\(words(day.from))–\(words(day.to))"
    }

    /// "9 AM–7 PM", and the weekend beside it where that is another one.
    static func words(_ hours: HoldHours) -> String {
        hours.week == hours.weekend ? range(hours.week) : "\(range(hours.week)), weekends \(range(hours.weekend))"
    }
}

struct HoldHoursStep: View {
    private enum Part {
        case week, weekend
    }

    let model: HoldPermissionModel
    let hours: HoldPermissionSheet.Hours
    @State private var draft: HoldHours
    @State private var open: Part?

    init(model: HoldPermissionModel, hours: HoldPermissionSheet.Hours) {
        self.model = model
        self.hours = hours
        _draft = State(initialValue: model.hours)
    }

    /// The hold keeps all of its thirty minutes inside them.
    private var waits: String {
        guard draft.week.to != hours.week.to else { return hours.waits.line }
        let last = HoldClock.words(HoldClock.text(HoldClock.minutes(draft.week.to) - 30))
        return "Every hold, with all of its 30 minutes. "
            + "With \u{201C}until \(HoldClock.words(draft.week.to))\u{201D} the last one is at \(last)."
    }

    var body: some View {
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                DealHeading(text: hours.title)
                DealOverline(text: "Monday to Friday")
                day(.week, $draft.week)
                DealOverline(text: "Saturday and Sunday")
                day(.weekend, $draft.weekend)
            }
            .padding(.bottom, Spacing.s3)
            .placeColumn(.leading, order: 0)
            VStack(alignment: .leading, spacing: Spacing.s3) {
                DealCard(title: hours.anyHour.title ?? "", line: hours.anyHour.line, tone: .good, identifier: "hold.anyHour")
                DealCard(title: hours.waits.title ?? "", line: waits, tone: .info, identifier: "hold.waits")
                DealNote(text: hours.line)
                DealBottomBar(
                    primary: DealAct(title: "Save hours", identifier: "hold.saveHours") {
                        model.hours = draft
                        _ = model.goBack()
                    },
                    quiet: DealAct(title: "Back", identifier: "hold.hours.back") { _ = model.goBack() },
                    isInline: true
                )
            }
            .placeColumn(.trailing, order: 1)
        }
    }

    private func day(_ part: Part, _ day: Binding<HoldHours.Day>) -> some View {
        let name = part == .week ? "week" : "weekend"
        return PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            DealRow(
                label: "From \(HoldClock.words(day.wrappedValue.from)) to \(HoldClock.words(day.wrappedValue.to))",
                value: "Change",
                opens: true,
                isOpen: open == part,
                identifier: "hold.hours.\(name)"
            ) { withAnimation(.easeInOut(duration: 0.2)) { open = open == part ? nil : part } }
            if open == part {
                PlaceRowDivider()
                clock("From", day.from, HoldClock.minutes(hours.widest.from)...HoldClock.minutes(day.wrappedValue.to) - 60, "\(name).from")
                PlaceRowDivider()
                clock("To", day.to, HoldClock.minutes(day.wrappedValue.from) + 60...HoldClock.minutes(hours.widest.to), "\(name).to")
            }
        }
    }

    /// In half hours, and only those that can be. One that was saved between two of them stays.
    private func clock(_ label: String, _ time: Binding<String>, _ range: ClosedRange<Int>, _ name: String) -> some View {
        Menu {
            Picker(label, selection: time) {
                ForEach(range.filter { $0 % 30 == 0 || $0 == HoldClock.minutes(time.wrappedValue) }, id: \.self) { minutes in
                    let text = HoldClock.text(minutes)
                    Text(HoldClock.words(text)).tag(text)
                }
            }
        } label: {
            DealRow(label: label, value: HoldClock.words(time.wrappedValue), opens: true)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("hold.hours.\(name)")
    }
}
