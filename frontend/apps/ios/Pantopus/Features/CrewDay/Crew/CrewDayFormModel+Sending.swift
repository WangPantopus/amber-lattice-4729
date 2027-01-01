//
//  CrewDayFormModel+Sending.swift
//  Pantopus
//
//  The form as the server keeps it.
//

import Foundation

extension CrewDayFormModel {
    var fields: CrewDayFormBody.Fields {
        var fields = CrewDayFormBody.Fields()
        fields.service = draft.service
        fields.streetLabel = draft.streetLabel
        fields.city = draft.city
        fields.state = draft.state
        fields.center = draft.center
        fields.radiusM = draft.radius
        fields.serviceDate = draft.date.map(CrewDayClock.day)
        fields.windowStart = CrewDayClock.hour(draft.from)
        fields.windowEnd = CrewDayClock.hour(draft.until)
        fields.capacity = draft.capacity
        fields.commitment = draft.isConditional ? "conditional" : "guaranteed"
        if draft.isConditional, saved?.hasTripConditions != true || tripControls != nil {
            fields.minHomes = .some(min(draft.minHomes, draft.capacity))
        }
        fields.decideBy = draft.isConditional ? decideBy : nil
        // Homes read a status, no number. A server from before it hides the number with this.
        fields.showCount = false
        fields.discoverable = draft.isDiscoverable
        fields.busy = draft.hasOtherWork
            ? draft.busy.map { CrewDayBusy(start: CrewDayClock.hour($0.from), end: CrewDayClock.hour($0.until)) } : []
        fields.minutesPerHome = usesPackages ? nil : .some(saysMinutes ? minutes : nil)
        fields.replyHours = draft.replyHours
        fields.taxRateBp = taxRateBp ?? 0
        // Left out where nothing was said and nothing is taken back.
        fields.notTaxed = draft.isNotTaxed ? true : original.isNotTaxed ? false : nil
        fields.included = Self.words(draft.included)
        fields.excluded = Self.words(draft.excluded)
        fields.outsideOnly = draft.isOutside
        fields.prepNote = draft.prepNote.trimmingCharacters(in: .whitespacesAndNewlines)
        fields.rainDate = .some(draft.hasRainDate ? draft.rainDate.map { date in
            CrewDayDatesBody.Day(
                date: CrewDayClock.day(date),
                windowStart: CrewDayClock.hour(draft.rainFrom),
                windowEnd: CrewDayClock.hour(draft.rainUntil)
            )
        } : nil)
        fields.priceOptions = sentPrices
        fields.addOns = draft.addOns
        if tripControls != nil { draft.conditions.apply(to: &fields) }
        if let team = teamToSend { (fields.teamId, fields.equipmentIds) = (team.id, team.equipment) }
        return fields
    }

    /// The first kind of home or extra with a name, no price and no private quote: the server takes none like that.
    var unpriced: String? {
        (currentPrices + draft.addOns).first {
            !$0.needsLook && $0.priceCents == nil && !$0.label.trimmingCharacters(in: .whitespaces).isEmpty
        }?.label
    }

    // MARK: The tax, said by the crew and never assumed

    var isTaxSaid: Bool {
        draft.isNotTaxed || (taxRateBp ?? 0) > 0
    }

    /// What was said, in the words the day's page has for it later.
    var taxWords: String? {
        if draft.isNotTaxed { return "You said that this work isn't taxed." }
        guard let rate = taxRateBp, rate > 0 else { return nil }
        return "Sales tax of \((Double(rate) / 100).formatted())% is inside your prices. You report and pay it."
    }

    /// A rate takes the word back, and the word clears the rate.
    func say(notTaxed: Bool) {
        draft.isNotTaxed = notTaxed
        if notTaxed { draft.tax = "" }
    }

    /// The deadline as it was saved, to the minute; six in the evening of a day picked here.
    private var decideBy: String? {
        guard let picked = draft.decideBy else { return nil }
        if let kept = saved?.form.decideBy, StorefrontTime.date(kept) == picked { return kept }
        return Self.sixInTheEvening(picked)
    }

