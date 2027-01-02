//
//  CrewDayFormModel.swift
//  Pantopus
//
//  The form a Crew Day is made and changed with: a blank one, what is left of a day that already has a job, a street
//  that asked, a repeat, or a saved day. An open day changes only what the server says it still may.
//

import Foundation
import Observation

@Observable
@MainActor
final class CrewDayFormModel {
    struct Line: Identifiable, Hashable {
        let id = UUID()
        var text: String
    }

    struct Hours: Identifiable, Hashable {
        let id = UUID()
        var from: Date
        var until: Date
    }

    /// A new day is made in three steps; changing one stays on one page.
    enum Step: Int, CaseIterable {
        case work, prices, preview

        var title: String {
            switch self {
            case .work: "Work and time"
            case .prices: "Prices"
            case .preview: "Preview"
            }
        }
    }

    /// What a person fills in.
    struct Draft: Hashable {
        var service = ""
        var typed = ""
        var streetLabel = ""
        var city = ""
        var state = ""
        var center: CrewDayPoint?
        var radius = 400
        var date: Date?
        var from = CrewDayClock.time("08:00")
        var until = CrewDayClock.time("14:00")
        var hasOtherWork = false
        var busy: [Hours] = []
        /// Nil until the crew says it: here, or in its usual terms.
        var minutesPerHome: Int?
        var hasRainDate = false
        var rainDate: Date?
        var rainFrom = CrewDayClock.time("08:00")
        var rainUntil = CrewDayClock.time("14:00")
        var capacity = 5
        var isConditional = false
        var minHomes = 3
        var decideBy: Date?
        var isDiscoverable = false
        var replyHours = 24
        /// How long an offer to a shared street stands; nil until the crew picks something else than usual.
        var offerDays: Int?
        var tax = ""
        /// Minutes for one trip, as typed: driving there and back, and setting up. Nobody has to say them.
        var drive = ""
        var setup = ""
        /// Ticked by the crew alone. A rate and this word never stand together.
        var isNotTaxed = false
        var included: [Line] = []
        var excluded = [Line(text: "Repairs need separate approval")]
        var isOutside = true
        var prepNote = ""
        var prices = [
            CrewDayPriceInput(label: "One story"), CrewDayPriceInput(label: "Two stories", needsLook: true)
        ]
        var addOns: [CrewDayPriceInput] = []
        /// To the homes, with an offer.
        var note = ""
        /// Which team goes and what it brings; nil until picked, and for all the team has.
        var teamId: String?
        var equipment: [String]?
    }

    let businessId: String
    let start: CrewDayStart
    /// The saved day being changed; nil for a new one.
    let editing: String?
    private(set) var phase = CrewDayPhase<CrewDayListDTO>.loading
    private(set) var saved: CrewDayDetailDTO?
    let teamRead = CrewDayTeamRead()
    var teams: CrewDayTeamsDTO? // only where the business runs several routes (`CrewDayFormTeam`)
    var packageChoices: CrewDayPackagesDTO?
    var otherPrices: [CrewDayPriceInput]?
    var packageReadFailed = false
    var draft = Draft()
    private(set) var original = Draft()
    /// Its other jobs on the date, and what may be on it (`CrewDayFormDates`).
    var onDate: CrewDayJobsDTO?
    /// Daylight and the people, asked for the hours as they stand: of the visit, and of its rain date.
    var check: CrewDayDateLook?
    var rainCheck: CrewDayDateLook?
    /// The crew's other jobs on the rain date, to say whether it is free; nil until they are read.
    var onRainDate: CrewDayJobsDTO?
    /// The hours the form began with, and the last ones a date brought: as long as they stand, nobody chose any.
    var startHours: [String] = []
    var givenHours: [String] = []
    private(set) var step = Step.work
    private(set) var busy: String?
    let calendarReview = CrewDayCalendarReview()
    var problem: String?
    /// How often something was missing at a press: each time, the page goes to it.
    private(set) var asked = 0
    /// The terms the form started from, for as long as nobody changed them.
    private(set) var given: Terms?
    /// The crew chose how many homes itself.
    var hasPickedPlaces = false
    /// What just happened to the crew's usual terms.
    private(set) var usualSaid: String?

    init(businessId: String, start: CrewDayStart, editing: String?) {
        self.businessId = businessId
        self.start = start
        self.editing = editing
        if isGap { draft.hasOtherWork = true }
    }

    var list: CrewDayListDTO? {
        phase.value
    }

    /// The day is open: its street, date and hours stay as homes agreed to them.
    var isOpenDay: Bool {
        ["open", "in_progress"].contains(saved?.status ?? "")
    }

