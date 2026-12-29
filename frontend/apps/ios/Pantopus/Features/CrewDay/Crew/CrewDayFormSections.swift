//
//  CrewDayFormSections.swift
//  Pantopus
//
//  The groups of the Crew Day form: the work, where and when, homes, prices, what homes should know, who can find it.
//

import SwiftUI

struct CrewDayFormSections: View {
    @Bindable var model: CrewDayFormModel
    let list: CrewDayListDTO

    var body: some View {
        if model.editing != nil || model.step == .work { work }
        if model.editing != nil || model.step == .prices { prices }
    }

    /// What, where, when, and whether it goes ahead.
    @ViewBuilder private var work: some View {
        if model.can("service") {
            FormFieldGroup("The work") {
                CrewDayPicker(
                    label: "Service",
                    choices: list.services.map { ($0.key, $0.label) },
                    selection: Binding(get: { model.draft.service }, set: { model.pick(service: $0) }),
                    identifier: "crewDay.form.service"
                )
            }
        }
        if model.can("service_date") { CrewDayFormPlace(model: model, list: list) }
        if model.can("capacity") { CrewDayFormHomes(model: model, list: list) }
        if model.can("rain_date") { CrewDayFormRain(model: model) }
    }

    @ViewBuilder private var prices: some View {
        CrewDayFormPrices(model: model, list: list)
        FormFieldGroup("What homes should know") {
            CrewDayFormLines(
                label: "What's included",
                lines: $model.draft.included,
                most: 6,
                placeholder: "Clear gutters and flush downspouts"
            )
            CrewDayFormLines(label: "What's extra", lines: $model.draft.excluded, most: 4, placeholder: "Repairs need separate approval")
            CrewDayTextBox(
                label: "Before the visit (optional)",
                text: $model.draft.prepNote,
                placeholder: "Please leave the side gate accessible.",
                hint: "Shown before they book. Don't ask for gate codes here: homes add those privately after booking.",
                lines: 2...6,
                identifier: "crewDay.form.prep"
            )
            CrewDayChoice(
                title: "The work is all outside",
                detail: "We tell homes they don't need to be there.",
                isBox: true,
                isOn: model.draft.isOutside
            ) { model.draft.isOutside.toggle() }
        }
        FormFieldGroup("Who can find it") {
            CrewDayChoice(
                title: "Only people with the link",
                detail: "You share the link or a printed card.",
                isOn: !model.draft.isDiscoverable
            ) { model.draft.isDiscoverable = false }
            CrewDayChoice(
                title: "Also people nearby on Pantopus",
                detail: "It shows on your page and to homes inside the area.",
                isOn: model.draft.isDiscoverable
            ) { model.draft.isDiscoverable = true }
        }
    }
}

// MARK: - Where and when

private struct CrewDayFormPlace: View {
    @Bindable var model: CrewDayFormModel
    let list: CrewDayListDTO

    private var dates: ClosedRange<Date> {
        CrewDayClock.fromToday(0)...CrewDayClock.fromToday(max(list.limits.horizonDays, 1))
    }

    var body: some View {
        FormFieldGroup("Where and when") {
            CrewDayAddressField(
                label: "Any address on the street",
                hint: model.draft.center == nil
                    ? "It sets the middle of the area. Homes see only the street and city."
                    : "Homes will see \"\(model.draft.streetLabel), \(model.draft.city)\", never this address.",
                placeholder: "1410 Maple Street",
                unpicked: "Pick an address from the list, so homes nearby can find their price.",
                isMissing: model.problem != nil && model.draft.center == nil,
                typed: $model.draft.typed,
                isPicked: model.draft.center != nil,
                identifier: "crewDay.form.address",
                onPick: { model.pick($0) },
                onEdit: { model.draft.center = nil }
            )
            CrewDayPicker(
                label: "How far you'll go",
                choices: reach,
                selection: $model.draft.radius,
                identifier: "crewDay.form.reach"
            )
            CrewDayDateBox(
                label: "Date",
                date: Binding(get: { model.draft.date }, set: { date in
                    guard date != model.draft.date else { return }
                    model.draft.date = date
                    model.draft.busy = []
                    model.draft.decideBy = nil
                    model.keepRainDateAfterVisit()
                }),
                range: dates,
                problem: model.problem != nil && model.draft.date == nil ? "Pick the date." : nil,
                identifier: "crewDay.form.date"
            )
            .id("crewDay.form.date")
            CrewDayBeside(spacing: Spacing.s3, alignment: .top) {
                CrewDayTimeBox(label: "From", time: $model.draft.from)
                CrewDayTimeBox(label: "Until", time: $model.draft.until)
            }
            CrewDayChoice(
                title: "I have other work that day",
                detail: "Offer only the time that's left. Homes never see your other jobs.",
                isBox: true,
                isOn: model.draft.hasOtherWork
            ) {
                model.draft.hasOtherWork.toggle()
                if !model.draft.hasOtherWork { model.draft.busy = [] }
            }
            .accessibilityIdentifier("crewDay.form.otherWork")
            if model.draft.hasOtherWork { CrewDayFormOtherWork(model: model) }
        }
        .task(id: "\(model.draft.hasOtherWork) \(model.draft.date?.timeIntervalSince1970 ?? 0)") { await model.readJobs() }
    }

