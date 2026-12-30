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
                CrewDayProblemNote(text: model.serviceOutside)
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
        if model.offered != nil {
            FormFieldGroup("A note to the homes") {
                CrewDayTextBox(
                    label: "Anything they should know? (optional)",
                    text: $model.draft.note,
                    placeholder: "We did two homes on your street last fall.",
                    hint: "Phone numbers and emails are taken out.",
                    limit: 300,
                    lines: 2...6,
                    identifier: "crewDay.form.note"
                )
            }
        } else { FormFieldGroup("Who can find it") {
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
        } }
        if model.list?.templates != nil, model.editing == nil { usual }
    }

    private var usualWords: String {
        if let said = model.usualSaid { return said }
        if model.usual == nil { return "Keep these prices and terms, and your next day of this kind starts from them." }
        let others = "Days and offers you already made keep their own."
        return model.given == nil ? others : "This form started from your saved terms. \(others)"
    }

    /// The crew's usual terms for this kind of work: saved, replaced or removed only on a press.
    private var usual: some View {
        FormFieldGroup("Next time") {
            CrewDayWords(text: usualWords, isQuiet: true)
            CrewDayIconButton(
                title: model.usual == nil ? "Save as my usual" : "Save these instead",
                icon: .bookmark,
                isBusy: model.busy == "usual"
            ) {
                Task { await model.saveUsual() }
            }
            .disabled(model.busy != nil)
            .accessibilityIdentifier("crewDay.form.saveUsual")
            if model.usual != nil {
                CrewDayQuietButton(title: "Remove my saved terms") { Task { await model.forgetUsual() } }
                    .disabled(model.busy != nil)
                    .accessibilityIdentifier("crewDay.form.forgetUsual")
            }
        }
    }
}

// MARK: - Where and when

private struct CrewDayFormPlace: View {
    @Bindable var model: CrewDayFormModel
    let list: CrewDayListDTO

    private var dates: ClosedRange<Date> {
        let last = CrewDayClock.fromToday(max(list.limits.horizonDays, 1))
        return min(model.firstOffered ?? CrewDayClock.fromToday(0), last)...last
    }

    var body: some View {
        FormFieldGroup("Where and when") {
            if let line = model.limitsLine { CrewDayQuietLine(icon: .info, text: line) }
            // None may open yet: said before anybody fills in the rest. A draft can be saved.
            if let next = model.nextRoute, !next.isOpen, let text = next.text { CrewDayQuietLine(icon: .clock, text: text) }
            if model.offered != nil {
                CrewDayQuietLine(icon: .mapPin, text: "\(model.draft.streetLabel), \(model.draft.city)")
            } else { CrewDayAddressField(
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
            ) }
            CrewDayPicker(
                label: "How far you'll go",
                choices: reach,
                selection: $model.draft.radius,
                identifier: "crewDay.form.reach"
            )
            CrewDayProblemNote(text: model.reachOutside)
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
            CrewDayProblemNote(text: model.dateOutside)
            if let note = model.onDate?.rule?.note { CrewDayQuietLine(icon: .info, text: note) }
            CrewDayBeside(spacing: Spacing.s3, alignment: .top) {
                CrewDayTimeBox(label: "From", time: $model.draft.from)
                CrewDayTimeBox(label: "Until", time: $model.draft.until)
            }
            CrewDayProblemNote(text: model.hoursOutside)
            if model.can("busy") { CrewDayChoice(
                title: "I have other work that day",
                detail: "Offer only the time that's left. Homes never see your other jobs.",
                isBox: true,
                isOn: model.draft.hasOtherWork
            ) {
                model.draft.hasOtherWork.toggle()
                if !model.draft.hasOtherWork { model.draft.busy = [] }
            }
            .accessibilityIdentifier("crewDay.form.otherWork")
            }
            if model.draft.hasOtherWork { CrewDayFormOtherWork(model: model) }
        }
        .task(id: "\(model.draft.hasOtherWork) \(model.draft.date?.timeIntervalSince1970 ?? 0)") { await model.readDate() }
    }

