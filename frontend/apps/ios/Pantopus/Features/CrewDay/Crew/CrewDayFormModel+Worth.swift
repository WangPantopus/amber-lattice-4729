//
//  CrewDayFormModel+Worth.swift
//  Pantopus
//
//  What a price is compared with: the crew's word that a catalog service is the same work, and its minutes for one trip.
//  The server works everything out.
//

import Foundation

extension CrewDayFormModel.Draft {
    var trip: CrewDayTrip {
        get { CrewDayTrip(driveMinutes: Self.minutes(drive), setupMinutes: Self.minutes(setup)) }
        set {
            drive = newValue.driveMinutes.map(String.init) ?? ""
            setup = newValue.setupMinutes.map(String.init) ?? ""
        }
    }

    private static func minutes(_ typed: String) -> Int? {
        Int(typed).map { min(240, $0) }
    }
}

extension CrewDayFormModel {
    func keeps(_ cents: Int) -> Int? {
        guard !draft.conditions.hasTerms, saved?.hasTripConditions != true else { return nil }
        return list.map { CrewDayOfferPreview.keeps(cents, taxBp: taxRateBp ?? 0, feePct: $0.feePct) }
    }

    /// The prices as they are sent: a tax that was said here goes for all of them, and so do the trip's minutes.
    var sentPrices: [CrewDayPriceInput] {
        let trip = draft.trip
        return currentPrices.map { price in
            var price = price
            guard price.isCompared else { return price }
            if case let .said(cents, tax) = price.sameWork {
                price.sameWork = .said(priceCents: cents, tax: draft.isNotTaxed ? "none" : tax == "none" ? nil : tax)
            }
            if !trip.isEmpty { price.trip = .some(trip) } else if !original.trip.isEmpty { price.trip = .some(nil) }
            return price
        }
    }

    /// The crew said "the same work" of a price, and not yet whether tax is in it.
    var hasUnsaidCatalogTax: Bool {
        sentPrices.contains { price in
            guard price.isCompared, case let .said(_, tax) = price.sameWork else { return false }
            return tax == nil
        }
    }

    /// Only what counts for it: a changed street or note asks for nothing again. Nil without a price to compare.
    var worthAsked: CrewDayWorthItBody? {
        guard !draft.conditions.hasTerms, saved?.hasTripConditions != true else { return nil }
        let prices = sentPrices.filter { $0.isCompared && $0.priceCents != nil }.map { price in
            var price = price
            // What stands from before counts as said: nothing is kept of this.
            if price.sameWork == .unsaid, let tax = price.usual?.tax {
                price.sameWork = .said(priceCents: price.priceCents ?? 0, tax: tax)
            }
            return price
        }
        guard !prices.isEmpty else { return nil }
        let all = fields
        var asked = CrewDayFormBody.Fields()
        asked.service = all.service
        asked.taxRateBp = all.taxRateBp
        asked.notTaxed = draft.isNotTaxed
        asked.commitment = all.commitment
        asked.minHomes = all.minHomes
        asked.capacity = all.capacity
        asked.minutesPerHome = all.minutesPerHome
        asked.priceOptions = prices
        return CrewDayWorthItBody(fields: asked, crewDayId: editing)
    }
}

/// The form as it stands, for `POST /business/:id/worth`.
struct CrewDayWorthItBody: Encodable, Hashable {
    let fields: CrewDayFormBody.Fields
    /// A day that exists, for who reserved already.
    let crewDayId: String?

    private enum CodingKeys: String, CodingKey {
        case crewDayId = "crew_day_id"
    }

    func encode(to encoder: any Encoder) throws {
        try fields.encode(to: encoder)
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(crewDayId, forKey: .crewDayId)
    }
}

/// The form keeps selected price rows by local identity. The server assigns new option IDs when it saves.
struct CrewDayTripDraft: Hashable {
    var asksProceeds = false
    var minProceeds: Int?
    var alsoHomes = false
    var stops = ""
    var minutes = ""
    var travel = ""
    var stories = Set<Int>()
    var prices = Set<UUID>()
    var needsPrices = false
    var removed = false