    /// The street this offer answers; nil for a day.
    var offered: String? {
        if case let .offer(requestId) = start { return requestId }
        return nil
    }

    func can(_ field: String) -> Bool {
        // An offer's street and work are the request's; the rest of these belong to a day.
        if offered != nil, ["service", "decide_by", "show_count", "discoverable", "busy", "reply_hours"].contains(field) { return false }
        guard isOpenDay, let saved else { return true }
        return saved.editableFields.contains(field)
    }

    var isDirty: Bool {
        draft != original
    }

    // MARK: Starting

    func load() async {
        guard list == nil, teamRead.current else { return }
        do {
            let list: CrewDayListDTO = try await APIClient.shared.request(CrewDayCrewEndpoints.list(businessId: businessId))
            var from = editing
            if case let .repeating(dayId) = start { from = dayId }
            if let from {
                let day: CrewDayDetailDTO = try await APIClient.shared.request(CrewDayCrewEndpoints.day(from))
                draft = Self.draft(of: day, repeats: editing == nil)
                // In the pilot the minutes are said by every crew, and don't stand for other work.
                if list.pilot?.isOn == true, list.pilot?.takesPart == true { draft.hasOtherWork = !draft.busy.isEmpty }
                saved = editing == nil ? nil : day
            } else {
                begin(list)
            }
            await readTeams(list)
            guard teamRead.current else { return denyTeamAccess() }
            phase = .loaded(list)
            fillPlaces()
            original = draft
        } catch is CancellationError {
            return
        } catch {
            phase = .after(error, showing: phase)
        }
    }

    private func begin(_ list: CrewDayListDTO) {
        draft.service = list.services.first?.key ?? ""
        if let id = asker, let street = list.requests.first(where: { $0.id == id }) {
            draft.service = street.service
            draft.streetLabel = street.streetLabel
            draft.city = street.city
            draft.state = street.state
            draft.center = street.center
            draft.typed = "\(street.streetLabel), \(street.city)"
        }
        draft.included = included(for: draft.service, in: list).map(Line.init(text:))
        draft.capacity = min(draft.capacity, max(list.limits.capacity, 1))
        startInsideHours(list.pilot)
        startHours = [CrewDayClock.hour(draft.from), CrewDayClock.hour(draft.until)]
        startFromUsual(list)
        // The usual terms may ask for enough homes. And without homes nearby nobody finds a gap.
        if isGap {
            draft.isConditional = false
            draft.isDiscoverable = true
        }
    }

    /// The street that asked, for a day or for an offer.
    private var asker: String? {
        if case let .request(id) = start { return id }
        return offered
    }

    private func startFromUsual(_ list: CrewDayListDTO) {
        if let template = list.templates?.first(where: { $0.service == draft.service }) {
            let picked = hasPickedPlaces ? draft.capacity : nil
            Self.fill(&draft, from: template, most: max(list.limits.capacity, 1))
            // A number the crew picked itself stays, whatever it usually takes. Its usual one never goes below the homes it needs.
            if let picked {
                draft.capacity = picked
            } else if draft.isConditional {
                draft.capacity = max(draft.capacity, draft.minHomes)
            }
        }
        startAsNextRoute(list.pilot)
        startMinutes(list)
        given = terms
    }

    private func included(for service: String, in list: CrewDayListDTO) -> [String] {
        list.services.first { $0.key == service }?.included ?? []
    }

    /// A saved day's form, to change it or to start another like it: a repeat takes a new date, not its old jobs.
    private static func draft(of day: CrewDayDetailDTO, repeats: Bool) -> Draft {
        let form = day.form
        var draft = Draft()
        draft.service = day.offer.service
        draft.typed = "\(day.offer.streetLabel), \(day.offer.city)"
        draft.streetLabel = day.offer.streetLabel
        draft.city = day.offer.city
        draft.state = day.offer.region
        draft.center = form.center
        draft.radius = form.radiusM
        draft.date = repeats ? nil : CrewDayClock.date(day.offer.serviceDate)
        draft.from = CrewDayClock.time(form.windowStart)
        draft.until = CrewDayClock.time(form.windowEnd)
        draft.busy = repeats ? [] : form.busy.map { Hours(from: CrewDayClock.time($0.start), until: CrewDayClock.time($0.end)) }
        draft.hasOtherWork = !draft.busy.isEmpty || form.minutesPerHome != nil
        draft.minutesPerHome = form.minutesPerHome
        if let rain = day.offer.rainDate, !repeats {
            draft.hasRainDate = true
            draft.rainDate = CrewDayClock.date(rain.date)
            draft.rainFrom = CrewDayClock.time(rain.windowStart)
            draft.rainUntil = CrewDayClock.time(rain.windowEnd)
        }
        draft.capacity = day.capacity
        draft.isConditional = form.commitment == "conditional"
        draft.minHomes = day.offer.minHomes ?? 3
        draft.decideBy = repeats ? nil : StorefrontTime.date(form.decideBy)
        draft.isDiscoverable = day.discoverable
        draft.replyHours = form.replyHours
        draft.tax = form.taxRateBp > 0 ? (Double(form.taxRateBp) / 100).formatted(.number.grouping(.never)) : ""
        // A day saved without a word about the tax starts without one again.
        draft.isNotTaxed = form.taxRateBp == 0 && form.notTaxed == true
        draft.included = day.offer.included.map(Line.init(text:))
        draft.excluded = day.offer.excluded.map(Line.init(text:))
        draft.isOutside = day.offer.outsideOnly
        draft.prepNote = day.offer.prepNote ?? ""
        draft.prices = day.offer.priceOptions.map { price($0, repeats: repeats) }
        draft.addOns = day.offer.addOns.map { price($0, repeats: repeats) }
        draft.trip = day.offer.priceOptions.compactMap(\.trip).first ?? CrewDayTrip()
        return draft
    }

