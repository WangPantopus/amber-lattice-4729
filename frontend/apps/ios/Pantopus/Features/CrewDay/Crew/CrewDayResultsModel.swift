//
//  CrewDayResultsModel.swift
//  Pantopus
//
//  How a crew's finished days went, and what they cost it by its own word.
//

import Foundation
import Observation

@Observable
@MainActor
final class CrewDayResultsModel {
    let businessId: String
    /// Opened for one day, which may not be over yet.
    let wanted: String?
    private(set) var phase = CrewDayPhase<[CrewDayResultDTO]>.loading
    /// "Estimates turn into real amounts when payments settle."
    private(set) var words = ""
    private(set) var hasMore = false
    /// None from an older server, or where there is nothing settled.
    private(set) var seasons: CrewDaySeasonsDTO?
    /// Nil where an older server has none, or this person may not see reviews.
    private(set) var guests: CrewDayGuestRatingsDTO?
    /// The day that was asked for isn't one of this crew's.
    private(set) var isMissing = false
    private(set) var busy: String?
    private(set) var problem: String?
    var toast: ToastMessage?
    var shownId: String?
    /// The day whose costs are being written.
    var costs: CrewDayResultDTO?
    private var next: String?
    /// Every earlier day was read: reading the newest again doesn't bring the button back.
    private var readAll = false
    /// Counts what was asked for, each kind by itself, and every refusal: an older answer that comes late brings nothing back.
    private var turns: [Part: Int] = [:]

    private enum Part: CaseIterable { case days, seasons, guests }

    private func begin(_ part: Part) -> Int {
        turns[part, default: 0] += 1
        return turns[part, default: 0]
    }

    init(businessId: String, wanted: String?) {
        self.businessId = businessId
        self.wanted = wanted
        shownId = wanted
    }

    var days: [CrewDayResultDTO] {
        phase.value ?? []
    }

    var shown: CrewDayResultDTO? {
        days.first { $0.id == shownId } ?? days.first
    }

    func load() async {
        // Also while the costs are being written: the sheet keeps its own words, and a refusal closes it.
        guard busy == nil else { return }
        let turn = begin(.days)
        do {
            async let list: CrewDayResultsDTO = APIClient.shared.request(CrewDayCrewEndpoints.results(businessId: businessId))
            let one = try await wantedDay()
            let read = try await list
            guard turn == turns[.days] else { return }
            words = read.text
            // Earlier days that were opened stay; what is read again takes the place of what stood there.
            var all = read.days
            let lost = one == nil ? wanted : nil
            for day in days where !all.contains(where: { $0.id == day.id }) && day.id != one?.id && day.id != lost {
                all.append(day)
            }
            if let one {
                if let at = all.firstIndex(where: { $0.id == one.id }) { all[at] = one } else { all.insert(one, at: 0) }
            }
            if next == nil, !readAll { next = read.nextBefore }
            hasMore = next != nil
            problem = nil
            phase = .loaded(all)
            if let id = costs?.id, !all.contains(where: { $0.id == id }) { costs = nil }
        } catch is CancellationError {
            return
        } catch {
            guard turn == turns[.days] || CrewDayErrors.deniesAccess(error) else { return }
            fail(error)
        }
    }

    private func wantedDay() async throws -> CrewDayResultDTO? {
        guard let wanted else { return nil }
        do {
            let answer: CrewDayResultAnswer = try await APIClient.shared.request(CrewDayCrewEndpoints.result(day: wanted))
            let isTheirs = answer.result.businessUserId.map { $0 == businessId } ?? true
            isMissing = !isTheirs
            return isTheirs ? answer.result : nil
        } catch where CrewDayErrors.isGone(error) {
            isMissing = true
            return nil
        }
    }

    /// Somebody who may not see money any more: what was open before goes too.
    private func fail(_ error: any Error) {
        let after = CrewDayPhase.after(error, showing: phase)
        if after.isRefused {
            costs = nil
            seasons = nil
            guests = nil
            (next, readAll, hasMore) = (nil, false, false)
            Part.allCases.forEach { _ = begin($0) }
        }
        problem = after.value == nil ? nil : CrewDayErrors.message(error)
        phase = after
    }

    func loadSeasons() async {
        guard phase.value != nil else { return }
        let turn = begin(.seasons)
        do {
            let read: CrewDaySeasonsDTO = try await APIClient.shared.request(CrewDayCrewEndpoints.seasons(businessId: businessId))
            if turn == turns[.seasons] { seasons = read }
        } catch {
            if CrewDayErrors.deniesAccess(error) { seasons = nil }
        }
    }

    func loadGuests() async {
        guard phase.value != nil else { return }
        let turn = begin(.guests)
        do {
            let read: CrewDayGuestRatingsDTO = try await APIClient.shared.request(
                CrewDayCrewEndpoints.guestRatings(businessId: businessId)
            )
            if turn == turns[.guests] { guests = read }
        } catch {
            if CrewDayErrors.deniesAccess(error) { guests = nil }
        }
    }

    func more() async {
        guard let from = next, busy == nil else { return }
        busy = "more"
        let turn = begin(.days)
        defer { busy = nil }
        do {
            let list: CrewDayResultsDTO = try await APIClient.shared.request(CrewDayCrewEndpoints.results(
                businessId: businessId,
                before: from
            ))
            guard turn == turns[.days] else { return }
            phase = .loaded(days + list.days.filter { day in !days.contains { $0.id == day.id } })
            next = list.nextBefore
            readAll = next == nil
            hasMore = next != nil
            problem = nil
        } catch {
            fail(error)
        }
    }

    /// The form saves all of it at once, so it opens on what stands there now: somebody else may have added to it.
    func openCosts(of day: CrewDayResultDTO) async {
        guard busy == nil else { return }
        busy = "open"
        let turn = begin(.days)
        problem = nil
        defer { busy = nil }
        do {
            let answer: CrewDayResultAnswer = try await APIClient.shared.request(CrewDayCrewEndpoints.result(day: day.id))
            guard turn == turns[.days] else { return }
            put(answer.result)
            costs = answer.result
        } catch {
            fail(error)
        }
    }

    /// Answers what went wrong, or nil.
    func save(_ body: CrewDayOwnCostsBody, day id: String) async -> String? {
        guard busy == nil else { return nil }
        busy = "save"
        let turn = begin(.days)
        defer { busy = nil }
        do {
            let answer: CrewDayResultAnswer = try await APIClient.shared.request(CrewDayCrewEndpoints.setCosts(day: id, body))
            guard turn == turns[.days] else { return nil }
            put(answer.result)
            costs = nil
            Task { await loadSeasons() }
            toast = ToastMessage(text: body.isEmpty ? "Taken away." : "Saved. Only people who see money here can read it.", kind: .success)
            return nil
        } catch {
            if CrewDayErrors.deniesAccess(error) { fail(error) }
            return CrewDayErrors.message(error)
        }
    }

    private func put(_ result: CrewDayResultDTO) {
        phase = .loaded(days.map { $0.id == result.id ? result : $0 })
    }
}
