//
//  InviteeManageBookingViewModel+NewTime.swift
//  Pantopus
//
//  A time the business suggested for a booking, on the page behind its own link (contract 14, section 9): for a booking
//  made without an account it is the only place to answer. A yes goes through only for the time that was on the screen.
//

import SwiftUI

/// The answer on its way, and what became of the last one.
@Observable
@MainActor
final class LinkNewTime {
    /// True: the yes is on its way; false: the no.
    fileprivate(set) var sending: Bool?
    /// What became of the last answer.
    fileprivate(set) var words: String?
    /// The time that was answered, until the booking no longer has it: it isn't asked about twice.
    fileprivate var answered: String?
    private var endedAt = Date.distantPast

    fileprivate func begins(_ accept: Bool) -> Bool {
        guard sending == nil, Date().timeIntervalSince(endedAt) > 0.5 else { return false }
        sending = accept
        words = nil
        return true
    }

    fileprivate func ends(saying said: String) {
        words = said
        sending = nil
        endedAt = Date()
        AccessibilityNotification.Announcement(said).post()
    }
}

extension InviteeManageBookingViewModel {
    /// The time to take or not, while there is one.
    var suggestedTime: BookingNewTimeDTO? {
        response?.booking.newTime.flatMap { $0.startAt == newTime.answered ? nil : $0 }
    }

    var showsNewTime: Bool {
        suggestedTime != nil || newTime.words != nil
    }

    /// "Take Monday" or "Keep Thursday", for the time that is on the screen; the booking, read again, says how it stands.
    func answerNewTime(accept: Bool) async {
        guard let booking = response?.booking, let time = suggestedTime, newTime.begins(accept) else { return }
        let answer = BookingNewTimeAnswer(bookingId: booking.id, startAt: time.startAt, accept: accept, line: time.line)
        var problem: (any Error)?
        do {
            let said: LinkNewTimeResponse = try await StorefrontAPI.send(
                SchedulingPublicEndpoints.answerNewTime(token: token, body: BookingNewTimeBody(startAt: time.startAt, accept: accept))
            )
            newTime.answered = time.startAt
            show(said.booking)
        } catch {
            problem = error
        }
        let outcome = answer.outcome(after: problem)
        if !outcome.isUnsure { newTime.words = outcome.words }
        let isRead = await reread()
        if isRead, response?.booking.newTime?.startAt != newTime.answered { newTime.answered = nil }
        newTime.ends(
            saying: outcome.isUnsure && !isRead
                ? "We couldn\u{2019}t tell if that went through. Check your connection and try again."
                : outcome.words
        )
        // Needs you had it too.
        NotificationCenter.default.post(name: .moneyCardsChanged, object: nil)
    }
}

/// On top of the page: what became of the answer, and the card while there is a time to answer.
struct LinkNewTimeSection: View {
    let viewModel: InviteeManageBookingViewModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let words = viewModel.newTime.words {
                Text(words)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("booking.newTime.words")
            }
            if let time = viewModel.suggestedTime, let booking = viewModel.response?.booking {
                BookingNewTimeCard(
                    bookingId: booking.id,
                    time: time,
                    busy: viewModel.newTime.sending.map { $0 ? "yes" : "no" }
                ) { accept in Task { await viewModel.answerNewTime(accept: accept) } }
            }
        }
    }
}