    init() {}

    init(_ terms: CrewDayTripTerms, options: [CrewDayOptionDTO], prices: [CrewDayPriceInput]) {
        minProceeds = terms.minProceedsCents
        asksProceeds = minProceeds != nil
        stops = terms.maxStops.map(String.init) ?? ""
        minutes = terms.minutes.map(String.init) ?? ""
        travel = terms.travelMinutes.map(String.init) ?? ""
        stories = Set(terms.stories ?? [])
        if let packages = terms.packages {
            self.prices = Set(zip(options, prices).compactMap { option, price in packages.contains(option.id) ? price.id : nil })
            needsPrices = packages.isEmpty || self.prices.count != packages.count
        }
    }

    var hasTerms: Bool {
        asksProceeds || !stops.isEmpty || !minutes.isEmpty || !travel.isEmpty || !stories.isEmpty || !prices.isEmpty || needsPrices
    }

    var needsHomes: Bool {
        !asksProceeds || alsoHomes
    }

    func apply(to fields: inout CrewDayFormBody.Fields) {
        guard hasTerms else {
            if removed { fields.worth = .some(nil) }
            return
        }
        var terms = CrewDayTripTerms()
        if asksProceeds {
            terms.minProceedsCents = minProceeds
            if !alsoHomes { fields.minHomes = .some(nil) }
            fields.decideBy = nil
        }
        terms.maxStops = Int(stops)
        terms.minutes = Int(minutes)
        terms.travelMinutes = Int(travel)
        if !stories.isEmpty { terms.stories = stories.sorted() }
        if !prices.isEmpty, var rows = fields.priceOptions {
            var ids: [String] = []
            for index in rows.indices where prices.contains(rows[index].id) {
                let id = rows[index].savedId ?? rows[index].id.uuidString
                rows[index].savedId = id
                ids.append(id)
            }
            fields.priceOptions = rows
            terms.packages = ids
        }
        fields.worth = .some(terms)
    }
}

extension CrewDayFormModel {
    var sameEditor: Bool {
        let now = CrewDayReports.shared.asked
        return teamRead.current && now.account != nil && now.account == formReader.account && now.session == formReader.session
    }

    var tripControls: CrewDayTripControls? {
        guard sameEditor, !isGap, !isOpenDay, let controls = list?.worthControls else { return nil }
        if let editing {
            guard let saved, saved.id == editing, saved.businessUserId == businessId, saved.canEdit,
                  saved.editableFields.contains("worth") else { return nil }
        }
        return controls
    }

    var fixedPrices: [CrewDayPriceInput] {
        currentPrices.filter { !$0.needsLook && ($0.priceCents ?? 0) > 0 && !$0.label.trimmingCharacters(in: .whitespaces).isEmpty }
    }

    var asksStories: Bool {
        ["gutter_cleaning", "window_washing"].contains(draft.service)
    }

    /// Minutes still available after the other jobs, with overlaps counted once.
    private var routeMinutes: Int {
        let end = CrewDayClock.minutes(draft.until)
        var cursor = CrewDayClock.minutes(draft.from)
        var free = 0
        if draft.hasOtherWork {
            for item in draft.busy.sorted(by: { $0.from < $1.from }) {
                free += max(0, min(end, CrewDayClock.minutes(item.from)) - cursor)
                cursor = max(cursor, CrewDayClock.minutes(item.until))
            }
        }
        return free + max(0, end - cursor)
    }

    var missingMinimum: String? {
        let trip = draft.conditions
        guard trip.asksProceeds else { return nil }
        guard tripControls?.leastProceeds == true, draft.isConditional else { return "Check the trip minimum again." }
        guard let amount = trip.minProceeds, (1...10_000_000).contains(amount) else {
            return "Enter a minimum of $0.01 to $100,000."
        }
        if trip.alsoHomes, draft.capacity < 2 || draft.minHomes < 2 || draft.minHomes > draft.capacity {
            return "Choose a home minimum within the number of stops."
        }
        return nil
    }

