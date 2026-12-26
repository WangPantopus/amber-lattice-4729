//
//  RepeatFields.swift
//  Pantopus
//
//  "Repeat this" on the sheets people have (`docs/product/deal-agent/16-learning-screens.html`, 69): off at first, then its clock
//  and its caps. It starts the same search again each time and never buys, bids or hires.
//

import SwiftUI

struct RepeatFields: View {
    enum Role {
        case buyer, helper, poster
    }

    let role: Role
    @Binding var draft: RepeatDraft
    /// What the server says about a field, by its name.
    let problem: (String) -> String?
    /// The clock at home.
    let zone: TimeZone
    /// Something that repeats already: there is nothing to turn on.
    var isAlways = false
    /// "Handle everything" is chosen, which this would end.
    var isHandling = false
    @State private var open: Row?

    /// Where a problem with one of them comes into sight.
    static let place = "repeat.at"

    enum Row {
        case starts, until, each
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if !isAlways { turn }
            if draft.isOn {
                if isAlways { DealOverline(text: "How it repeats") }
                fields
                quiet
            }
        }
        .id(Self.place)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("repeat")
    }

    private var turn: some View {
        Toggle(isOn: $draft.isOn.animation(.easeInOut(duration: 0.2))) {
            VStack(alignment: .leading, spacing: 3) {
                Text("Repeat this")
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text(line)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .tint(Theme.Color.primarySolid)
        .dealBox()
        .accessibilityIdentifier("repeat.on")
    }

    private var line: String {
        if isHandling { return "\u{201C}Handle everything\u{201D} is for one search. With this on, you say yes to each one yourself." }
        return switch role {
        case .buyer: "I start it again each time, with these terms. You still say yes to each one."
        case .helper: "I start it again each time, with these terms. You still say yes to each job."
        case .poster: "I use these for each new task you post. You still pick and pay each time."
        }
    }

    private var fields: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            Menu {
                Picker("How often", selection: $draft.every) {
                    ForEach(RepeatTerms.Every.allCases, id: \.self) { Text($0.label).tag($0) }
                }
            } label: {
                DealRow(label: "How often", value: draft.every.label, problem: problem("repeat.every"), opens: true)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("repeat.every")
            PlaceRowDivider()
            day("Starts", .starts, $draft.starts, empty: "Today", identifier: "repeat.starts")
            PlaceRowDivider()
            day("Ends", .until, $draft.until, empty: "In twelve weeks", identifier: "repeat.until")
            PlaceRowDivider()
            VStack(alignment: .leading, spacing: 0) {
                DealRow(
                    label: "At most, each time",
                    value: counted(draft.mostEach),
                    problem: problem("repeat.most_each"),
                    opens: true,
                    isOpen: open == .each,
                    identifier: "repeat.each"
                ) { toggle(.each) }
                if open == .each {
                    DealStepper(label: "At most, each time", value: $draft.mostEach, range: 1...10, identifier: "repeat.each.stepper") {
                        counted($0)
                    }
                }
            }
            PlaceRowDivider()
            DealAmountRow(
                label: "At most, in all",
                placeholder: "None",
                text: $draft.most,
                wholeOnly: true,
                unit: " \(words.more)",
                prefix: "",
                problem: problem("repeat.most"),
                identifier: "repeat.most"
            )
            if role != .helper {
                PlaceRowDivider()
                DealAmountRow(
                    label: "\(role == .buyer ? "Spend" : "Total for tasks") \(draft.every.each)",
                    placeholder: "None",
                    text: $draft.cap,
                    problem: problem("repeat.cap_cents"),
                    identifier: "repeat.cap"
                )
                FindItemHint(words: role == .buyer ? "With delivery. Only you see it." : "With fees. Only you see it.")
            }
        }
    }

    private var quiet: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Toggle(isOn: $draft.hasQuiet.animation(.easeInOut(duration: 0.2))) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Quiet hours")
                        .scaledFont(15)
                        .foregroundStyle(Theme.Color.appText)
                    Text(draft.hasQuiet ? "Nothing is looked for or told in them." : "Off: I may tell you at any hour.")
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .fixedSize(horizontal: false, vertical: true)
            }
            .tint(Theme.Color.primarySolid)
            .accessibilityIdentifier("repeat.quiet")
            if draft.hasQuiet {
                DatePicker("From", selection: time(\.from), displayedComponents: .hourAndMinute)
                    .accessibilityIdentifier("repeat.quiet.from")
                DatePicker("To", selection: time(\.to), displayedComponents: .hourAndMinute)
                    .accessibilityIdentifier("repeat.quiet.to")
            }
            if let words = problem("repeat.quiet") {
                Text(words)
                    .scaledFont(13, weight: .medium)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .scaledFont(15)
        .dealBox()
    }

    // MARK: Its rows

    private func day(
        _ label: String,
        _ row: Row,
        _ date: Binding<Date?>,
        empty: String,
        identifier: String
    ) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: label,
                value: (date.wrappedValue ?? (row == .until ? usualEnd : nil)).map(said) ?? empty,
                problem: problem(identifier),
                opens: true,
                isOpen: open == row,
                identifier: identifier
            ) { toggle(row) }
            if open == row {
                HStack(spacing: Spacing.s3) {
                    picker(label, date, first: row == .starts ? Date() : Date().addingTimeInterval(24 * 3600), identifier: identifier)
                    if date.wrappedValue != nil {
                        Button { date.wrappedValue = nil } label: {
                            Text(empty)
                                .scaledFont(14, weight: .semibold)
                                .foregroundStyle(Theme.Color.primaryInk)
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                                .pointerHighlightsWords()
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("\(identifier).clear")
                    }
                }
            }
        }
    }

    private func picker(_ label: String, _ date: Binding<Date?>, first: Date, identifier: String) -> some View {
        let shown = date.wrappedValue ?? (label == "Starts" ? Date() : usualEnd ?? Date())
        return DatePicker(
            label,
            selection: Binding(get: { shown }, set: { date.wrappedValue = $0 }),
            in: min(first, shown)...max(Date().addingTimeInterval(26 * 7 * 24 * 3600), shown),
            displayedComponents: .date
        )
        .datePickerStyle(.compact)
        .environment(\.timeZone, zone)
        .environment(\.calendar, DealTimes.calendar(zone))
        .labelsHidden()
        .tint(Theme.Color.primary600)
        .padding(.bottom, Spacing.s3)
        .accessibilityIdentifier("\(identifier).date")
    }

    /// "Today", "Sat", "Sat, Jan 9"; with its year once that is another one, as its page says it: an end may be half a year away.
    private func said(_ day: Date) -> String {
        let calendar = DealTimes.calendar(zone)
        if calendar.isDateInToday(day) { return "Today" }
        let words = DealTimes.day(day, zone: zone)
        let isThisYear = calendar.isDate(day, equalTo: Date(), toGranularity: .year)
        return isThisYear || !words.contains(",") ? words : "\(words), \(calendar.component(.year, from: day))"
    }

    /// Until a day is picked: twelve weeks from its first one, as the server counts them.
    private var usualEnd: Date? {
        let calendar = DealTimes.calendar(zone)
        let first = calendar.startOfDay(for: max(draft.starts ?? Date(), Date()))
        return calendar.date(byAdding: .weekOfYear, value: 12, to: first).flatMap { calendar.date(byAdding: .minute, value: -1, to: $0) }
    }

    private func toggle(_ row: Row) {
        Keyboard.close()
        withAnimation(.easeInOut(duration: 0.2)) { open = open == row ? nil : row }
    }

    private var words: (one: String, more: String) {
        switch role {
        case .buyer: ("item", "items")
        case .helper: ("job", "jobs")
        case .poster: ("task", "tasks")
        }
    }

    private func counted(_ count: Int) -> String {
        "\(count) \(count == 1 ? words.one : words.more)"
    }

    private func time(_ key: WritableKeyPath<RepeatTerms.Quiet, String>) -> Binding<Date> {
        Binding(
            get: { FindWorkModel.clock(draft.quiet[keyPath: key]) ?? Date() },
            set: { draft.quiet[keyPath: key] = FindWorkModel.text(clock: $0) }
        )
    }
}