    /// The sales tax as the server keeps it, in hundredths of a percent; nil while it isn't a number.
    var taxRateBp: Int? {
        let typed = draft.tax.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
        if typed.isEmpty { return 0 }
        // "inf" and "nan" are numbers to Swift, and no tax.
        guard let percent = Double(typed), (0...100).contains(percent) else { return nil }
        return Int((percent * 100).rounded())
    }

    // MARK: Sending

    private func missingWork() -> String? {
        if draft.streetLabel.isEmpty || draft.center == nil {
            return "Pick an address on the street from the list, so homes nearby can find their price."
        }
        if draft.date == nil { return "Pick the date." }
        if draft.hasRainDate, draft.rainDate == nil { return "Pick the rain date, or turn it off." }
        return missingTeam ?? missingMinutes
    }

    /// What is missing before it can be sent; nil once nothing is.
    /// `goesOut`: homes will read it. A draft can wait with its tax, and a day that is open stays as it is.
    private func missing(goesOut: Bool) -> String? {
        if let work = missingWork() { return work }
        if taxRateBp == nil { return "Enter the sales tax as a percent, like 8.7." }
        if let packageProblem { return packageProblem }
        if !hasPrice { return "Set at least one price." }
        if let unpriced { return "Give \(unpriced) a price, or choose the private quote." }
        if hasUnsaidCatalogTax { return "Say whether sales tax is in your catalog price." }
        return goesOut && !isTaxSaid ? "Say how much sales tax is inside your prices, or that this work isn't taxed." : nil
    }

    private var hasPrice: Bool {
        draft.prices.contains { !$0.label.trimmingCharacters(in: .whitespaces).isEmpty && ($0.needsLook || $0.priceCents != nil) }
    }

    /// The last step makes something homes can read: an offer always, a day unless it waits as a draft for now.
    private var goesOut: Bool {
        editing == nil && (offered != nil || list?.paidRoutes?.closedText == nil)
    }

    /// To the next step, once nothing is missing in this one.
    func next() {
        problem = step == .work ? missingWork() : missing(goesOut: goesOut)
        guard problem == nil else {
            asked += 1
            return
        }
        if let after = Step(rawValue: step.rawValue + 1) { step = after }
    }

    /// Makes the day, or changes the saved one; answers its id.
    func send(opens: Bool) async -> String? {
        guard busy == nil, teamRead.current, list?.canEdit == true else { return nil }
        problem = missing(goesOut: opens && goesOut)
        guard problem == nil else {
            // A draft saved from the first step can miss a price: the page goes to where that is.
            if editing == nil, missingWork() == nil { step = .prices }
            asked += 1
            return nil
        }
        busy = opens ? "open" : "draft"
        defer { busy = nil }
        do {
            if let editing, let saved {
                let fields = fields.keeping(saved.editableFields)
                let _: CrewDayDetailAnswer = try await sendOnceChecked(CrewDayCrewEndpoints.edit(day: editing, fields))
                changed()
                return editing
            }
            if let offered {
                let note = draft.note.trimmingCharacters(in: .whitespacesAndNewlines)
                var body = CrewDayOfferBody(businessId: businessId, fields: fields, note: note.isEmpty ? nil : note)
                if pool != nil { body.days = offerDays }
                let answer: CrewDayProposalAnswer = try await APIClient.shared.request(CrewDayCrewEndpoints.offer(toRequest: offered, body))
                changed()
                return answer.offer.id
            }
            var body = CrewDayFormBody(businessId: businessId, open: opens, fields: fields)
            if case let .repeating(dayId) = start { body.repeatOf = dayId }
            if case let .request(id) = start { body.requestId = id }
            let day: CrewDayDetailDTO = try await sendOnceChecked(CrewDayCrewEndpoints.create(body))
            changed()
            return day.id
        } catch {
            problem = CrewDayErrors.message(error)
            await askTeamAgain(after: error)
            if teamRead.replacing { asked += 1 }
            return nil
        }
    }

