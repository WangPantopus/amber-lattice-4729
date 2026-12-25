//
//  FindItemFields.swift
//  Pantopus
//
//  The rows of "Find it for me" (`docs/product/deal-agent/design-revision-2.html`, 03A): what it is and must have, how and by when it
//  is wanted, how far, and what it may cost. Nothing here is ever widened by Pantopus itself.
//

import SwiftUI

struct FindItemFields: View {
    @Bindable var model: FindItemModel
    @FocusState private var isTyping: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            words
            what
            how
            limits
            VStack(alignment: .leading, spacing: Spacing.s2) {
                DealOverline(text: "Priority")
                DealSegments(
                    choices: [DealPriority.bestValue, .soonest, .lowestCost],
                    chosen: $model.terms.priority,
                    identifier: "findItem.priority",
                    about: "Priority"
                ) { $0.label }
            }
            if let words = DealTimes.note(zone: model.zone.identifier, place: "your home") { DealNote(text: words) }
        }
    }

    // MARK: What it is

    private var words: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text("One of these")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityHidden(true)
            TextField(
                "",
                text: Binding(get: { model.terms.query ?? "" }, set: { model.terms.query = $0.isEmpty ? nil : String($0.prefix(100)) }),
                prompt: Text("Standing desk")
            )
            .scaledFont(17, weight: .semibold)
            .foregroundStyle(Theme.Color.appText)
            .submitLabel(.done)
            .focused($isTyping)
            .accessibilityLabel("One of these")
            .accessibilityIdentifier("findItem.query")
            if model.start.savedSearchId != nil {
                Text("From your saved search.")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            if let line = model.problem("query") { problem(line) }
        }
        .typesInFieldOnTap($isTyping)
        .dealBox()
        .id("findItem.at.query")
    }

    private var what: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            VStack(alignment: .leading, spacing: 0) {
                DealRow(label: "Kind", value: model.kindText, opens: true, isOpen: model.open == .kind, identifier: "findItem.kind") {
                    toggle(.kind)
                }
                if model.open == .kind { kinds }
            }
            PlaceRowDivider()
            VStack(alignment: .leading, spacing: 0) {
                DealRow(
                    label: "Must have",
                    value: model.mustText,
                    problem: model.problem("must"),
                    opens: true,
                    isOpen: model.open == .must,
                    identifier: "findItem.must"
                ) { toggle(.must) }
                if model.open == .must { FindItemMusts(model: model) }
            }
            .id("findItem.at.must")
            PlaceRowDivider()
            picker("Condition", chosen: model.terms.condition ?? "", choices: Self.conditions, identifier: "findItem.condition") {
                model.terms.condition = $0.isEmpty ? nil : $0
            }
        }
    }

    private static let conditions = [
        ("", "Any"), ("new", "New"), ("like_new", "Like new or better"), ("good", "Good or better"), ("fair", "Fair or better")
    ]

    private var kinds: some View {
        VStack(alignment: .leading, spacing: 0) {
            picker(
                "Category",
                chosen: model.category ?? "",
                choices: [("", "Any")] + ListingCategory.allCases.map { ($0.rawValue, $0.label) },
                identifier: "findItem.category"
            ) { model.choose(category: $0.isEmpty ? nil : $0) }
            if let kinds = model.list?.kinds, !kinds.isEmpty {
                PlaceRowDivider()
                picker(
                    "What it is",
                    chosen: model.kind ?? "",
                    choices: [("", "Any")] + kinds.map { ($0.kind, $0.label) },
                    identifier: "findItem.kindOf"
                ) { model.choose(kind: $0.isEmpty ? nil : $0) }
            }
            DealNote(text: "I look only among things of this kind.").padding(.bottom, Spacing.s3)
        }
        .padding(.leading, Spacing.s3)
    }

    /// One of several behind its row.
    private func picker(
        _ label: String,
        chosen: String,
        choices: [(value: String, label: String)],
        identifier: String,
        onChoose: @escaping (String) -> Void
    ) -> some View {
        Menu {
            Picker(label, selection: Binding(get: { chosen }, set: { onChoose($0) })) {
                ForEach(choices, id: \.value) { Text($0.label).tag($0.value) }
            }
        } label: {
            DealRow(label: label, value: choices.first { $0.value == chosen }?.label ?? "Any", opens: true)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }

    // MARK: How, by when, how far, how much

    private var how: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("How do you want it?")
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            DealSegments(
                choices: ["delivery", "pickup", "either"],
                chosen: $model.terms.handoff,
                identifier: "findItem.way",
                about: "How do you want it?"
            ) { ["delivery": "Delivery", "pickup": "Pickup"][$0] ?? "Either" }
        }
        .dealBox()
    }

    private var byLabel: String {
        ["delivery": "Delivery by", "pickup": "Pickup by"][model.terms.handoff] ?? "Pickup or delivery by"
    }

    private var limits: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            by
            PlaceRowDivider()
            radius
            PlaceRowDivider()
            VStack(alignment: .leading, spacing: 0) {
                DealAmountRow(
                    label: "Max total",
                    placeholder: "None",
                    text: $model.limit,
                    problem: model.problem("limit_cents"),
                    identifier: "findItem.limit"
                )
                FindItemHint(words: "With delivery. Only you see it.")
            }
            .id("findItem.at.limit_cents")
            PlaceRowDivider()
            until
        }
    }

    private var by: some View {
        let date = DealTimes.date(model.terms.by)
        return VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: byLabel,
                value: date.map { DealTimes.moment($0, zone: model.zone) } ?? "No day in particular",
                problem: model.problem("by"),
                opens: true,
                isOpen: model.open == .by,
                identifier: "findItem.by"
            ) { toggle(.by) }
            if model.open == .by {
                HStack(spacing: Spacing.s3) {
                    clock(byLabel, date: date ?? evening(3), identifier: "findItem.by.date") { model.terms.by = DealTimes.iso($0) }
                    if date != nil {
                        Button { model.terms.by = nil } label: {
                            Text("Leave it out")
                                .scaledFont(14, weight: .semibold)
                                .foregroundStyle(Theme.Color.primaryInk)
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                                .pointerHighlightsWords()
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("findItem.by.clear")
                    }
                }
            }
        }
        .id("findItem.at.by")
    }

    private var radius: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: "Search within",
                value: FindWorkModel.miles(model.terms.radiusMiles ?? 10),
                opens: true,
                isOpen: model.open == .radius,
                identifier: "findItem.radius"
            ) { toggle(.radius) }
            if model.open == .radius {
                DealStepper(
                    label: "Search within",
                    value: Binding(get: { model.terms.radiusMiles ?? 10 }, set: { model.terms.radiusMiles = $0 }),
                    range: 1...50,
                    identifier: "findItem.radius.stepper"
                ) { "\(FindWorkModel.miles($0)) from your home" }
            }
        }
    }

    private var until: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: "Stop looking",
                value: model.until.map { DealTimes.moment($0, zone: model.zone) } ?? "",
                problem: model.problem("until"),
                opens: true,
                isOpen: model.open == .until,
                identifier: "findItem.until"
            ) { toggle(.until) }
            if model.open == .until {
                clock("Stop looking", date: model.until ?? evening(7), identifier: "findItem.until.date") {
                    model.terms.until = DealTimes.iso($0)
                }
            }
        }
        .id("findItem.at.until")
    }

    private func clock(_ label: String, date: Date, identifier: String, onPick: @escaping (Date) -> Void) -> some View {
        let first = min(Date(), date)
        return DatePicker(
            label,
            selection: Binding(get: { date }, set: { onPick($0) }),
            in: first...max(first.addingTimeInterval(60 * 24 * 3600), date),
            displayedComponents: [.date, .hourAndMinute]
        )
        .datePickerStyle(.compact)
        .environment(\.timeZone, model.zone)
        .environment(\.calendar, DealTimes.calendar(model.zone))
        .labelsHidden()
        .tint(Theme.Color.primary600)
        .padding(.bottom, Spacing.s3)
        .accessibilityIdentifier(identifier)
    }

    /// 5 PM so many days from now, at their home.
    private func evening(_ days: Int) -> Date {
        let calendar = DealTimes.calendar(model.zone)
        let day = calendar.date(byAdding: .day, value: days, to: Date()) ?? Date()
        return calendar.date(bySettingHour: 17, minute: 0, second: 0, of: day) ?? day
    }

    private func problem(_ words: String) -> some View {
        Text(words)
            .scaledFont(13, weight: .medium)
            .foregroundStyle(Theme.Color.error)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func toggle(_ row: FindItemModel.Row) {
        Keyboard.close()
        withAnimation(.easeInOut(duration: 0.2)) {
            // A time that is opened is one they want.
            if row == .by, model.open != .by, model.terms.by == nil { model.terms.by = DealTimes.iso(evening(3)) }
            model.open = model.open == row ? nil : row
        }
    }
}

