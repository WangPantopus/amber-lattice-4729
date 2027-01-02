//
//  CrewDayFormModel+Place.swift
//  Pantopus
//
//  The street an address stands for, and how many homes fit in the hours left.
//

import Foundation

extension CrewDayFormModel {
    /// Guaranteed visits around the jobs a day already has: one home is enough, and nobody waits for a group.
    var isGap: Bool {
        start == .remaining
    }

    static let reach: [(value: Int, words: String)] = [
        (200, "Just this street"), (400, "A few blocks"), (800, "About half a mile")
    ]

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

    /// How many homes fit in the time left, to say as they fill it in; the server has the last word.
    var fits: Int? {
        guard saysMinutes, let minutes, minutes >= 10 else { return nil }
        // Each home takes one stretch: two short gaps never make a visit.
        let until = CrewDayClock.minutes(draft.until)
        var (homes, at) = (0, CrewDayClock.minutes(draft.from))
        // In the pilot the jobs on the calendar count too, whether or not the crew names them here.
        // The times from a calendar always do: the server counts them, and the form keeps none.
        let jobs = ((asksMinutes ? jobs ?? [] : []) + calendarTimes)
            .map { (start: CrewDayClock.time($0.start), end: CrewDayClock.time($0.end)) }
        let spans = (draft.busy.map { (start: $0.from, end: $0.until) } + jobs)
            .map { (start: CrewDayClock.minutes($0.start), end: CrewDayClock.minutes($0.end)) }
            .sorted { $0.start < $1.start }
        for span in spans + [(start: until, end: until)] {
            homes += max(0, (min(until, span.start) - at) / minutes)
            at = max(at, span.end)
        }
        return homes
    }
}