    private var reach: [(value: Int, words: String)] {
        let usual = CrewDayFormModel.reach
        return usual.contains { $0.value == model.draft.radius } ? usual : usual + [(model.draft.radius, "\(model.draft.radius) meters")]
    }
}

/// The hours already taken, and how many homes the rest holds.
private struct CrewDayFormOtherWork: View {
    @Bindable var model: CrewDayFormModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if model.draft.date == nil {
                CrewDayWords(text: "Pick the date to see your other jobs.", isQuiet: true)
            } else if let jobs = model.jobs {
                CrewDayWords(text: words(jobs), isQuiet: true)
            }
            ForEach(model.draft.busy) { job in
                CrewDayBeside(alignment: .bottom) {
                    CrewDayTimeBox(label: "Busy from", time: $model.draft.busy.row(job).from)
                    CrewDayTimeBox(label: "Until", time: $model.draft.busy.row(job).until)
                    CrewDayRemoveButton(label: "Remove these hours") { $model.draft.busy.remove(job) }
                }
            }
            if model.draft.busy.count < 8, model.draft.date != nil {
                CrewDayIconButton(title: "Add busy hours", icon: .plus) {
                    model.draft.busy.append(.init(from: model.draft.from, until: CrewDayClock.time("10:00")))
                }
            }
            Stepper(value: $model.draft.minutesPerHome, in: 10...600, step: 5) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(model.draft.minutesPerHome) minutes for one home")
                        .scaledFont(15, weight: .medium)
                        .foregroundStyle(Theme.Color.appText)
                    if let fits = model.fits {
                        Text(fits == 0 ? "No home fits in the time left."
                            : "\(fits) \(fits == 1 ? "home fits" : "homes fit") in the time left.")
                            .scaledFont(13)
                            .foregroundStyle(fits == 0 ? Theme.Color.error : Theme.Color.appTextSecondary)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    private func words(_ jobs: [CrewDayJobsDTO.Job]) -> String {
        guard !jobs.isEmpty else { return "Nothing is on your Pantopus calendar that day. Add the hours you're busy." }
        var seen: [String] = []
        for job in jobs.map({ "\($0.what), \($0.timeText)" }) where !seen.contains(job) {
            seen.append(job)
        }
        return "On your calendar: \(seen.joined(separator: "; "))."
    }
}

// MARK: - Homes

private struct CrewDayFormHomes: View {
    @Bindable var model: CrewDayFormModel
    let list: CrewDayListDTO

    private var most: Int {
        max(list.limits.capacity, 1)
    }

