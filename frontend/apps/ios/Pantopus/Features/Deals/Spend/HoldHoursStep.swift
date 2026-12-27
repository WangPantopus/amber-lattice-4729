//
//  HoldHoursStep.swift
//  Pantopus
//
//  "When Pantopus can purchase for me" (`docs/product/deal-agent/13-spending-design.html`, 2 of 5, and `20-hold-hours-contract.md`):
//  8 AM to 9 PM unless they choose other hours, or none. The same step before they agree and when they change it later.
//

import SwiftUI

struct HoldHoursStep<Buttons: View>: View {
    private enum Part: String {
        case week, weekend
    }

    let words: HoldHoursWords
    /// The server refused one of the two: said at that one.
    var refused: (day: String, words: String)?
    /// Before they agree it says what holds unless they change it.
    var saysDefault = false
    /// They can only be read now.
    var isLocked = false
    /// Something was changed: what was refused was about something else.
    let onEdit: () -> Void
    let buttons: (HoldHoursDraft) -> Buttons
    @State private var draft: HoldHoursDraft
    @State private var open: Part?
    /// The clock that stands open: "week.from".
    @State private var turning: String?

    init(
        words: HoldHoursWords,
        opensWith hours: HoldHours,
        refused: (day: String, words: String)? = nil,
        saysDefault: Bool = false,
        isLocked: Bool = false,
        onEdit: @escaping () -> Void = {},
        @ViewBuilder buttons: @escaping (HoldHoursDraft) -> Buttons
    ) {
        self.words = words
        self.refused = refused
        self.saysDefault = saysDefault
        self.isLocked = isLocked
        self.onEdit = onEdit
        self.buttons = buttons
        _draft = State(initialValue: HoldHoursDraft(hours))
    }

    var body: some View {
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                DealHeading(text: words.title)
                if saysDefault, let about = words.about { DealNote(text: about).accessibilityIdentifier("hold.hours.about") }
                DealOverline(text: "Monday to Friday")
                day(.week, $draft.week)
                DealOverline(text: "Saturday and Sunday")
                day(.weekend, $draft.weekend)
            }
            .padding(.bottom, Spacing.s3)
            .placeColumn(.leading, order: 0)
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if draft.hasAny, let any = words.any { HoldAnyTimeNote(words: any) }
                DealCard(title: words.anyHour.title ?? "", line: words.anyHour.line, tone: .good, identifier: "hold.anyHour")
                if let line = draft.waits(words) {
                    let title = words.waits?.title ?? "Waits for your hours"
                    DealCard(title: title, line: line.dotsStay, tone: .info, identifier: "hold.waits")
                }
                buttons(draft)
            }
            .placeColumn(.trailing, order: 1)
        }
        .onChange(of: draft) { onEdit() }
    }

    private func day(_ part: Part, _ day: Binding<HoldHoursDraft.Day>) -> some View {
        let now = day.wrappedValue
        return PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            if isLocked {
                DealRow(label: said(now), value: "", identifier: "hold.hours.\(part.rawValue)")
            } else {
                DealRow(label: said(now), value: "Change", opens: true, isOpen: open == part, identifier: "hold.hours.\(part.rawValue)") {
                    withAnimation(.easeInOut(duration: 0.2)) { (open, turning) = (open == part ? nil : part, nil) }
                }
            }
            if open == part, !isLocked {
                if words.any != nil {
                    PlaceRowDivider()
                    anyTime(part, day.isAny)
                }
                if !now.isAny {
                    PlaceRowDivider()
                    clock("From", day.from, "\(part.rawValue).from")
                    PlaceRowDivider()
                    clock("To", day.to, "\(part.rawValue).to")
                }
            }
            if now.goesPastMidnight, let line = words.pastMidnight {
                HoldRowWords(text: line).accessibilityIdentifier("hold.hours.\(part.rawValue).pastMidnight")
            }
            if let words = problem(part, now) {
                HoldRowWords(text: words, isProblem: true).accessibilityIdentifier("hold.hours.\(part.rawValue).problem")
            }
        }
    }

    private func said(_ day: HoldHoursDraft.Day) -> String {
        day.isAny ? "Any time" : "From \(HoldClock.words(day.from)) to \(HoldClock.words(day.to))"
    }

    /// What the server refused is said until it is changed.
    private func problem(_ part: Part, _ day: HoldHoursDraft.Day) -> String? {
        day.problem(least: words.leastMinutes ?? 60) ?? (refused?.day == part.rawValue ? refused?.words : nil)
    }

    private func anyTime(_ part: Part, _ isAny: Binding<Bool>) -> some View {
        Toggle(isOn: isAny.animation(.easeInOut(duration: 0.2))) {
            Text(words.any?.title ?? "Any time")
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
        }
        .tint(Theme.Color.primarySolid)
        .frame(minHeight: 48)
        .accessibilityIdentifier("hold.hours.\(part.rawValue).any")
    }

    private func clock(_ label: String, _ time: Binding<String>, _ name: String) -> some View {
        let isTurning = turning == name
        return VStack(spacing: 0) {
            DealRow(
                label: label,
                value: HoldClock.words(time.wrappedValue),
                opens: true,
                isOpen: isTurning,
                identifier: "hold.hours.\(name)"
            ) { withAnimation(.easeInOut(duration: 0.2)) { turning = isTurning ? nil : name } }
            if isTurning {
                QuarterHourWheel(time: time, step: words.stepMinutes ?? HoldClock.step, label: label)
                    .accessibilityIdentifier("hold.hours.\(name).clock")
            }
        }
    }
}

/// What "Any time" can bring, wherever it is chosen.
struct HoldAnyTimeNote: View {
    let words: HoldPermissionSheet.Words

    var body: some View {
        DealCard(title: words.title ?? "", line: words.line, tone: .warning, identifier: "hold.anyTime")
    }
}

/// Words that belong to the row above them, in the same box.
struct HoldRowWords: View {
    let text: String
    var isProblem = false

    var body: some View {
        Text(text.dotsStay)
            .scaledFont(14, weight: isProblem ? .medium : .regular)
            .foregroundStyle(isProblem ? Theme.Color.error : Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.bottom, Spacing.s3)
    }
}
