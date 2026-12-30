//
//  InviteeReviewConfirmViewModel+Helpers.swift
//  Pantopus
//
//  What the review step works out from the invitee's answers and the service.
//

import Foundation

extension InviteeReviewConfirmViewModel {
    func answerPairs() -> [(question: String, answer: String)] {
        let questions = (eventType?.questions ?? []).sorted { ($0.sortOrder ?? 0) < ($1.sortOrder ?? 0) }
        return questions.compactMap { question -> (String, String)? in
            let key = question.id ?? question.label
            guard let value = draft.answers[key], value.isAnswered else { return nil }
            switch value {
            case let .text(text): return (question.label, text)
            case let .choices(values): return (question.label, values.joined(separator: ", "))
            case let .flag(flag): return (question.label, flag ? "Yes" : "No")
            }
        }
    }

    func phoneQuestionKey() -> String? {
        guard let phone = (eventType?.questions ?? []).first(where: { ($0.fieldType ?? "").lowercased() == "phone" }) else {
            return nil
        }
        return phone.id ?? phone.label
    }

    func refundCopy(for policy: String?) -> String? {
        switch (policy ?? "").lowercased() {
        case "full": "Full refund before the cutoff"
        case "partial": "Partial refund before the cutoff"
        case "none": "Non-refundable after booking"
        case "deposit_only": "Deposit is non-refundable"
        default: nil
        }
    }

    func endISO(for start: Date, durationMin: Int) -> String {
        let end = start.addingTimeInterval(TimeInterval(durationMin * 60))
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.string(from: end)
    }
}

extension InviteeReviewConfirmViewModel {
    /// Older servers can return an earlier booking for the same start but a different length.
    func matchesReview(_ response: PublicBookingCreateResponse, event: PublicEventTypeView) -> Bool {
        let booking = response.booking
        guard !booking.id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              !response.manageToken.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              booking.status == "confirmed" || booking.status == "pending",
              response.eventType.map({ $0.id == event.id }) ?? true, event.bookingDuration > 0,
              let start = SchedulingTime.parseUTC(bookingStart),
              booking.startAt.flatMap(SchedulingTime.parseUTC) == start,
              let end = booking.endAt.flatMap(SchedulingTime.parseUTC) else { return false }
        return end.timeIntervalSince(start) == TimeInterval(event.bookingDuration) * 60
    }

    func stopForReview(_ reason: State) {
        state = reason
        returnToPicker(.refresh)
    }

    /// Signal before the customer goes back, including when they use the system Back button.
    func returnToPicker(_ reason: SlotTakenRelay.Reason) {
        InviteeBookingDraftStore.shared.clear(slug: slug, eventTypeSlug: eventTypeSlug, start: draftStart)
        SlotTakenRelay.shared.signal(slug: slug, eventTypeSlug: eventTypeSlug, start: draftStart, reason: reason)
    }
}