    var body: some View {
        FormFieldGroup("Homes") {
            CrewDayPicker(
                label: "How many homes can you do?",
                hint: "Up to \(most). A full route offers a waitlist.",
                choices: (1...most).map { count in
                    (count, "\(count)\(model.fits.map { count > $0 ? " (more than fits)" : "" } ?? "")")
                },
                selection: Binding(get: { model.draft.capacity }, set: { count in
                    model.draft.capacity = count
                    model.draft.minHomes = max(2, min(model.draft.minHomes, count))
                    if count < 2 { model.draft.isConditional = false }
                }),
                identifier: "crewDay.form.capacity"
            )
            if model.can("commitment") {
                CrewDayField(label: "Are you coming anyway?", isGroup: true) {
                    VStack(spacing: Spacing.s2) {
                        CrewDayChoice(
                            title: "Yes, whoever books",
                            detail: "One home is enough. Best when you have a job nearby.",
                            isOn: !model.draft.isConditional
                        ) { model.draft.isConditional = false }
                        CrewDayChoice(
                            title: "Only if enough homes book",
                            detail: "It confirms by itself at your minimum. You can confirm sooner at the same prices. If it falls short, "
                                + "nobody pays.",
                            isOn: model.draft.isConditional
                        ) {
                            model.draft.isConditional = true
                            model.draft.minHomes = max(2, min(model.draft.minHomes, model.draft.capacity))
                        }
                        .disabled(model.draft.capacity < 2)
                        .accessibilityIdentifier("crewDay.form.conditional")
                    }
                }
            }
            if model.draft.isConditional { group }
        }
    }

    /// The first day it can be decided; an old draft's own date may already lie before it.
    private var today: Date {
        CrewDayClock.fromToday(0)
    }

    @ViewBuilder private var group: some View {
        if model.can("min_homes"), model.draft.capacity >= 2 {
            CrewDayPicker(
                label: "Homes you need",
                choices: (2...model.draft.capacity).map { ($0, "\($0)") },
                selection: $model.draft.minHomes,
                identifier: "crewDay.form.minimum"
            )
            CrewDayDateBox(
                label: "Decide by",
                date: $model.draft.decideBy,
                range: today...max(today, model.draft.date ?? CrewDayClock.fromToday(max(list.limits.horizonDays, 1))),
                hint: "At least two days before. Empty: a week before.",
                identifier: "crewDay.form.decideBy"
            )
        }
        if model.can("show_count") {
            CrewDayChoice(
                title: "Show how many homes have joined",
                detail: "A number on the invitation, never who or which homes.",
                isBox: true,
                isOn: model.draft.showsCount
            ) { model.draft.showsCount.toggle() }
        }
    }
}

// MARK: - Prices

private struct CrewDayFormPrices: View {
    @Bindable var model: CrewDayFormModel
    let list: CrewDayListDTO

    var body: some View {
        FormFieldGroup("Prices") {
            CrewDayWords(
                text: "Totals homes pay, tax included. Pantopus keeps \(list.feePct.formatted())% of the price before tax, card "
                    + "processing included. The price stays the same if someone cancels.",
                isQuiet: true
            )
            CrewDayHeading(text: "Kinds of homes").id("crewDay.form.prices")
            ForEach(model.draft.prices) { price in
                CrewDayPriceEditor(
                    price: $model.draft.prices.row(price),
                    placeholder: "One story",
                    usual: list.usualPrices,
                    keeps: { model.keeps($0) },
                    onRemove: model.draft.prices.count > 1 ? remover(of: price) : nil
                )
            }
            if model.draft.prices.count < 6 {
                CrewDayIconButton(title: "Add a kind of home", icon: .plus) { model.draft.prices.append(CrewDayPriceInput()) }
                    .accessibilityIdentifier("crewDay.form.addPrice")
            }
            CrewDayHeading(text: "Extras")
            ForEach(model.draft.addOns) { price in
                CrewDayPriceEditor(
                    price: $model.draft.addOns.row(price),
                    placeholder: "Gutter guards",
                    usual: [],
                    keeps: { model.keeps($0) },
                    onRemove: { $model.draft.addOns.remove(price) }
                )
            }
            if model.draft.addOns.count < 4 {
                CrewDayIconButton(title: "Add an extra", icon: .plus) { model.draft.addOns.append(CrewDayPriceInput(needsLook: true)) }
                    .accessibilityIdentifier("crewDay.form.addExtra")
            }
            if model.can("tax_rate_bp") {
                CrewDayTextBox(
                    label: "Sales tax inside these prices, %",
                    text: $model.draft.tax,
                    placeholder: "0",
                    hint: "Leave empty if this work isn't taxed. You report and pay it.",
                    limit: 6,
                    keyboard: .decimalPad,
                    identifier: "crewDay.form.tax"
                )
                .id("crewDay.form.tax")
            }
            CrewDayPicker(
                label: "Answer quotes within",
                choices: hours.map { ($0, "\($0) hours") },
                selection: $model.draft.replyHours,
                identifier: "crewDay.form.reply"
            )
        }
    }