    static func words(_ lines: [Line]) -> [String] {
        lines.map { $0.text.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
    }

    private static func sixInTheEvening(_ date: Date) -> String? {
        Calendar.current.date(bySettingHour: 18, minute: 0, second: 0, of: date)?.formatted(.iso8601)
    }
}

extension CrewDayFormModel {
    /// The offer as homes will read it.
    var preview: CrewDayOfferPreview.Offer {
        CrewDayOfferPreview.Offer(
            serviceLabel: list?.services.first { $0.key == draft.service }?.label ?? "",
            place: draft.streetLabel.isEmpty ? "Your street" : "\(draft.streetLabel), \(draft.city)",
            when: "\(draft.date.map(CrewDayClock.words(_:)) ?? "The date"), \(CrewDayClock.words(hour: draft.from)) to "
                + CrewDayClock.words(hour: draft.until),
            isGuaranteed: !draft.isConditional,
            minHomes: draft.minHomes,
            publicCondition: draft.conditions.hasTerms || saved?.hasTripConditions == true
                ? "Goes ahead once enough work is booked on this street." : nil,
            decideBy: draft.decideBy.map(CrewDayClock.words(_:)),
            included: Self.words(draft.included),
            excluded: Self.words(draft.excluded),
            prepNote: draft.prepNote.trimmingCharacters(in: .whitespacesAndNewlines),
            outsideOnly: draft.isOutside,
            prices: (currentPrices.map { ($0, "") } + draft.addOns.map { ($0, "Extra: ") })
                .filter { !$0.0.label.trimmingCharacters(in: .whitespaces).isEmpty }
                .map { .init(typed: $0.0, before: $0.1) },
            taxRateBp: taxRateBp ?? 0,
            feePct: list?.feePct,
            rain: draft.hasRainDate ? draft.rainDate.map {
                "\(CrewDayClock.words($0)), \(CrewDayClock.words(hour: draft.rainFrom)) to \(CrewDayClock.words(hour: draft.rainUntil))"
            } : nil,
            foundBy: offered != nil ? nil : draft.isDiscoverable ? "The link, and homes nearby" : "Only the link"
        )
    }
}

extension CrewDayFormModel {
    /// What is missing in the first step.
    func missingWork() -> String? {
        if draft.streetLabel.isEmpty || draft.center == nil {
            return "Pick an address on the street from the list, so homes nearby can find their price."
        }
        if draft.date == nil { return "Pick the date." }
        if draft.hasRainDate, draft.rainDate == nil { return "Pick the rain date, or turn it off." }
        return missingTeam ?? missingMinutes ?? missingMinimum
    }

    /// What is missing before it can be sent; nil once nothing is.
    /// `goesOut`: homes will read it. A draft can wait with its tax, and a day that is open stays as it is.
    func missing(goesOut: Bool) -> String? {
        if let work = missingWork() { return work }
        if let issue = missingConditions() { return issue }
        if taxRateBp == nil { return "Enter the sales tax as a percent, like 8.7." }
        if let packageProblem { return packageProblem }
        if !hasPrice { return "Set at least one price." }
        if let unpriced { return "Give \(unpriced) a price, or choose the private quote." }
        if hasUnsaidCatalogTax { return "Say whether sales tax is in your catalog price." }
        return goesOut && !isTaxSaid ? "Say how much sales tax is inside your prices, or that this work isn't taxed." : nil
    }

    var hasPrice: Bool {
        currentPrices.contains { !$0.label.trimmingCharacters(in: .whitespaces).isEmpty && ($0.needsLook || $0.priceCents != nil) }
    }

    /// The last step makes something homes can read: an offer always, a day unless it waits as a draft for now.
    var goesOut: Bool {
        editing == nil && (offered != nil || list?.paidRoutes?.closedText == nil)
    }
}

extension CrewDayFormModel {
    func submit<Answer: Decodable & Sendable>(_ endpoint: Endpoint, checkingCalendar: Bool = false) async throws -> Answer {
        guard sameEditor, teamRead.current, !Task.isCancelled else { throw CancellationError() }
        let answer: Answer
        if checkingCalendar {
            let sending = draft
            answer = try await calendarReview.request(endpoint) {
                guard sending == self.draft, self.teamRead.current, try await self.checkConditions(template: false) else {
                    self.requireReload()
                    return false
                }
                return true
            }
        } else {
            answer = try await APIClient.shared.request(endpoint, expectedSessionGeneration: formReader.session)
        }
        guard sameEditor, teamRead.current else { throw CancellationError() }
        return answer
    }

    /// The first field that still needs an answer, by the name its place on the page has.
    var missingPart: String? {
        if draft.streetLabel.isEmpty || draft.center == nil { return "crewDay.form.address" }
        if draft.date == nil { return "crewDay.form.date" }
        if draft.hasRainDate, draft.rainDate == nil { return "crewDay.form.rainDate" }
        if missingTeam != nil { return "crewDay.form.team" }
        if missingMinutes != nil { return CrewDayFormMinutes.place }
        if packageProblem != nil { return "crewDay.form.prices" }
        if missingMinimum != nil || tripField == "worth.min_proceeds_cents" { return "crewDay.form.proceeds" }
        if missingConditions() != nil || tripField != nil { return "crewDay.form.conditions" }
        return taxRateBp == nil || (hasPrice && unpriced == nil && !hasUnsaidCatalogTax) ? "crewDay.form.tax" : "crewDay.form.prices"
    }

    static func conditionField(_ error: any Error) -> String? {
        struct Problem: Decodable { let field: String? }
        guard let body = MoneyErrorBody.rawBody(of: error),
              let field = try? JSONDecoder().decode(Problem.self, from: Data(body.utf8)).field,
              field == "worth" || field.hasPrefix("worth.") else { return nil }
        return field
    }
}
