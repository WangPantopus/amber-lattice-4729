//
//  PlanChangeSaving.swift
//  Pantopus
//
//  Saving on "Change the plan". Everyone who is in is told the moment a change arrives, so an answer that never came
//  back is looked up: the plan is read again, and what it says decides. While it can't be read, the page says that it
//  isn't known, and offers no "Keep Saturday". And the page's words for what was changed.
//

import SwiftUI

@Observable
@MainActor
final class PlanChangeSaving {
    private(set) var isSaving = false
    /// Why it isn't saved, over the button.
    var error: String?
    /// What was sent, and the plan before it, while nobody knows whether it arrived.
    private var waiting: (sent: UpdatePlanBody, before: PlanDetailDTO)?
    private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    var isUnsure: Bool {
        waiting != nil
    }

    /// What is typed or picked stays as it was sent until it is known.
    var holdsTheForm: Bool {
        isSaving || isUnsure
    }

    /// The plan with the change in it, also when only its answer was lost; nil with the reason in `error`.
    func send(_ change: UpdatePlanBody, to plan: PlanDetailDTO, provesNearby: Bool) async -> PlanDetailDTO? {
        guard !holdsTheForm else { return nil }
        isSaving = true
        defer { isSaving = false }
        error = nil
        var body = change
        // Moving a public plan needs the same fresh nearby proof as posting one.
        let location = DeviceLocationProvider.shared
        if provesNearby, location.canLocateWithoutAsking, let fix = await location.requestCurrent(timeoutSeconds: 4) {
            body.gps = PlanGPSBody(latitude: fix.latitude, longitude: fix.longitude, timestamp: Date())
        }
        do {
            let saved: PlanDetailDTO = try await api.request(PlansEndpoints.update(id: plan.id, body))
            PlansStoreReads.changed(planId: plan.id)
            return saved
        } catch let refusal as APIError where refusal.isPlainNo {
            error = PlanErrors.sentence(for: refusal)
            return nil
        } catch {
            waiting = (body, plan)
            return await look()
        }
    }

    /// "Check again", on "We couldn't tell if that went through."
    func checkAgain() async -> PlanDetailDTO? {
        guard isUnsure, !isSaving else { return nil }
        isSaving = true
        defer { isSaving = false }
        return await look()
    }

    private func look() async -> PlanDetailDTO? {
        guard let waiting else { return nil }
        // Whatever shows this plan reads it again too.
        PlansStoreReads.changed(planId: waiting.before.id)
        guard let now: PlanDetailDTO = try? await api.request(PlansEndpoints.detail(id: waiting.before.id)) else {
            say("We couldn't tell if that went through.")
            return nil
        }
        self.waiting = nil
        guard waiting.sent.isIn(now, before: waiting.before) else {
            say("That didn't save. Try again.")
            return nil
        }
        error = nil
        return now
    }

    private func say(_ words: String) {
        error = words
        UIAccessibility.post(notification: .announcement, argument: words)
    }
}

extension UpdatePlanBody {
    /// Whether this change is in the plan as it was read again. A change goes in whole or not at all; a place, a link or
    /// a pattern comes back in the server's own form, so it counts as soon as it isn't the old one.
    @MainActor
    func isIn(_ now: PlanDetailDTO, before: PlanDetailDTO) -> Bool {
        let times = [(startsAt, now.card.startsAtDate), (endsAt, now.card.endsAtDate)].allSatisfy { sent, read in
            guard let sent = sent.flatMap(PlanTime.parse) else { return true }
            return read.map { abs($0.timeIntervalSince(sent)) < 60 } ?? false
        }
        let offered = dateOptions.map { sent in
            Set(sent.map { [PlanTime.parse($0.startsAt), PlanTime.parse($0.endsAt)] })
                == Set(PlanTimesEdit(card: now.card).original.map { [$0.start, $0.end] })
        }
        let isPlaceIn = now.place != before.place || (place.map { Self.isThere($0, now.place) } ?? false)
        return times
            && offered ?? true
            && spots.map { $0 == now.card.spots } ?? true
            && kidsWelcome.map { $0 == now.card.kidsWelcome } ?? true
            && (place == nil || isPlaceIn)
            && (businessLocationId == nil || now.card.businessPlace != before.card.businessPlace || isPlaceIn)
            && (repeatChange == nil || Self.pattern(now) != Self.pattern(before))
            && (chipIn == nil || PlanChipInEdit(card: now.card).original != PlanChipInEdit(card: before.card).original)
            && (gift == nil || PlanGiftEdit(card: now.card).original != PlanGiftEdit(card: before.card).original)
    }

