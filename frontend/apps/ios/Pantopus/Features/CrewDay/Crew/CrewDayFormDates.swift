//
//  CrewDayFormDates.swift
//  Pantopus
//
//  What the server says about a date the crew picked: its other jobs then, and the days and hours the first paid days take.
//

import Foundation

extension CrewDayFormModel {
    /// The crew's other jobs on the day, as hours; nil until they are read.
    var jobs: [CrewDayJobsDTO.Job]? {
        onDate?.jobs
    }

    var rainJobs: [CrewDayJobsDTO.Job]? {
        onRainDate?.jobs
    }

    /// The first date an offer sent now can name; it moves with time, so the server may still say that it is too late.
    var firstOffered: Date? {
        guard let id = offered, let from = list?.requests.first(where: { $0.id == id })?.offerFrom else { return nil }
        return CrewDayClock.date(draft.isConditional ? from.conditional : from.guaranteed)
    }

    /// The street this offer is for shares its offers: each home says what works for it, so an offer stands for days.
    var isForPool: Bool {
        pool != nil
    }

    /// How long the offer may stand, the longest first.
    var offerDays: [Int] {
        guard let days = pool?.days, days.least > 0, days.usual >= days.least else { return [14, 10, 7, 5, 3] }
        return Set([14, 10, 7, 5, 3].filter { (days.least...days.usual).contains($0) } + [days.least, days.usual]).sorted(by: >)
    }

    private var pool: CrewDayRequestDTO.Pool? {
        offered.flatMap { id in list?.requests.first { $0.id == id } }?.pool
    }

    /// Only the time left is offered: the jobs of that date fill the busy hours in, where the crew has other work.
    func readDate() async {
        onDate = nil
        guard let date = draft.date, !isOpenDay else { return }
        let read = await read(date)
        guard !Task.isCancelled, draft.date == date else { return }
        onDate = read ?? CrewDayJobsDTO.none
        if let rule = read?.rule { keepInside(rule, from: \.from, until: \.until) }
        if draft.hasOtherWork, can("busy"), draft.busy.isEmpty {
            draft.busy = (read?.jobs ?? []).map { Hours(from: CrewDayClock.time($0.start), until: CrewDayClock.time($0.end)) }
        }
    }

    func readRainDate() async {
        onRainDate = nil
        guard draft.hasRainDate, can("rain_date"), let date = draft.rainDate else { return }
        let read = await read(date, rainFor: draft.date)
        guard !Task.isCancelled, draft.rainDate == date else { return }
        onRainDate = read
        if let rule = read?.rule { keepInside(rule, from: \.rainFrom, until: \.rainUntil) }
    }

    private func read(_ date: Date, rainFor visit: Date? = nil) async -> CrewDayJobsDTO? {
        try? await APIClient.shared.request(CrewDayCrewEndpoints.jobs(
            businessId: businessId,
            date: CrewDayClock.day(date),
            day: editing,
            rainFor: visit.map(CrewDayClock.day(_:))
        ))
    }

    /// Hours nobody has chosen follow the date: a day that may end later starts on that. Chosen ones stay, with a note.
    private func keepInside(_ rule: CrewDayJobsDTO.Rule, from: WritableKeyPath<Draft, Date>, until: WritableKeyPath<Draft, Date>) {
        guard editing == nil, !rule.from.isEmpty, !rule.to.isEmpty else { return }
        let now = [CrewDayClock.hour(draft[keyPath: from]), CrewDayClock.hour(draft[keyPath: until])]
        guard now == startHours || now == givenHours else { return }
        draft[keyPath: from] = CrewDayClock.time(rule.from)
        draft[keyPath: until] = CrewDayClock.time(rule.to)
        givenHours = [rule.from, rule.to]
    }
}