    private func changed() {
        original = draft
        NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
    }
}

extension CrewDayFormModel {
    /// Saves the prices and terms on the form for the next day of this kind of work. Its own action, never a side effect.
    func saveUsual() async {
        guard busy == nil, teamRead.current, !teamRead.replacing || team != nil else { return }
        usualSaid = nil
        guard taxRateBp != nil else {
            problem = "Enter the sales tax as a percent, like 8.7."
            return
        }
        if let packageProblem {
            problem = packageProblem
            return
        }
        await changeUsual(
            CrewDayCrewEndpoints.saveUsual(businessId: businessId, service: draft.service, usualFields),
            said: "Saved. Your next day of this kind starts from these."
        )
    }

    func forgetUsual() async {
        guard busy == nil else { return }
        await changeUsual(
            CrewDayCrewEndpoints.forgetUsual(businessId: businessId, service: draft.service),
            said: "Removed. Nothing on this form changed."
        )
    }

    private func changeUsual(_ endpoint: Endpoint, said: String) async {
        busy = "usual"
        problem = nil
        defer { busy = nil }
        do {
            _ = try await APIClient.shared.request(endpoint, as: EmptyResponse.self)
            let list: CrewDayListDTO = try await APIClient.shared.request(CrewDayCrewEndpoints.list(businessId: businessId))
            guard teamRead.current else { return }
            phase = .loaded(list)
            usualSaid = said
        } catch {
            if !closes(after: error) { problem = CrewDayErrors.message(error) }
        }
    }

    /// Back to an earlier step: everything filled in stays.
    func back(to earlier: Step? = nil) {
        problem = nil
        if let step = earlier ?? Step(rawValue: step.rawValue - 1) { self.step = step }
    }

    func denyTeamAccess() {
        calendarReview.answer(false) // it can name somebody of the team
        phase = .gone
    }

    var missingPart: String? {
        if draft.streetLabel.isEmpty || draft.center == nil { return "crewDay.form.address" }
        if draft.date == nil { return "crewDay.form.date" }
        if draft.hasRainDate, draft.rainDate == nil { return "crewDay.form.rainDate" }
        if missingTeam != nil { return "crewDay.form.team" }
        if missingMinutes != nil { return CrewDayFormMinutes.place }
        if packageProblem != nil { return "crewDay.form.prices" }
        return taxRateBp == nil || (hasPrice && unpriced == nil && !hasUnsaidCatalogTax) ? "crewDay.form.tax" : "crewDay.form.prices"
    }

    /// The offer as homes will read it.
    var preview: CrewDayOfferPreview.Offer {
        CrewDayOfferPreview.Offer(
            serviceLabel: list?.services.first { $0.key == draft.service }?.label ?? "",
            place: draft.streetLabel.isEmpty ? "Your street" : "\(draft.streetLabel), \(draft.city)",
            when: "\(draft.date.map(CrewDayClock.words(_:)) ?? "The date"), \(CrewDayClock.words(hour: draft.from)) to "
                + CrewDayClock.words(hour: draft.until),
            isGuaranteed: !draft.isConditional,
            minHomes: draft.minHomes,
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

// MARK: - Filling in

extension CrewDayFormModel {
    /// Another kind of work brings its own list of what is included, unless the crew wrote its own.
    func pick(service: String) {
        guard let list, service != draft.service else { return }
        let unchanged = given == terms
        resetPackageChoices()
        usualSaid = nil
        // It was said about the other work.
        draft.isNotTaxed = false
        // Untouched terms belong to the kind of work they came with: another kind starts from its own, or from none.
        if unchanged {
            let blank = Draft()
            draft.prices = blank.prices
            draft.addOns = blank.addOns
            draft.excluded = blank.excluded
            draft.isOutside = blank.isOutside
            draft.prepNote = blank.prepNote
            draft.tax = blank.tax
            draft.included = included(for: service, in: list).map(Line.init(text:))
            draft.service = service
            startFromUsual(list)
            return
        }
        // So was what a price is compared with.
        for index in draft.prices.indices {
            draft.prices[index].usualItemId = nil
            draft.prices[index].askAgain()
        }
        if draft.included.map(\.text) == included(for: draft.service, in: list) {
            draft.included = included(for: service, in: list).map(Line.init(text:))
        }
        draft.service = service
        startMinutes(list)
    }
}
