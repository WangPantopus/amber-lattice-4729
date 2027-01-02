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

    /// In the pilot, and for a crew with teams, a day and an offer need the minutes one home takes: no more homes are
    /// taken than fit.
    var asksMinutes: Bool {
        !usesPackages && (limits != nil || teams != nil) && can("minutes_per_home")
    }

    /// The minutes stand in the form and are sent. Outside the pilot only beside other work.
    var saysMinutes: Bool {
        !usesPackages && (draft.hasOtherWork || asksMinutes)
    }

    /// What goes with the form. In the pilot only what the crew said itself, never a number of ours.
    var minutes: Int? {
        draft.minutesPerHome ?? (asksMinutes ? nil : 45)
    }

    static let minutesAsked = "Say how many minutes one home takes, your way there included. A day never takes more homes than fit."

    var missingMinutes: String? {
        guard asksMinutes else { return nil }
        guard let minutes else { return Self.minutesAsked }
        return (10...600).contains(minutes) ? nil : "Between 10 and 600 minutes for one home."
    }

    /// How long a home takes was said of one kind of work: another kind starts from its own usual terms, or from nothing.
    func startMinutes(_ list: CrewDayListDTO) {
        guard let pilot = list.pilot, pilot.isOn, pilot.takesPart else { return }
        draft.minutesPerHome = list.templates?.first { $0.service == draft.service }?.minutesPerHome
    }

    /// A blank day starts on the hours it may have.
    func startInsideHours(_ pilot: CrewDayPilotDTO?) {
        guard let pilot, pilot.isOn, pilot.takesPart else { return }
        let hours = pilot.hours(on: CrewDayClock.day(.now))
        guard !hours.from.isEmpty, !hours.to.isEmpty else { return }
        let usual = Self.usualHours(from: hours.from, to: hours.to, in: pilot)
        draft.from = CrewDayClock.time(usual.from)
        draft.until = CrewDayClock.time(usual.to)
    }

    /// The hours of a form that nobody has filled in. Where a day may be on any weekday its hours may be nearly the whole day, and
    /// nobody means to offer that: it starts as a usual working day inside them.
    static func usualHours(from: String, to: String, in pilot: CrewDayPilotDTO?) -> (from: String, to: String) {
        guard let pilot, pilot.takesAnyDay else { return (from, to) }
        // Hours as "08:00" also compare as text.
        let usual = (from: max(from, "09:00"), to: min(to, "16:00"))
        return usual.from < usual.to ? usual : (from, to)
    }

    /// What the pilot asks of the next day. Nil where it asks nothing and for a day that is open already. An offer reads it only
    /// while the next one may open: it has no draft to keep, and nothing is refused of it before.
    var nextRoute: CrewDayPilotDTO.NextRoute? {
        guard !isOpenDay, let next = limits?.nextRoute, offered == nil || next.isOpen else { return nil }
        return next
    }

    /// A blank day starts with the homes the next one is for. A gap is always guaranteed, and a number the crew picked stays.
    func startAsNextRoute(_ pilot: CrewDayPilotDTO?) {
        guard let pilot, pilot.isOn, pilot.takesPart, !hasPickedPlaces, let next = pilot.nextRoute else { return }
        if let capacity = next.capacity, capacity > 0 { draft.capacity = capacity }
        if let commitment = next.commitment { draft.isConditional = commitment == "conditional" && !isGap }
        if let least = next.minHomes, least > 1 { draft.minHomes = min(least, max(draft.capacity, 2)) }
    }

    // MARK: What the draft doesn't keep to, in words

    /// The homes, or whether the crew comes anyway, aren't what the next day is for.
    var isUnlikeNextRoute: Bool {
        guard let next = nextRoute else { return false }
        return next.capacity.map { $0 != draft.capacity } ?? false
            || next.commitment.map { ($0 == "conditional") != draft.isConditional } ?? false
            || (draft.isConditional && next.minHomes.map { $0 != draft.minHomes } ?? false)
    }

    var serviceOutside: String? {
        guard let limits, !limits.services.isEmpty, !limits.services.contains(draft.service) else { return nil }
        return "This kind of work isn't part of the first paid days."
    }

    /// The server's own sentence for the date, where it has one: a weekday, another visit day that week, nobody on duty.
    var dateOutside: String? {
        if let rule = onDate?.rule { return rule.ok ? nil : rule.why ?? "This date can't be taken. Pick another one." }
        guard let limits, !Self.fits(draft.date, limits.days) else { return nil }
        return limits.takesAnyDay ? "Pick another day." : "Pick a day from \(limits.daysText)."
    }

    var hoursOutside: String? {
        hoursOutside(draft.from, draft.until, on: draft.date, onDate?.rule)
    }

    var reachOutside: String? {
        guard let limits, limits.maxRadiusM > 0, draft.radius > limits.maxRadiusM else { return nil }
        return "\(limits.maxRadiusM) meters at most for now."
    }

    var rainDateOutside: String? {
        if let rule = onRainDate?.rule { return rule.ok ? nil : rule.why ?? "This date can't be taken. Pick another one." }
        guard let limits, let first = limits.rainDays.min(), let last = limits.rainDays.max(),
              !Self.fits(draft.rainDate, limits.rainDays) else { return nil }
        return "Pick a day from \(Self.name(first)) to \(Self.name(last))."
    }

    var rainHoursOutside: String? {
        hoursOutside(draft.rainFrom, draft.rainUntil, on: draft.rainDate, onRainDate?.rule)
    }

    /// Hours as "08:00" also compare as text. What the server said of the picked date goes before its list of hours.
    private func hoursOutside(_ from: Date, _ until: Date, on date: Date?, _ rule: CrewDayJobsDTO.Rule?) -> String? {
        guard limits != nil || rule != nil else { return nil }
        // A date that can't be taken has said so already.
        if let rule, !rule.ok { return nil }
        let usual = limits?.hours(on: CrewDayClock.day(date ?? .now))
        let first = rule?.from ?? usual?.from ?? ""
        let last = rule?.to ?? usual?.to ?? ""
        guard !first.isEmpty, !last.isEmpty, CrewDayClock.hour(from) < first || CrewDayClock.hour(until) > last else { return nil }
        return "Keep it inside \(rule?.hoursText ?? usual?.text ?? "")."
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