    private func remover(of price: CrewDayPriceInput) -> @MainActor () -> Void {
        { $model.draft.prices.remove(price) }
    }

    private var hours: [Int] {
        let usual = [4, 12, 24, 48, 72]
        return usual.contains(model.draft.replyHours) ? usual : usual + [model.draft.replyHours]
    }
}

/// One price: its name, its total or a private quote, what the crew keeps, and a saving against its own catalog.
private struct CrewDayPriceEditor: View {
    @Binding var price: CrewDayPriceInput
    let placeholder: String
    let usual: [CrewDayListDTO.UsualPrice]
    let keeps: @MainActor (Int) -> Int?
    let onRemove: (@MainActor () -> Void)?

    /// A saving is only ever shown against the crew's own published price for the same work.
    private var higher: [CrewDayListDTO.UsualPrice] {
        price.priceCents.map { cents in usual.filter { $0.priceCents > cents } } ?? []
    }

    private var kept: Int? {
        guard let cents = price.priceCents else { return nil }
        return keeps(cents)
    }

    private var savings: [(value: String?, words: String)] {
        var choices: [(value: String?, words: String)] = [(nil, "Don't show a saving")]
        for item in higher {
            choices.append((item.id, "\(item.name), \(CrewDayMoney.text(item.priceCents))"))
        }
        return choices
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(alignment: .bottom, spacing: Spacing.s2) {
                CrewDayTextBox(label: "Name", text: $price.label, placeholder: placeholder, limit: 60, identifier: "crewDay.price.name")
                if let onRemove { CrewDayRemoveButton(label: "Remove \(price.label)", perform: onRemove) }
            }
            if !price.needsLook {
                CrewDayDollarBox(
                    label: "Total with tax",
                    cents: $price.priceCents,
                    placeholder: "176",
                    hint: kept.map { "You keep \(CrewDayMoney.text($0))." },
                    identifier: "crewDay.price.total"
                )
            }
            CrewDayChoice(title: "I look at each one and send a private quote", isBox: true, isOn: price.needsLook) {
                price.needsLook.toggle()
                price.priceCents = nil
                price.usualItemId = nil
            }
            if !price.needsLook, !higher.isEmpty {
                CrewDayPicker(
                    label: "Show a saving against",
                    hint: "Only your own catalog price for the same work.",
                    choices: savings,
                    selection: $price.usualItemId,
                    identifier: "crewDay.price.usual"
                )
            }
        }
        .padding(Spacing.s3)
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }
}

// MARK: - Lines

/// Lines a person adds and takes away ("What's included").
private struct CrewDayFormLines: View {
    let label: String
    @Binding var lines: [CrewDayFormModel.Line]
    let most: Int
    let placeholder: String

    var body: some View {
        CrewDayField(label: label, isGroup: true) {
            VStack(spacing: Spacing.s2) {
                ForEach(lines) { line in
                    HStack(alignment: .center, spacing: Spacing.s2) {
                        CrewDayLineBox(label: label, text: $lines.row(line).text, placeholder: placeholder)
                        CrewDayRemoveButton(label: "Remove \(line.text)") { $lines.remove(line) }
                    }
                }
                if lines.count < most {
                    CrewDayIconButton(title: "Add a line", icon: .plus) { lines.append(.init(text: "")) }
                }
            }
        }
    }
}

private struct CrewDayLineBox: View {
    let label: String
    @Binding var text: String
    let placeholder: String
    @FocusState private var isTyping: Bool

    var body: some View {
        TextField(placeholder, text: $text, axis: .vertical)
            .scaledFont(16)
            .foregroundStyle(Theme.Color.appText)
            .lineLimit(1...4)
            .focused($isTyping)
            .accessibilityLabel(label)
            .crewDayBox(isTyping: $isTyping)
            .onChange(of: text) { _, now in if now.count > 120 { text = String(now.prefix(120)) } }
    }
}

private struct CrewDayRemoveButton: View {
    let label: String
    let perform: @MainActor () -> Void

    var body: some View {
        Button(action: perform) {
            Icon(.trash2, size: 18, color: Theme.Color.appTextSecondary)
                .frame(width: 48, height: 48)
                .contentShape(Rectangle())
                .pointerHighlight()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}
