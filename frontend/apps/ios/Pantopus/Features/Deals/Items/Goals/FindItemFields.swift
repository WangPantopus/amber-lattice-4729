//
//  FindItemFields.swift
//  Pantopus
//
//  The rows of "Buy with Pantopus" (`docs/product/deal-agent/17-review-screens.html`, 78A): the goal, two rules, and the rest behind one
//  closed row. Nothing here is ever widened by Pantopus itself.
//

import SwiftUI

/// What it is, by when, how far and until when: the goal's own rows.
struct FindItemGoalFields: View {
    @Bindable var model: FindItemModel
    @FocusState private var isTyping: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            words
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                VStack(alignment: .leading, spacing: 0) {
                    DealRow(
                        label: "Kind",
                        value: model.kindText,
                        problem: model.problem("kind"),
                        opens: true,
                        isOpen: model.open == .kind,
                        identifier: "findItem.kind"
                    ) { model.toggle(.kind) }
                        .id("findItem.at.kind")
                    if model.open == .kind { kinds }
                }
                // A day and an end of its own belong to one search.
                if !model.repeating.isOn {
                    PlaceRowDivider()
                    by
                }
                PlaceRowDivider()
                radius
                if !model.repeating.isOn {
                    PlaceRowDivider()
                    until
                }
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
            if model.start.isKept {
                Text(model.start.from)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            if let line = model.problem("query") { problem(line) }
        }
        .typesInFieldOnTap($isTyping)
        .dealBox()
        .id("findItem.at.query")
    }

    private var kinds: some View {
        VStack(alignment: .leading, spacing: 0) {
            FindItemPicker(
                label: "Category",
                chosen: model.category ?? "",
                choices: [("", "Any")] + ListingCategory.allCases.map { ($0.rawValue, $0.label) },
                identifier: "findItem.category"
            ) { model.choose(category: $0.isEmpty ? nil : $0) }
            if let kinds = model.list?.kinds, !kinds.isEmpty {
                PlaceRowDivider()
                FindItemPicker(
                    label: "What it is",
                    chosen: model.kind ?? "",
                    choices: [("", "Any")] + kinds.map { ($0.kind, $0.label) },
                    identifier: "findItem.kindOf"
                ) { model.choose(kind: $0.isEmpty ? nil : $0) }
            }
            DealNote(text: "I look only among things of this kind.").padding(.bottom, Spacing.s3)
        }
        .padding(.leading, Spacing.s3)
    }

    // MARK: By when, how far

    private var byLabel: String {
        ["delivery": "Delivery by", "pickup": "Pickup by"][model.terms.handoff] ?? "Pickup or delivery by"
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
            ) { model.toggle(.by) }
            if model.open == .by {
                HStack(spacing: Spacing.s3) {
                    clock(byLabel, date: date ?? model.evening(3), identifier: "findItem.by.date") { model.terms.by = DealTimes.iso($0) }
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
            ) { model.toggle(.radius) }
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
            ) { model.toggle(.until) }
            if model.open == .until {
                clock("Stop looking", date: model.until ?? model.evening(7), identifier: "findItem.until.date") {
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

    private func problem(_ words: String) -> some View {
        Text(words)
            .scaledFont(13, weight: .medium)
            .foregroundStyle(Theme.Color.error)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// "Your rules": what it may cost and what it must have, then the closed row for the rest.
struct FindItemRules: View {
    @Bindable var model: FindItemModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealOverline(text: "Your rules")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                FindItemAmount(
                    model: model, label: "Max total", text: $model.limit, hint: "With delivery. Only you see it.", field: "limit_cents"
                )
                PlaceRowDivider()
                VStack(alignment: .leading, spacing: 0) {
                    DealRow(
                        label: "Must have",
                        value: model.mustText,
                        problem: model.problem("must"),
                        opens: true,
                        isOpen: model.open == .must,
                        identifier: "findItem.must"
                    ) { model.toggle(.must) }
                    if model.open == .must { FindItemMusts(model: model) }
                }
                .id("findItem.at.must")
                // Nothing suggests one, so it is asked here.
                if model.negotiates, model.targetPlace == .rules {
                    PlaceRowDivider()
                    FindItemFirstOffer(model: model)
                }
            }
            DealAdjust(
                line: model.reader.seen?.adjustLine,
                isFresh: model.reader.isRead(model.terms),
                isOpen: $model.isAdjusting,
                identifier: "findItem"
            ) { FindItemPreferences(model: model) }
            FindItemLearning(model: model)
        }
    }
}

