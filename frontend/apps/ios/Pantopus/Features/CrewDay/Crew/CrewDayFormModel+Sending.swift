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
        // Homes read a status, no number. A server from before it hides the number with this.
        fields.showCount = false
        fields.discoverable = draft.isDiscoverable
        fields.busy = draft.hasOtherWork
            ? draft.busy.map { CrewDayBusy(start: CrewDayClock.hour($0.from), end: CrewDayClock.hour($0.until)) } : []
        fields.minutesPerHome = usesPackages ? nil : .some(saysMinutes ? minutes : nil)
        fields.replyHours = draft.replyHours
        fields.taxRateBp = taxRateBp ?? 0
        // Left out where nothing was said and nothing is taken back.
        fields.notTaxed = draft.isNotTaxed ? true : original.isNotTaxed ? false : nil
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
        fields.priceOptions = sentPrices
        fields.addOns = draft.addOns
        if let team = teamToSend { (fields.teamId, fields.equipmentIds) = (team.id, team.equipment) }
        return fields
    }

    /// The first kind of home or extra with a name, no price and no private quote: the server takes none like that.
    var unpriced: String? {
        (currentPrices + draft.addOns).first {
            !$0.needsLook && $0.priceCents == nil && !$0.label.trimmingCharacters(in: .whitespaces).isEmpty
        }?.label
    }

    // MARK: The tax, said by the crew and never assumed

    var isTaxSaid: Bool {
        draft.isNotTaxed || (taxRateBp ?? 0) > 0
    }

    /// What was said, in the words the day's page has for it later.
    var taxWords: String? {
        if draft.isNotTaxed { return "You said that this work isn't taxed." }
        guard let rate = taxRateBp, rate > 0 else { return nil }
        let said = "Sales tax of \((Double(rate) / 100).formatted())% is inside your prices."
        return [said, list?.taxNote].compactMap { $0 }.joined(separator: " ")
    }

    /// A rate takes the word back, and the word clears the rate.
    func say(notTaxed: Bool) {
        draft.isNotTaxed = notTaxed
        if notTaxed { draft.tax = "" }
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

extension CrewDayFormModel {
    /// Where a calendar can't be read the crew is asked first. Its yes stands for this form, as long as it may still send it.
    func sendOnceChecked<Answer: Decodable & Sendable>(_ endpoint: Endpoint) async throws -> Answer {
        let sending = draft
        return try await calendarReview.request(endpoint) {
            guard try await self.mayStillSend(), sending == self.draft else {
                throw CrewDayNotStarted(words: "Something changed while you checked. Close this form and open it again. Nothing was sent.")
            }
            return true
        }
    }

    private func mayStillSend() async throws -> Bool {
        let session = CrewDayReports.shared.asked.session
        let list: CrewDayListDTO = try await APIClient.shared.request(
            CrewDayCrewEndpoints.list(businessId: businessId), expectedSessionGeneration: session
        )
        guard list.canEdit else { return false }
        guard let editing, let saved else { return true }
        let day: CrewDayDetailDTO = try await APIClient.shared.request(
            CrewDayCrewEndpoints.day(editing), expectedSessionGeneration: session
        )
        return day.canEdit && day.status == saved.status && day.offer == saved.offer && day.form == saved.form
    }
}
