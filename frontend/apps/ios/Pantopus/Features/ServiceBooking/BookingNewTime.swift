//
//  BookingNewTime.swift
//  Pantopus
//
//  A business's new time for a booking, and the customer's answer (contract 14, section 9): in My bookings, in Needs
//  you and on the page behind a booking's link. A yes goes through only for the time that was on the screen; doing
//  nothing keeps the booking as it is.
//

import SwiftUI

/// The booking whose new time was tapped in "Needs you": My bookings opens with it on top. Asked once, within a minute.
@MainActor
enum BookingNewTimeWanted {
    private static var wanted: (id: String, at: Date)?

    static func want(_ bookingId: String) {
        wanted = (bookingId.lowercased(), Date())
    }

    static func take() -> String? {
        defer { wanted = nil }
        return wanted.flatMap { Date().timeIntervalSince($0.at) < 60 ? $0.id : nil }
    }
}

struct BookingNewTimeAnswer {
    struct Outcome {
        let isDone: Bool
        let words: String
        /// Only the answer was lost: it may have gone through.
        var isUnsure = false
    }

    let bookingId: String
    let startAt: String
    let accept: Bool
    /// "Monday, March 8 at 10:00 AM", where it is known.
    var line: String?

    func send(api: APIClient = .shared) async -> Outcome {
        do {
            let _: EmptyResponse = try await StorefrontAPI.send(
                ServiceBookingEndpoints.answerNewTime(bookingId: bookingId, body: BookingNewTimeBody(startAt: startAt, accept: accept)),
                api: api
            )
            return outcome(after: nil)
        } catch {
            return outcome(after: error)
        }
    }

    /// What to say once it was sent; `problem`: how that failed, if it did.
    func outcome(after problem: (any Error)?) -> Outcome {
        guard let problem else {
            guard accept else { return Outcome(isDone: true, words: "Your booking stays as it was.") }
            return Outcome(isDone: true, words: line.map { "Changed to \($0)." } ?? "Your booking has its new time.")
        }
        if let failure = problem as? StorefrontFailure, failure.refusal != nil {
            return Outcome(isDone: false, words: failure.message(or: "That didn\u{2019}t go through."))
        }
        // No answer isn't a no: the booking, read again, says how it stands.
        return Outcome(
            isDone: false,
            words: "We couldn\u{2019}t tell if that went through. This is how it stands now.",
            isUnsure: true
        )
    }
}

/// The suggestion: in My bookings above the bookings themselves, and on top of a booking's own page.
struct BookingNewTimeCard: View {
    let bookingId: String
    let time: BookingNewTimeDTO
    /// "yes" or "no", on its way.
    let busy: String?
    let onAnswer: (Bool) -> Void

    private var decision: Decision {
        let isOnline = NetworkMonitor.shared.isOnline
        var acts: [Decision.Act] = []
        if let yes = time.yes {
            acts.append(Decision.Act(
                id: "yes",
                title: busy == "yes" ? "Saving\u{2026}" : yes.label,
                isBusy: busy == "yes",
                isEnabled: isOnline && busy != "no"
            ))
        }
        if let no = time.no {
            acts.append(Decision.Act(
                id: "no",
                title: busy == "no" ? "Saving\u{2026}" : no.label,
                style: .outlined,
                isBusy: busy == "no",
                isEnabled: isOnline && busy != "yes"
            ))
        }
        return Decision(
            id: "newTime.\(bookingId)",
            look: NeedsYouLook(.calendarClock, Theme.Color.primaryInk, Theme.Color.primary100),
            title: time.title,
            subtitle: time.line,
            facts: time.facts.map { Decision.Fact(icon: .info, title: $0) },
            note: isOnline ? nil : Decision.Note(words: "You\u{2019}re offline. Nothing changes.", tone: .warning, icon: .wifiOff),
            acts: acts,
            pairsMainActs: true,
            ifNothing: time.nothingLine
        )
    }

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            DecisionView(decision: decision, choice: .constant(nil)) { tap in
                if case let .act(id, _) = tap { onAnswer(id == "yes") }
            }
            .padding(.vertical, Spacing.s4)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("booking.newTime")
    }
}
