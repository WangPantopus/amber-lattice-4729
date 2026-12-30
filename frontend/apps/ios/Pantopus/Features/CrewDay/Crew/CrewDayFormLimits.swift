//
//  CrewDayFormLimits.swift
//  Pantopus
//
//  What the first paid days keep to, said in the form before anybody taps. A draft may go past it: the server has the last word
//  when a day opens.
//

import Foundation

extension CrewDayFormModel {
    /// Nil for a crew that doesn't take part: it is told nothing of days and hours.
    var limits: CrewDayPilotDTO? {
        list?.pilot.flatMap { $0.isOn && $0.takesPart ? $0 : nil }
    }

    /// "For now, Crew Days run Tuesday to Thursday, 10 AM to 2 PM, up to 400 meters from the street."
    var limitsLine: String? {
        limits.map { "For now, Crew Days run \($0.daysText), \($0.hoursText), up to \($0.maxRadiusM) meters from the street." }
    }

    /// A blank day starts on the hours it may have.
    func startInsideHours(_ pilot: CrewDayPilotDTO?) {
        guard let pilot, pilot.isOn, pilot.takesPart, !pilot.from.isEmpty, !pilot.to.isEmpty else { return }
        draft.from = CrewDayClock.time(pilot.from)
        draft.until = CrewDayClock.time(pilot.to)
    }

    // MARK: What the draft doesn't keep to, in words

    var serviceOutside: String? {
        guard let limits, !limits.services.isEmpty, !limits.services.contains(draft.service) else { return nil }
        return "This kind of work isn't part of the first paid days."
    }

    var dateOutside: String? {
        guard let limits, !Self.fits(draft.date, limits.days) else { return nil }
        return "Pick a day from \(limits.daysText)."
    }

    var hoursOutside: String? {
        hoursOutside(draft.from, draft.until)
    }

    var reachOutside: String? {
        guard let limits, limits.maxRadiusM > 0, draft.radius > limits.maxRadiusM else { return nil }
        return "\(limits.maxRadiusM) meters at most for now."
    }

    var rainDateOutside: String? {
        guard let limits, let first = limits.rainDays.min(), let last = limits.rainDays.max(),
              !Self.fits(draft.rainDate, limits.rainDays) else { return nil }
        return "Pick a day from \(Self.name(first)) to \(Self.name(last))."
    }

    var rainHoursOutside: String? {
        hoursOutside(draft.rainFrom, draft.rainUntil)
    }

    /// Hours as "08:00" also compare as text.
    private func hoursOutside(_ from: Date, _ until: Date) -> String? {
        guard let limits, !limits.from.isEmpty, !limits.to.isEmpty,
              CrewDayClock.hour(from) < limits.from || CrewDayClock.hour(until) > limits.to else { return nil }
        return "Keep it inside \(limits.hoursText)."
    }

    private static func fits(_ date: Date?, _ days: [Int]) -> Bool {
        guard let date, !days.isEmpty else { return true }
        // Sunday is 1 on the phone's calendar and 7 on the server's.
        let onPhone = Calendar(identifier: .gregorian).component(.weekday, from: date)
        return days.contains(onPhone == 1 ? 7 : onPhone - 1)
    }

    private static func name(_ day: Int) -> String {
        ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][min(max(day, 1), 7) - 1]
    }
}