/// Quiet words under a row, inside its group.
struct FindItemHint: View {
    let words: String

    var body: some View {
        Text(words)
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, -6)
            .padding(.bottom, Spacing.s3)
    }
}

/// What it must have, from the kind's own list: an answer, at least a number, or at most a size.
private struct FindItemMusts: View {
    @Bindable var model: FindItemModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if model.facts.isEmpty {
                DealNote(text: "Choose what kind of thing it is first.")
            } else {
                DealNote(text: "Only what a seller confirmed counts.\(model.terms.ask ? " What a listing doesn\u{2019}t say, I ask." : "")")
                ForEach(model.facts) { fact($0) }
            }
        }
        .padding(.bottom, Spacing.s4)
    }

    @ViewBuilder
    private func fact(_ fact: ItemFactList.Fact) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(asked(fact))
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            switch fact.type {
            case "yes_no":
                DealSegments(
                    choices: ["yes", "no", ""],
                    chosen: typed(fact.key),
                    identifier: "findItem.must.\(fact.key)",
                    about: fact.question
                ) { ["yes": "Yes", "no": "No"][$0] ?? "Either" }
            case "count":
                ListingNumberField(
                    label: fact.label,
                    text: typed(fact.key),
                    wholeOnly: true,
                    about: "\(fact.label), at least",
                    identifier: "findItem.must.\(fact.key)"
                )
            default:
                FittingColumns(minimum: 92, most: 3, spacing: Spacing.s2) {
                    ForEach(ListingItemModel.Side.allCases, id: \.self) { side in
                        ListingNumberField(
                            label: side.label,
                            text: typed("\(fact.key).\(side.rawValue)"),
                            about: "\(side.label), at most, in inches",
                            identifier: "findItem.must.\(fact.key).\(side.rawValue)"
                        )
                    }
                }
            }
        }
    }

    private func asked(_ fact: ItemFactList.Fact) -> String {
        switch fact.type {
        case "yes_no": fact.question
        case "count": "\(fact.label), at least"
        default: "\(fact.label), at most, in inches"
        }
    }

    private func typed(_ key: String) -> Binding<String> {
        Binding(get: { model.must[key] ?? "" }, set: { model.must[key] = $0 })
    }
}