    func missingConditions(template: Bool = false) -> String? {
        let trip = draft.conditions
        let replacing = template ? usual?.worth != nil || usual?.worthText != nil
            : saved?.hasTripConditions == true && saved?.editableFields.contains("worth") == true
        guard trip.hasTerms || trip.removed || replacing else { return nil }
        guard tripControls != nil else { return "Trip conditions aren't available. Reload before changing them." }
        if let missingMinimum { return missingMinimum }
        if replacing, !trip.hasTerms, !trip.removed { return "Review the saved conditions or choose to remove them." }
        if let issue = missingRoute(template: template) { return issue }
        let prices = fixedPrices.filter { trip.prices.isEmpty || trip.prices.contains($0.id) }
        if trip.needsPrices || (!trip.prices.isEmpty && prices.count != trip.prices.count) {
            return "A selected price changed. Choose the fixed prices again."
        }
        if !trip.stories.isEmpty, !asksStories || prices.isEmpty || !trip.stories.isSubset(of: [1, 2, 3]) {
            return "Choose stories covered by the fixed prices for this work."
        }
        return nil
    }

    private func missingRoute(template: Bool) -> String? {
        let trip = draft.conditions
        let homes = draft.isConditional && trip.needsHomes ? draft.minHomes : 1
        if !trip.stops.isEmpty {
            guard let stops = Int(trip.stops), stops >= homes, stops <= draft.capacity else {
                return "The stop limit must cover the minimum and fit the route capacity."
            }
        }
        let available = template ? 1439 : routeMinutes
        if !trip.minutes.isEmpty {
            guard let total = Int(trip.minutes), total >= 15, total <= available else {
                return "Allow at least 15 minutes within the available time."
            }
            if !template, !saysMinutes || minutes == nil || (minutes ?? 0) > total / max(homes, 1) {
                return "Check the minutes per home against the time for the whole route."
            }
        }
        if !trip.travel.isEmpty {
            guard let drive = Int(trip.travel), drive >= 0, drive <= (Int(trip.minutes) ?? available) else {
                return "Travel time must fit within the route."
            }
        }
        return nil
    }
}

extension CrewDayFormModel {
    /// Keep the trip and its assignment for comparison, without retaining the source day's homes for a repeat.
    struct Source: Equatable {
        let form: CrewDayDetailDTO.Form
        let hasTerms: Bool
        let editable: [String]
        let assigned: [String]
        let team: CrewDayDayTeamDTO?
        let status: String
        let capacity: Int
        let discoverable: Bool
        let offer: CrewDayOfferDTO

        init(_ day: CrewDayDetailDTO) {
            form = day.form
            hasTerms = day.hasTripConditions
            editable = day.editableFields
            assigned = day.assignedUserIds
            team = day.team
            status = day.status
            capacity = day.capacity
            discoverable = day.discoverable
            offer = day.offer
        }
    }

    var sourceId: String? {
        if case let .repeating(id) = start { return id }
        return editing
    }

    func permits(_ day: CrewDayDetailDTO, on list: CrewDayListDTO) -> Bool {
        guard !day.id.isEmpty, day.id == sourceId, day.businessUserId == businessId, day.canEdit else { return false }
        guard case .repeating = start else { return day.id == editing }
        guard editing == nil, day.can.repeat else { return false }
        guard day.hasTripConditions else { return true }
        guard let terms = day.form.worth, let controls = list.worthControls,
              let lines = day.form.worthText, !lines.isEmpty,
              lines.allSatisfy({ !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }) else { return false }
        return terms.minProceedsCents == nil || controls.leastProceeds
    }

    func permitsRequest(on list: CrewDayListDTO) -> Bool {
        guard let asker else { return true }
        let requests = list.requests.filter { $0.id == asker }
        guard !asker.isEmpty, requests.count == 1, let request = requests.first, !request.service.isEmpty,
              list.services.filter({ $0.key == request.service }).count == 1 else { return false }
        let readiness = list.readiness
        if offered != nil {
            let ready = readiness.canOffer ?? (readiness.ready && readiness.documentsVerified != false)
            let early = request.pool != nil && readiness.missing == ["set_up_payouts"] && readiness.documentsVerified == true
            return request.canOffer && (ready || early)
        }
        return readiness.ready && !request.offers.contains { ["pending", "chosen"].contains($0.status) }
    }

