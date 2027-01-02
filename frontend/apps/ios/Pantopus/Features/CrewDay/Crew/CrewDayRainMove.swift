//
//  CrewDayRainMove.swift
//  Pantopus
//
//  Rain. A day moves only to the rain date it had when it was opened: nothing to choose, one line to add. Without one a home
//  is offered another day by itself. A day from before the first paid days still asks with two or three dates.
//

import SwiftUI

/// The day's own rain date, asked of every home.
struct CrewDayRainMove: View {
    static let usualNote = "Rain is in the forecast."

    let rain: CrewDayRainDTO
    /// Whether the crew is still free then, as the server reads it now.
    let check: CrewDayDetailDTO.RainCheck?
    @Binding var note: String
    let isSending: Bool
    let problem: String?
    let onSend: @MainActor (CrewDayDatesBody) async -> Void

    var body: some View {
        CrewDayQuietLine(icon: .calendar, text: "\(rain.dateText), \(rain.windowText)")
        CrewDayWords(
            text: "Each home says yes to this date by itself, or cancels free. Whoever doesn't answer isn't moved and owes nothing."
        )
        if let check, !check.free { CrewDayStateCard(tone: "warn", title: check.text, words: nil) { EmptyView() } }
        CrewDayTextBox(label: "A short note (optional)", text: $note, limit: 300, lines: 2...5, identifier: "crewDay.move.note")
        CrewDayProblemNote(text: problem)
        PrimaryButton(title: "Ask every home", isLoading: isSending) {
            let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
            await onSend(.init(
                dates: [.init(date: rain.date, windowStart: rain.windowStart, windowEnd: rain.windowEnd)],
                note: words.isEmpty ? nil : words
            ))
        }
        .accessibilityIdentifier("crewDay.move.send")
    }
}

/// A day that was opened without a rain date: what can be done instead.
struct CrewDayNoRainDate: View {
    let canCancel: Bool
    let onCancel: @MainActor () -> Void

    var body: some View {
        CrewDayWords(
            text: "This day was opened without a rain date, so it can't move as a whole. Open a home on this page to offer it another "
                + "day, one at a time.\(canCancel ? " Or call off the day: every home hears at once, and it's free for them." : "")"
        )
        if canCancel { GhostButton(title: "Call off this day") { onCancel() }.accessibilityIdentifier("crewDay.move.cancel") }
    }
}

extension CrewDayDetailDTO {
    private var keepsToRainDate: Bool {
        pilot?.bindsDay ?? (pilot?.isOn == true)
    }

    /// The one date rain may move this day to.
    var onlyRainDate: CrewDayRainDTO? {
        keepsToRainDate ? offer.rainDate : nil
    }

    /// Rain can't move this day, and its homes still need an answer: opened for the first paid days without a rain date.
    var lacksRainDate: Bool {
        keepsToRainDate && !can.move && offer.rainDate == nil && can.messageAll
    }
}
