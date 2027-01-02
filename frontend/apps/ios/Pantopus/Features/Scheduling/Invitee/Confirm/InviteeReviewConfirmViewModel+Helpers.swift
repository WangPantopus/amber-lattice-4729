//
//  InviteeReviewConfirmViewModel+Helpers.swift
//  Pantopus
//
//  What the review step works out from the invitee's answers and the service.
//

import Foundation

extension InviteeReviewConfirmViewModel {
    var otherRecipient: Bool {
        guard attempt.signedIn else { return false }
        guard case let .signedIn(user) = AuthManager.shared.state else { return true }
        return draft.email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() !=
            user.email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    func canSubmit(_ event: PublicEventTypeView) -> Bool {
        guard couponWaitLabel == nil else { return false }
        let invitation = slug == OneOffBooking.slug
        if (invitation || attempt.signedIn) && attempt.expectedActorId == nil ||
            otherRecipient && (event.chargesAtBooking || usesCredit) {
            attempt.superseded = true
            return false
        }
        guard !invitation || event.selectedDuration != nil else {
            stopForReview(.invitationChanged)
            return false
        }
        return true
    }

    func reviewRequired(after error: SchedulingError) -> Bool {
        switch error.code {
        case "BOOKING_SESSION_CHANGED":
            attempt.superseded = true
        case "BOOKING_TERMS_CHANGED":
            inlineBanner = InlineBanner(
                tone: .warning,
                icon: .alertTriangle,
                title: "The booking terms changed",
                message: error.userMessage ?? "Check the service and available times before booking."
            )
            stopForReview(.termsChanged)
        case "SLOT_NOT_OFFERED", "BAD_DURATION":
            guard slug == OneOffBooking.slug else { return false }
            stopForReview(.invitationChanged)
        case "LINK_USED":
            guard slug == OneOffBooking.slug else { return false }
            stopForReview(.checkOriginal)
        default:
            guard slug == OneOffBooking.slug, case .notFound = error else { return false }
            stopForReview(.checkOriginal)
        }
        return true
    }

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

    var refundSummary: String {
        if let window = eventType?.cancellationWindowMin, window > 0 {
            let hours = max(1, window / 60)
            return "Free cancellation up to \(hours)h before."
        }
        return "Review the host's cancellation policy."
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
        if response.clientSecret?.isEmpty == false, otherRecipient || !event.chargesAtBooking || usesCredit { return false }
        if response.clientSecret?.isEmpty == false, !bookedAsShown(booking) { return false }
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
    func returnToPicker(_ reason: InviteeBookingAttempt.Reason) {
        attempt.returning = reason
    }
}