    private func sameSource(on list: CrewDayListDTO) async throws -> Bool {
        guard let sourceId else { return source == nil }
        let day: CrewDayDetailDTO = try await APIClient.shared.request(
            CrewDayCrewEndpoints.day(sourceId), expectedSessionGeneration: formReader.session
        )
        guard sameEditor, permits(day, on: list) else { throw APIError.forbidden() }
        return source == Source(day)
    }

    /// Recheck the source even after a temporary list failure. A day-level refusal still closes the editor.
    private func currentTerms(_ list: CrewDayListDTO) async throws -> Bool {
        let fresh: CrewDayListDTO
        do {
            fresh = try await APIClient.shared.request(
                CrewDayCrewEndpoints.list(businessId: businessId), expectedSessionGeneration: formReader.session
            )
        } catch {
            guard sameEditor, !CrewDayErrors.deniesAccess(error), !Task.isCancelled else { throw error }
            guard try await sameSource(on: list) else { return false }
            throw error
        }
        guard sameEditor, fresh.canEdit else { throw APIError.forbidden() }
        guard try await sameSource(on: fresh), fresh.worthControls == list.worthControls,
              fresh.templates?.filter({ $0.service == draft.service }) == list.templates?.filter({ $0.service == draft.service }),
              fresh.limits == list.limits, fresh.pilot == list.pilot, fresh.holdTexts == list.holdTexts,
              fresh.feePct == list.feePct, !draft.service.isEmpty else { return false }
        let services = fresh.services.filter { $0.key == draft.service }
        guard services.count == 1, services == list.services.filter({ $0.key == draft.service }) else { return false }
        guard let asker else { return true }
        let streets = fresh.requests.filter { $0.id == asker }
        return permitsRequest(on: fresh) && streets.first?.service == draft.service
            && streets == list.requests.filter { $0.id == asker } && fresh.readiness == list.readiness
    }

    /// Recheck a visible editor without replacing what the person typed while access is unchanged.
    func checkEditorOnReturn() async {
        guard let list else { return }
        guard sameEditor else { return denyTeamAccess() }
        do {
            let unchanged = try await currentTerms(list)
            guard self.list == list, !Task.isCancelled else { return }
            guard unchanged, try await sameRoster() else { return requireReload() }
        } catch {
            if CrewDayErrors.deniesAccess(error) { return denyTeamAccess() }
            if let changed = error as? CrewDayNotStarted { problem = changed.words }
        }
    }

    /// Re-read the editor's own controls and the exact terms behind the form, never advance approval.
    func checkConditions(template: Bool) async throws -> Bool {
        guard sameEditor, let list, list.canEdit else { return false }
        let before = draft
        guard try await currentTerms(list), try await sameRoster() else { return false }
        if !template, missingTeam != nil { return false }
        return before == draft && self.list == list && sameEditor && !Task.isCancelled
    }

    func applySavedConditions(_ day: CrewDayDetailDTO, list: CrewDayListDTO) {
        guard let terms = day.form.worth, let controls = list.worthControls,
              terms.minProceedsCents == nil || controls.leastProceeds,
              editing == nil || day.editableFields.contains("worth") else { return }
        draft.conditions = CrewDayTripDraft(terms, options: day.offer.priceOptions, prices: draft.prices)
        draft.conditions.alsoHomes = day.offer.minHomes != nil
    }

    func applyUsualConditions(_ template: CrewDayTemplateDTO, list: CrewDayListDTO) {
        guard !isGap, sameEditor, let controls = list.worthControls,
              let terms = template.worth, terms.minProceedsCents == nil || controls.leastProceeds else { return }
        draft.conditions = CrewDayTripDraft(terms, options: template.priceOptions, prices: draft.prices)
        if draft.conditions.asksProceeds { draft.isConditional = true }
    }
}