/// Under "Adjust negotiation preferences": how it is wanted, what counts most, whether sellers are asked, and what is offered.
private struct FindItemPreferences: View {
    @Bindable var model: FindItemModel

    private static let conditions = [
        ("", "Any"), ("new", "New"), ("like_new", "Like new or better"), ("good", "Good or better"), ("fair", "Fair or better")
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            segments("How do you want it?") {
                DealSegments(
                    choices: ["delivery", "pickup", "either"],
                    chosen: $model.terms.handoff,
                    identifier: "findItem.way",
                    about: "How do you want it?"
                ) { ["delivery": "Delivery", "pickup": "Pickup"][$0] ?? "Either" }
            }
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                FindItemPicker(
                    label: "Condition", chosen: model.terms.condition ?? "", choices: Self.conditions, identifier: "findItem.condition"
                ) { model.terms.condition = $0.isEmpty ? nil : $0 }
                PlaceRowDivider()
                asking
            }
            segments("What matters most") {
                DealSegments(
                    choices: [DealPriority.bestValue, .soonest, .lowestCost],
                    chosen: $model.terms.priority,
                    identifier: "findItem.priority",
                    about: "What matters most"
                ) { $0.label }
            }
            if model.reader.seen?.terms.knowsWorth == true, model.terms.priority == .bestValue { worth }
            if model.negotiates { FindItemNegotiate(model: model) }
        }
    }

    private func segments(_ title: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(title)
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            content()
        }
        .dealBox()
    }

    private var asking: some View {
        Toggle(isOn: $model.asks) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Ask sellers what their listing doesn\u{2019}t say")
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appText)
                Text("A seller reads the question, never who asked it.")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .fixedSize(horizontal: false, vertical: true)
        }
        .tint(Theme.Color.primary600)
        .padding(.vertical, Spacing.s3)
        .accessibilityIdentifier("findItem.ask")
    }

    /// Only for what comes first among those that fit.
    private var worth: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DealOverline(text: "Worth to you")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                if model.terms.handoff == "either" {
                    FindItemAmount(
                        model: model, label: "More for delivery, up to", text: $model.worthDelivery, field: "worth_delivery_cents"
                    )
                    PlaceRowDivider()
                }
                FindItemAmount(
                    model: model, label: "More for having it today, up to", text: $model.worthToday, field: "worth_today_cents"
                )
            }
            DealNote(text: "Only you see this. Nothing over your total is shown.")
        }
    }
}

/// An amount on its row, with what it means under it.
struct FindItemAmount: View {
    let model: FindItemModel
    let label: String
    @Binding var text: String
    var hint: String?
    let field: String

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealAmountRow(
                label: label,
                placeholder: field == "target_cents" ? "$0" : "None",
                text: $text,
                problem: model.problem(field),
                identifier: "findItem.\(field)"
            )
            if let hint { FindItemHint(words: hint) }
        }
        .id("findItem.at.\(field)")
    }
}

/// One of several behind its row.
private struct FindItemPicker: View {
    let label: String
    let chosen: String
    let choices: [(value: String, label: String)]
    let identifier: String
    let onChoose: (String) -> Void

    var body: some View {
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
                DealNote(text: "Only what a seller confirmed counts.\(model.asks ? " What a listing doesn\u{2019}t say, I ask." : "")")
                ForEach(model.facts) { fact($0) }
            }
        }
        .padding(.bottom, Spacing.s4)
    }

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