    private var reach: [(value: Int, words: String)] {
        let most = model.limits.map(\.maxRadiusM).flatMap { $0 > 0 ? $0 : nil } ?? .max
        let usual = CrewDayFormModel.reach.filter { $0.value <= most }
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

// MARK: - Prices

private struct CrewDayFormPrices: View {
    @Bindable var model: CrewDayFormModel
    let list: CrewDayListDTO

    var body: some View {
        FormFieldGroup("Prices") {
            CrewDayWords(
                text: "Totals homes pay, tax included. For a customer new to you, Pantopus keeps \(list.feePct.formatted())% of the "
                    + "price before tax, card processing included. One who paid you before has another rate. The price stays the same "
                    + "if someone cancels.",
                isQuiet: true
            )
            CrewDayHeading(text: "Kinds of homes").id("crewDay.form.prices")
            ForEach(model.draft.prices) { price in
                CrewDayPriceEditor(
                    price: $model.draft.prices.row(price),
                    placeholder: "One story",
                    usual: list.usualPrices,
                    isNotTaxed: model.draft.isNotTaxed,
                    keeps: { model.keeps($0) },
                    onRemove: model.draft.prices.count > 1 ? remover(of: price) : nil
                )
            }
            if model.draft.prices.count < 6 {
                CrewDayIconButton(title: "Add a kind of home", icon: .plus) { model.draft.prices.append(CrewDayPriceInput()) }
                    .accessibilityIdentifier("crewDay.form.addPrice")
            }
            CrewDayWorthIt(model: model)
            CrewDayHeading(text: "Extras")
            ForEach(model.draft.addOns) { price in
                CrewDayPriceEditor(
                    price: $model.draft.addOns.row(price),
                    placeholder: "Gutter guards",
                    usual: [],
                    isNotTaxed: false,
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
                    hint: "You report and pay it.",
                    limit: 6,
                    keyboard: .decimalPad,
                    identifier: "crewDay.form.tax"
                )
                .id("crewDay.form.tax")
                .onChange(of: model.draft.tax) { _, now in if !now.isEmpty { model.say(notTaxed: false) } }
                CrewDayChoice(title: "This work isn't taxed", isBox: true, isOn: model.draft.isNotTaxed) {
                    model.say(notTaxed: !model.draft.isNotTaxed)
                }
                .accessibilityIdentifier("crewDay.form.notTaxed")
            }
            if model.can("reply_hours") { CrewDayPicker(
                label: "Answer quotes within",
                choices: hours.map { ($0, "\($0) hours") },
                selection: $model.draft.replyHours,
                identifier: "crewDay.form.reply"
            ) }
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
    let isNotTaxed: Bool
    let keeps: @MainActor (Int) -> Int?
    let onRemove: (@MainActor () -> Void)?

    /// A saving is only ever shown against the crew's own published price for the same work.
    private var higher: [CrewDayListDTO.UsualPrice] {
        price.priceCents.map { cents in usual.filter { $0.priceCents > cents || $0.id == price.usualItemId } } ?? []
    }

    private var against: CrewDayListDTO.UsualPrice? {
        higher.first { $0.id == price.usualItemId }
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
                    hint: kept.map { "You keep \(CrewDayMoney.text($0)) from a customer new to you." },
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
            if !price.needsLook, let against {
                CrewDaySameWork(item: against, price: $price, isNotTaxed: isNotTaxed)
            } else if price.isCompared, price.savedId != nil, let text = price.usual?.text {
                CrewDayWords(text: text, isQuiet: true)
            }
        }
        .padding(Spacing.s3)
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        // The price or its name changed, or another service was picked: what was said of the old one goes.
        .onChange(of: price.basis) { price.askAgain() }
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
