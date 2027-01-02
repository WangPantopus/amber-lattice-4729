//
//  CrewDayFormModel+Version.swift
//  Pantopus
//
//  Changing a saved day beside somebody else who may change it too. Only what was typed here is sent, never the rest of the form
//  as it once stood, and nothing goes out once the day is another one than the form began with.
//

import Foundation

extension CrewDayFormModel {
    static let behindWords = "Somebody changed this day while you were typing. Nothing was saved."

    /// The form as it would be sent, by the server's names. What isn't said is left out.
    func values() throws -> [String: NSObject] {
        let read = try JSONSerialization.jsonObject(with: JSONEncoder().encode(fields))
        guard let values = read as? [String: NSObject] else { throw APIError.invalidResponse }
        // The team has its own way: it goes along only where somebody picked it (`teamToSend`).
        return values.filter { !["team_id", "equipment_ids"].contains($0.key) }
    }

    /// The names of what was changed here, with what the server works out anew beside them.
    private func changedNames(_ now: [String: NSObject]) -> Set<String> {
        guard let began else { return Set(now.keys) }
        var names = Set(now.keys.filter { now[$0] != began[$0] })
        // The word that nothing is taxed belongs to the rate.
        if names.contains("not_taxed") { names.insert("tax_rate_bp") }
        // Another date or hour would give the day a new deadline: the one on the form stays.
        if !names.isDisjoint(with: ["service_date", "window_start", "commitment"]) { names.formUnion(["decide_by", "min_homes"]) }
        return names
    }

    /// Saves what was typed. The day is read first, and a day that somebody else changed is left alone.
    func saveChanges(_ day: String) async throws {
        guard let saved else { throw APIError.notFound }
        if try await isSavedAlready() { return }
        let names = try changedNames(values())
        guard !names.isEmpty || teamToSend != nil else { return }
        var body = CrewDayEditBody(fields: fields.keeping(saved.editableFields.filter(names.contains)))
        body.version = saved.form.version
        do {
            let _: CrewDayDetailAnswer = try await sendOnceChecked(CrewDayCrewEndpoints.edit(day: day, body))
        } catch {
            if ["CHANGED", "NOT_EDITABLE"].contains(CrewDayErrors.code(error) ?? "") { isBehind = true }
            // Its answer got lost, and it may have arrived all the same. Where that can't be read either, the first fault stays.
            guard CrewDayErrors.leavesOpen(error), await (try? isSavedAlready()) == true else { throw error }
        }
    }

    /// Reads the day as it stands. Throws where it isn't the one this form began with. True where all that was typed stands there:
    /// an earlier save arrived, and only its answer was lost.
    func isSavedAlready() async throws -> Bool {
        guard let editing, let saved else { return false }
        let session = CrewDayReports.shared.asked.session
        let list: CrewDayListDTO = try await APIClient.shared.request(
            CrewDayCrewEndpoints.list(businessId: businessId), expectedSessionGeneration: session
        )
        let day: CrewDayDetailDTO = try await APIClient.shared.request(
            CrewDayCrewEndpoints.day(editing), expectedSessionGeneration: session
        )
        guard list.canEdit, day.canEdit else {
            denyTeamAccess()
            throw CancellationError()
        }
        let fresh = CrewDayFormModel(businessId: businessId, start: start, editing: editing)
        fresh.take(day, list)
        // Whether the form asks for minutes goes by it.
        fresh.teams = teams
        fresh.stand(on: list)
        if let now = fresh.began, now == began, day.status == saved.status, day.form.version == saved.form.version,
           Set(day.editableFields) == Set(saved.editableFields), day.team == saved.team,
           Set(day.assignedUserIds) == Set(saved.assignedUserIds) {
            return false
        }
        if let now = fresh.began, try stands(in: now), isTeamThere(day) { return true }
        isBehind = true
        throw CrewDayNotStarted(words: Self.behindWords)
    }

    /// Everything typed here reads the same there. A new price has no number yet, so the numbers don't count.
    private func stands(in now: [String: NSObject]) throws -> Bool {
        let mine = try values()
        let names = changedNames(mine)
        return !(names.isEmpty && teamToSend == nil) && names.allSatisfy { Self.unnumbered(mine[$0]) == Self.unnumbered(now[$0]) }
    }

    private func isTeamThere(_ day: CrewDayDetailDTO) -> Bool {
        guard let team = teamToSend else { return true }
        return day.team?.id == team.id && team.equipment.map(Set.init) == day.team.map { Set($0.equipment.map(\.id)) }
    }

    private static func unnumbered(_ value: NSObject?) -> NSObject? {
        guard let rows = value as? [[String: NSObject]] else { return value }
        return rows.map { $0.filter { $0.key != "id" } } as NSArray
    }

    /// The form anew, from the day as it stands now. Nil, with its reason, where it can't be read: then this one stays.
    func newVersion() async -> CrewDayFormModel? {
        guard busy == nil, isBehind else { return nil }
        let fresh = CrewDayFormModel(businessId: businessId, start: start, editing: editing)
        await fresh.load()
        guard !Task.isCancelled, teamRead.isSameReader else { return nil }
        if fresh.phase.isRefused {
            denyTeamAccess()
            return nil
        }
        guard fresh.list != nil else {
            problem = "We couldn't load the new version. What you typed is still here. Check your connection and try again."
            return nil
        }
        fresh.news = "This is the version as it stands now. Check it before you save."
        return fresh
    }

    /// A saved day's form, to change it or to start another like it: a repeat takes a new date, not its old jobs.
    static func draft(of day: CrewDayDetailDTO, repeats: Bool) -> Draft {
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
}
