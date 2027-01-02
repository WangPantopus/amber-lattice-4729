//
//  CrewDayFormDates.swift
//  Pantopus
//
//  What the server says about a date the crew picked: its other jobs then, and the days and hours the first paid days take.
//

import Foundation

/// One date and its hours, as the server was asked about them.
struct CrewDayHoursAsked: Equatable {
    let date: Date
    /// The visit's date, where this is the rain date for it.
    var rainFor: Date?
    let start: String
    let end: String
    /// The team that goes, what it brings and where to, where the business has teams.
    var team: [String: String] = [:]
}

/// Its answer. It is shown only while the form still says the same: under other hours it would be wrong.
struct CrewDayDateLook {
    let asked: CrewDayHoursAsked
    let read: CrewDayJobsDTO?
}

extension CrewDayFormModel {
    /// The visit's date and hours as the form says them; nil while there is no date to ask about.
    var visitAsked: CrewDayHoursAsked? {
        guard !isOpenDay, let date = draft.date else { return nil }
        let hours = (CrewDayClock.hour(draft.from), CrewDayClock.hour(draft.until))
        return CrewDayHoursAsked(date: date, start: hours.0, end: hours.1, team: jobsTeam?.query ?? [:])
    }

    var rainAsked: CrewDayHoursAsked? {
        guard draft.hasRainDate, can("rain_date"), let date = draft.rainDate else { return nil }
        let hours = (CrewDayClock.hour(draft.rainFrom), CrewDayClock.hour(draft.rainUntil))
        return CrewDayHoursAsked(date: date, rainFor: draft.date, start: hours.0, end: hours.1, team: jobsTeam?.query ?? [:])
    }

    var checkNow: CrewDayJobsDTO? {
        check.flatMap { $0.asked == visitAsked ? $0.read : nil }
    }

    var rainCheckNow: CrewDayJobsDTO? {
        rainCheck.flatMap { $0.asked == rainAsked ? $0.read : nil }
    }

    /// What takes this team's time on the day, as hours (the crew's, without teams); nil until it is read.
    var jobs: [CrewDayJobsDTO.Job]? {
        onDate?.jobs.filter { !$0.otherTeam }
    }

    /// The same times from this team's calendars outside Pantopus. They never go into the form's own busy hours.
    var calendarTimes: [CrewDayJobsDTO.Job] {
        onDate?.calendarTimes.filter { !$0.otherTeam } ?? []
    }

    /// Everything known of that day, to read.
    var taken: [CrewDayJobsDTO.Job]? {
        jobs.map { $0 + calendarTimes }
    }

    var rainTaken: [CrewDayJobsDTO.Job]? {
        onRainDate.map { ($0.jobs + $0.calendarTimes).filter { !$0.otherTeam } }
    }

    /// Other teams' jobs that day: shown, and no time of this one's.
    var otherTeamJobs: [CrewDayJobsDTO.Job] {
        onDate?.jobs.filter(\.otherTeam) ?? []
    }

    /// The first date an offer sent now can name; it moves with time, so the server may still say that it is too late.
    var firstOffered: Date? {
        guard let id = offered, let from = list?.requests.first(where: { $0.id == id })?.offerFrom else { return nil }
        return CrewDayClock.date(draft.isConditional ? from.conditional : from.guaranteed)
    }

    /// Set where the street this offer is for shares its offers: each home says what works for it, so an offer stands for days.
    var pool: CrewDayListDTO.Pool? {
        guard let id = offered else { return nil }
        return list?.requests.first { $0.id == id }?.pool
    }

    var offerDays: Int {
        get { draft.offerDays ?? pool?.days?.usual ?? CrewDayListDTO.Pool.usualDays }
        set { draft.offerDays = newValue }
    }

    /// Only the time left is offered: the jobs of that date fill the busy hours in, where the crew has other work.
    func readDate() async {
        onDate = nil
        guard let date = draft.date, !isOpenDay else { return }
        let picked = teamKey
        let read = await read(date)
        guard !Task.isCancelled, teamKey == picked, draft.date == date else { return }
        onDate = read ?? CrewDayJobsDTO.none
        if let rule = read?.rule { keepInside(rule, from: \.from, until: \.until) }
        if draft.hasOtherWork, can("busy"), draft.busy.isEmpty {
            draft.busy = (jobs ?? []).map { Hours(from: CrewDayClock.time($0.start), until: CrewDayClock.time($0.end)) }
        }
    }

    func readRainDate() async {
        onRainDate = nil
        guard draft.hasRainDate, can("rain_date"), let date = draft.rainDate else { return }
        let picked = teamKey
        let read = await read(date, rainFor: draft.date)
        guard !Task.isCancelled, teamKey == picked, draft.rainDate == date else { return }
        onRainDate = read
        if let rule = read?.rule { keepInside(rule, from: \.rainFrom, until: \.rainUntil) }
    }

    /// Daylight and the day's people for the hours as they stand. It only tells: nothing is held or refused.
    func readCheck() async {
        await ask(into: \.check, visitAsked)
    }

    func readRainCheck() async {
        await ask(into: \.rainCheck, rainAsked)
    }

    /// The hours go by while they are picked, so only those that stay are asked about.
    private func ask(into slot: ReferenceWritableKeyPath<CrewDayFormModel, CrewDayDateLook?>, _ asked: CrewDayHoursAsked?) async {
        guard let asked else {
            self[keyPath: slot] = nil
            return
        }
        try? await Task.sleep(for: .milliseconds(400))
        guard !Task.isCancelled else { return }
        let answer = await read(asked.date, rainFor: asked.rainFor, start: asked.start, end: asked.end)
        guard !Task.isCancelled else { return }
        self[keyPath: slot] = CrewDayDateLook(asked: asked, read: answer)
    }

    private func read(_ date: Date, rainFor visit: Date? = nil, start: String? = nil, end: String? = nil) async -> CrewDayJobsDTO? {
        guard teamRead.current, !teamRead.replacing || team != nil else { return nil }
        return try? await APIClient.shared.request(CrewDayCrewEndpoints.jobs(
            businessId: businessId,
            date: CrewDayClock.day(date),
            day: editing,
            rainFor: visit.map(CrewDayClock.day(_:)),
            start: start,
            end: end,
            team: jobsTeam
        ))
    }

    /// Hours nobody has chosen follow the date: a day that may end later starts on that. Chosen ones stay, with a note.
    private func keepInside(_ rule: CrewDayJobsDTO.Rule, from: WritableKeyPath<Draft, Date>, until: WritableKeyPath<Draft, Date>) {
        guard editing == nil, !rule.from.isEmpty, !rule.to.isEmpty else { return }
        let now = [CrewDayClock.hour(draft[keyPath: from]), CrewDayClock.hour(draft[keyPath: until])]
        guard now == startHours || now == givenHours else { return }
        let usual = Self.usualHours(from: rule.from, to: rule.to, in: limits)
        draft[keyPath: from] = CrewDayClock.time(usual.from)
        draft[keyPath: until] = CrewDayClock.time(usual.to)
        givenHours = [usual.from, usual.to]
    }
}