    /// The same name isn't enough: there is another "Starbucks" two streets on.
    private static func isThere(_ sent: PlanPlaceBody, _ now: PlanPlaceDTO?) -> Bool {
        guard let now, let latitude = now.latitude, let longitude = now.longitude else { return false }
        guard sent.name != nil, sent.name == now.name else { return false }
        return abs(sent.latitude - latitude) < 0.0002 && abs(sent.longitude - longitude) < 0.0002
    }

    private static func pattern(_ plan: PlanDetailDTO) -> PlanRepeatBody? {
        plan.card.repeats.map {
            PlanRepeatBody(freq: $0.freq, weekdays: $0.weekdays, monthDays: $0.monthDays, until: $0.until, count: $0.count)
        }
    }
}

/// What the page is called, what it says it was, and what its second button keeps: by what the host changed.
struct PlanChangeWords {
    enum Part {
        case day, time, place
        case other
    }

    let parts: Set<Part>
    /// It was opened from "Change the plan".
    var isSuggested = false
    private let original: Date?
    private let calendar: Calendar
    private let oldPlace: String?

    init(card: PlanCardDTO, start: Date, oldPlace: String?, placeChanged: Bool, otherChanged: Bool) {
        original = card.startsAtDate
        calendar = PlanFormat.calendar(for: card.timezone)
        self.oldPlace = oldPlace
        var parts: Set<Part> = []
        if let original, abs(original.timeIntervalSince(start)) >= 60 {
            if !calendar.isDate(original, inSameDayAs: start) { parts.insert(.day) }
            if PlanFormat.time(original, calendar: calendar) != PlanFormat.time(start, calendar: calendar) { parts.insert(.time) }
        }
        if placeChanged { parts.insert(.place) }
        if otherChanged { parts.insert(.other) }
        self.parts = parts
    }

    var title: String {
        parts.isSubset(of: [.time]) && !isSuggested ? "Change the time" : "Change the plan"
    }

    /// "Was 9:00 AM", with its day when that changes: "Was Saturday at 9:00 AM".
    var wasTime: String? {
        guard let original, !parts.isDisjoint(with: [.day, .time]) else { return nil }
        let time = PlanFormat.time(original, calendar: calendar)
        return parts.contains(.day) ? "Was \(PlanFormat.dayPhrase(original, calendar: calendar)) at \(time)" : "Was \(time)"
    }

    /// "Was Mill Café".
    var wasPlace: String? {
        parts.contains(.place) ? oldPlace.map { "Was \($0)" } : nil
    }

    /// "Keep Saturday", "Keep 9:00 AM", "Keep Mill Café"; "Keep it as it was" for more than one thing.
    var keep: String {
        let one: String? = switch parts {
        case [], [.time]: original.map { PlanFormat.time($0, calendar: calendar) }
        case [.day]: original.map { PlanFormat.dayPhrase($0, calendar: calendar) }
        case [.place]: oldPlace
        default: nil
        }
        return "Keep \(one ?? "it as it was")"
    }
}

/// "Was Mill Café" under what was changed.
struct PlanWasLine: View {
    let text: String?

    var body: some View {
        if let text {
            Text(text)
                .planFont(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}
