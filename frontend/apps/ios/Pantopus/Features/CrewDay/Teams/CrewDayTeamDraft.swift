//
//  CrewDayTeamDraft.swift
//  Pantopus
//
//  A team while it is made or changed: what the server holds, as the fields show it, and what is sent back.
//

import Foundation

struct CrewDayTeamDraft: Equatable {
    struct Hours: Identifiable, Equatable {
        let id = UUID()
        var from: Date
        var until: Date
    }

    struct Off: Identifiable, Equatable {
        let id = UUID()
        var from: Date?
        var to: Date?
    }

    /// Made here for a new team, so a second tap or a lost answer makes no second one.
    let id: String
    let isNew: Bool
    private let updatedAt: String?
    var name = ""
    var people: Set<String> = []
    var equipment: Set<String> = []
    var services: Set<String> = []
    /// Services with a last date, and that date once picked. Without one they have no end.
    var ending: Set<String> = []
    var lasts: [String: Date] = [:]
    var anyHours = true
    /// Monday first.
    var week = [[Hours]](repeating: [], count: 7)
    var daysOff: [Off] = []
    var hasArea = false
    var typed = ""
    var latitude: Double?
    var longitude: Double?
    var radius = 5000
    var reach = 400
    /// Typed; never filled in with a number of ours.
    var minutes = ""

    init(team: CrewDayTeamsDTO.Team?) {
        isNew = team == nil
        id = team?.id ?? UUID().uuidString.lowercased()
        updatedAt = team?.updatedAt
        guard let team else { return }
        name = team.name
        people = Set(team.people.map(\.id))
        equipment = Set(team.equipmentIds)
        services = Set(team.work.map(\.service))
        for work in team.work {
            guard let until = CrewDayClock.date(work.until) else { continue }
            ending.insert(work.service)
            lasts[work.service] = until
        }
        if let hours = team.hours {
            anyHours = false
            for (day, spans) in hours {
                guard let number = Int(day), week.indices.contains(number - 1) else { continue }
                week[number - 1] = spans.map { Hours(from: CrewDayClock.time($0.start), until: CrewDayClock.time($0.end)) }
            }
        }
        daysOff = team.daysOff.map { Off(from: CrewDayClock.date($0.from), to: CrewDayClock.date($0.to)) }
        if let area = team.area {
            hasArea = true
            (latitude, longitude, radius) = (area.latitude, area.longitude, area.radiusM)
        }
        if team.reachM > 0 { reach = team.reachM }
        minutes = team.minutesBetween.map(String.init) ?? ""
    }

    /// What must be said before it can be sent; the server judges the rest, in its own words.
    var missing: String? {
        if name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "Name the team." }
        if ending.contains(where: { services.contains($0) && lasts[$0] == nil }) { return "Pick the last date, or no end date." }
        if daysOff.contains(where: { $0.from == nil || $0.to == nil }) { return "Pick both dates of each time off, or remove it." }
        if hasArea, latitude == nil { return "Pick the area's address from the list." }
        if Int(minutes) == nil { return "Say how many minutes from one street to the next." }
        return nil
    }

    /// Call it only when nothing is `missing`.
    func body() -> CrewDayTeamBody {
        CrewDayTeamBody(
            id: isNew ? id : nil,
            name: name.trimmingCharacters(in: .whitespacesAndNewlines),
            people: people.sorted(),
            equipmentIds: equipment.sorted(),
            work: services.sorted().map { service in
                CrewDayTeamBody.Work(service: service, until: ending.contains(service) ? lasts[service].map(CrewDayClock.day(_:)) : nil)
            },
            hours: anyHours ? nil : spans,
            daysOff: daysOff.compactMap { off in
                guard let from = off.from, let to = off.to else { return nil }
                return CrewDayTeamsDTO.Off(from: CrewDayClock.day(from), to: CrewDayClock.day(to))
            },
            area: area,
            reachM: reach,
            minutesBetween: Int(minutes) ?? 0,
            updatedAt: isNew ? nil : updatedAt
        )
    }

    private var spans: [String: [CrewDayTeamsDTO.Span]] {
        var spans: [String: [CrewDayTeamsDTO.Span]] = [:]
        for (day, hours) in week.enumerated() where !hours.isEmpty {
            spans[String(day + 1)] = hours.map { .init(start: CrewDayClock.hour($0.from), end: CrewDayClock.hour($0.until)) }
        }
        return spans
    }

    private var area: CrewDayTeamsDTO.Area? {
        guard hasArea, let latitude, let longitude else { return nil }
        return .init(latitude: latitude, longitude: longitude, radiusM: radius)
    }
}
