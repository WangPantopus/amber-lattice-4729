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
        var minutesPerHome = 45
        var capacity = 5
        var isConditional = false
        var minHomes = 3
        var decideBy: Date?
        var showsCount = true
        var isDiscoverable = false
        var replyHours = 24
        var tax = ""
        var included: [Line] = []
        var excluded = [Line(text: "Repairs need separate approval")]
        var isOutside = true
        var prepNote = ""
        var prices = [
            CrewDayPriceInput(label: "One story"), CrewDayPriceInput(label: "Two stories", needsLook: true)
        ]
        var addOns: [CrewDayPriceInput] = []
    }

    static let reach: [(value: Int, words: String)] = [
        (200, "Just this street"), (400, "A few blocks"), (800, "About half a mile")
    ]

    let businessId: String
    let start: CrewDayStart
    /// The saved day being changed; nil for a new one.
    let editing: String?
    private(set) var phase = CrewDayPhase<CrewDayListDTO>.loading
    private(set) var saved: CrewDayDetailDTO?
    var draft = Draft()
    private(set) var original = Draft()
    private(set) var jobs: [CrewDayJobsDTO.Job]?
    private(set) var busy: String?
    var problem: String?
    /// Says the invitation as homes will see it, before it opens.
    var isLooking = false

    init(businessId: String, start: CrewDayStart, editing: String?) {
        self.businessId = businessId
        self.start = start
        self.editing = editing
        if start == .remaining { draft.hasOtherWork = true }
    }

    var list: CrewDayListDTO? {
        phase.value
    }

    /// The day is open: its street, date and hours stay as homes agreed to them.
    var isOpenDay: Bool {
        ["open", "in_progress"].contains(saved?.status ?? "")
    }

    func can(_ field: String) -> Bool {
        guard isOpenDay, let saved else { return true }
        return saved.editableFields.contains(field)
    }

    var isDirty: Bool {
        draft != original
    }

    // MARK: Starting

    func load() async {
        guard list == nil else { return }
        do {
            let list: CrewDayListDTO = try await APIClient.shared.request(CrewDayCrewEndpoints.list(businessId: businessId))
            var from = editing
            if case let .repeating(dayId) = start { from = dayId }
            if let from {
                let day: CrewDayDetailDTO = try await APIClient.shared.request(CrewDayCrewEndpoints.day(from))
                draft = Self.draft(of: day, repeats: editing == nil)
                saved = editing == nil ? nil : day
            } else {
                begin(list)
            }
            original = draft
            phase = .loaded(list)
        } catch is CancellationError {
            return
        } catch {
            phase = .after(error, showing: phase)
        }
    }

    private func begin(_ list: CrewDayListDTO) {
        draft.service = list.services.first?.key ?? ""
        if case let .request(id) = start, let street = list.requests.first(where: { $0.id == id }) {
            draft.service = street.service
            draft.streetLabel = street.streetLabel
            draft.city = street.city
            draft.state = street.state
            draft.center = street.center
            draft.typed = "\(street.streetLabel), \(street.city)"
        }
        draft.included = included(for: draft.service, in: list).map(Line.init(text:))
        draft.capacity = min(draft.capacity, max(list.limits.capacity, 1))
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
        draft.minutesPerHome = form.minutesPerHome ?? 45
        draft.capacity = day.capacity
        draft.isConditional = form.commitment == "conditional"
        draft.minHomes = day.offer.minHomes ?? 3
        draft.decideBy = repeats ? nil : StorefrontTime.date(form.decideBy)
        draft.showsCount = form.showCount || !draft.isConditional
        draft.isDiscoverable = day.discoverable
        draft.replyHours = form.replyHours
        draft.tax = form.taxRateBp > 0 ? (Double(form.taxRateBp) / 100).formatted(.number.grouping(.never)) : ""
        draft.included = day.offer.included.map(Line.init(text:))
        draft.excluded = day.offer.excluded.map(Line.init(text:))
        draft.isOutside = day.offer.outsideOnly
        draft.prepNote = day.offer.prepNote ?? ""
        draft.prices = day.offer.priceOptions.map { price($0, repeats: repeats) }
        draft.addOns = day.offer.addOns.map { price($0, repeats: repeats) }
        return draft
    }

    private static func price(_ option: CrewDayOptionDTO, repeats: Bool) -> CrewDayPriceInput {
        CrewDayPriceInput(
            savedId: repeats ? nil : option.id,
            label: option.label,
            priceCents: option.needsLook ? nil : option.priceCents,
            needsLook: option.needsLook,
            usualItemId: option.usualItemId
        )
    }

    // MARK: Filling in

    /// Another kind of work brings its own list of what is included, unless the crew wrote its own.
    func pick(service: String) {
        guard let list, service != draft.service else { return }
        if draft.included.map(\.text) == included(for: draft.service, in: list) {
            draft.included = included(for: service, in: list).map(Line.init(text:))
        }
        draft.service = service
    }

    /// Homes see the street and the city, never the address that was picked.
    func pick(_ address: NormalizedAddress) {
        guard let latitude = address.latitude, let longitude = address.longitude else { return }
        let line = address.address ?? draft.typed
        let street = line.replacingOccurrences(of: #"^\s*\d+\S*\s+"#, with: "", options: .regularExpression)
        draft.streetLabel = street.split(separator: ",").first.map(String.init) ?? street
        draft.city = address.city ?? ""
        draft.state = address.state ?? ""
        draft.center = CrewDayPoint(latitude: latitude, longitude: longitude)
    }

    /// The crew's other jobs on the day, as hours, so only the time left is offered.
    func readJobs() async {
        jobs = nil
        guard draft.hasOtherWork, can("busy"), let date = draft.date else { return }
        let read: CrewDayJobsDTO? = try? await APIClient.shared.request(
            CrewDayCrewEndpoints.jobs(businessId: businessId, date: CrewDayClock.day(date))
        )
        guard !Task.isCancelled else { return }
        jobs = read?.jobs ?? []
        if draft.busy.isEmpty {
            draft.busy = (read?.jobs ?? []).map { Hours(from: CrewDayClock.time($0.start), until: CrewDayClock.time($0.end)) }
        }
    }

    /// How many homes fit in the time left, to say as they fill it in; the server has the last word.
    var fits: Int? {
        guard draft.hasOtherWork, draft.minutesPerHome > 0 else { return nil }
        let (from, until) = (CrewDayClock.minutes(draft.from), CrewDayClock.minutes(draft.until))
        let taken = draft.busy.reduce(0) { sum, job in
            sum + max(0, min(until, CrewDayClock.minutes(job.until)) - max(from, CrewDayClock.minutes(job.from)))
        }
        return max(0, (until - from - taken) / draft.minutesPerHome)
    }

    /// The sales tax as the server keeps it, in hundredths of a percent; nil while it isn't a number.
    var taxRateBp: Int? {
        let typed = draft.tax.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
        if typed.isEmpty { return 0 }
        // "inf" and "nan" are numbers to Swift, and no tax.
        guard let percent = Double(typed), (0...100).contains(percent) else { return nil }
        return Int((percent * 100).rounded())
    }

    func keeps(_ cents: Int) -> Int? {
        list.map { CrewDayOfferPreview.keeps(cents, taxBp: taxRateBp ?? 0, feePct: $0.feePct) }
    }

    // MARK: Sending

    /// What is missing before it can be sent; nil once nothing is.
    private func missing() -> String? {
        if draft.streetLabel.isEmpty || draft.center == nil {
            return "Pick an address on the street from the list, so homes nearby can find their price."
        }
        if draft.date == nil { return "Pick the date." }
        if taxRateBp == nil { return "Enter the sales tax as a percent, like 8.7." }
        let hasPrice = draft.prices
            .contains { !$0.label.trimmingCharacters(in: .whitespaces).isEmpty && ($0.needsLook || $0.priceCents != nil) }
        return hasPrice ? nil : "Set at least one price."
    }

    /// Shows the invitation as homes will see it, once nothing is missing.
    func look() {
        problem = missing()
        if problem == nil { isLooking = true }
    }

    func keepEditing() {
        isLooking = false
    }

    /// Makes the day, or changes the saved one; answers its id.
    func send(opens: Bool) async -> String? {
        guard busy == nil else { return nil }
        problem = missing()
        guard problem == nil else { return nil }
        busy = opens ? "open" : "draft"
        defer { busy = nil }
        do {
            if let editing, let saved {
                let fields = fields.keeping(saved.editableFields)
                _ = try await APIClient.shared.request(CrewDayCrewEndpoints.edit(day: editing, fields), as: CrewDayDetailAnswer.self)
                changed()
                return editing
            }
            var body = CrewDayFormBody(businessId: businessId, open: opens, fields: fields)
            if case let .repeating(dayId) = start { body.repeatOf = dayId }
            if case let .request(id) = start { body.requestId = id }
            let day: CrewDayDetailDTO = try await APIClient.shared.request(CrewDayCrewEndpoints.create(body))
            changed()
            return day.id
        } catch {
            isLooking = false
            problem = CrewDayErrors.message(error)
            return nil
        }
    }

    private func changed() {
        isLooking = false
        original = draft
        NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
    }

    private var fields: CrewDayFormBody.Fields {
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
        fields.minHomes = draft.isConditional ? min(draft.minHomes, draft.capacity) : nil
        fields.decideBy = draft.isConditional ? decideBy : nil
        fields.showCount = draft.isConditional && draft.showsCount
        fields.discoverable = draft.isDiscoverable
        fields.busy = draft.hasOtherWork
            ? draft.busy.map { CrewDayBusy(start: CrewDayClock.hour($0.from), end: CrewDayClock.hour($0.until)) } : []
        fields.minutesPerHome = .some(draft.hasOtherWork ? draft.minutesPerHome : nil)
        fields.replyHours = draft.replyHours
        fields.taxRateBp = taxRateBp ?? 0
        fields.included = Self.words(draft.included)
        fields.excluded = Self.words(draft.excluded)
        fields.outsideOnly = draft.isOutside
        fields.prepNote = draft.prepNote.trimmingCharacters(in: .whitespacesAndNewlines)
        fields.priceOptions = draft.prices
        fields.addOns = draft.addOns
        return fields
    }

    /// The deadline as it was saved, to the minute; six in the evening of a day picked here.
    private var decideBy: String? {
        guard let picked = draft.decideBy else { return nil }
        if let kept = saved?.form.decideBy, StorefrontTime.date(kept) == picked { return kept }
        return Self.sixInTheEvening(picked)
    }

    private static func words(_ lines: [Line]) -> [String] {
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
            decideBy: draft.decideBy.map(CrewDayClock.words(_:)),
            included: Self.words(draft.included),
            excluded: Self.words(draft.excluded),
            prepNote: draft.prepNote.trimmingCharacters(in: .whitespacesAndNewlines),
            outsideOnly: draft.isOutside,
            prices: (draft.prices.map { ($0, "") } + draft.addOns.map { ($0, "Extra: ") })
                .filter { !$0.0.label.trimmingCharacters(in: .whitespaces).isEmpty }
                .map { .init(label: $0.1 + $0.0.label, cents: $0.0.needsLook ? nil : $0.0.priceCents) },
            taxRateBp: taxRateBp ?? 0,
            feePct: list?.feePct
        )
    }
}