/// "How I negotiate": the first offer, the last one, what the same day is worth, and how many sellers in a day.
struct FindItemNegotiate: View {
    @Bindable var model: FindItemModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealOverline(text: "How I negotiate")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                amount("Aim for", $model.target, "My first offer, with delivery.", field: "target_cents", placeholder: "$0")
                PlaceRowDivider()
                amount("Last offer", $model.last, "My second and last one. It can stay empty.", field: "last_cents")
                PlaceRowDivider()
                amount(
                    "More for the same day",
                    $model.sameDay,
                    "Up to this much more to have it today. It can stay empty.",
                    field: "same_day_cents"
                )
                PlaceRowDivider()
                Toggle(isOn: $model.terms.canLoad) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("I can load it").scaledFont(15).foregroundStyle(Theme.Color.appText)
                        Text("Then I may offer that, too.").scaledFont(13).foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .tint(Theme.Color.primary600)
                .padding(.vertical, Spacing.s3)
                .accessibilityIdentifier("findItem.canLoad")
                PlaceRowDivider()
                perDay
            }
        }
    }

    private func amount(
        _ label: String, _ text: Binding<String>, _ hint: String, field: String, placeholder: String = "None"
    ) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            DealAmountRow(
                label: label,
                placeholder: placeholder,
                text: text,
                problem: model.problem(field),
                identifier: "findItem.\(field)"
            )
            FindItemHint(words: hint)
        }
        .id("findItem.at.\(field)")
    }

    private var perDay: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: "Sellers a day, at most",
                value: "\(model.terms.perDay)",
                opens: true,
                isOpen: model.open == .perDay,
                identifier: "findItem.perDay"
            ) { withAnimation(.easeInOut(duration: 0.2)) { model.open = model.open == .perDay ? nil : .perDay } }
            if model.open == .perDay {
                DealStepper(label: "Sellers a day", value: $model.terms.perDay, range: 1...5, identifier: "findItem.perDay.stepper") {
                    "\($0) \($0 == 1 ? "seller" : "sellers")"
                }
            }
        }
    }
}
