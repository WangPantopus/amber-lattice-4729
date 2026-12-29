//
//  CrewDayFormModel+Sending.swift
//  Pantopus
//
//  The form as the server keeps it.
//

import Foundation

extension CrewDayFormModel {
    var fields: CrewDayFormBody.Fields {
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
        fields.rainDate = .some(draft.hasRainDate ? draft.rainDate.map { date in
            CrewDayDatesBody.Day(
                date: CrewDayClock.day(date),
                windowStart: CrewDayClock.hour(draft.rainFrom),
                windowEnd: CrewDayClock.hour(draft.rainUntil)
            )
        } : nil)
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

    static func words(_ lines: [Line]) -> [String] {
        lines.map { $0.text.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
    }

    private static func sixInTheEvening(_ date: Date) -> String? {
        Calendar.current.date(bySettingHour: 18, minute: 0, second: 0, of: date)?.formatted(.iso8601)
    }
}
