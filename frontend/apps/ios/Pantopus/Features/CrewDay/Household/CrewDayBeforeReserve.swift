//
//  CrewDayBeforeReserve.swift
//  Pantopus
//
//  Before a price is reserved: the household says it may arrange this work, and reads who sees its address and from when.
//  Both in the server's words; a server that doesn't ask skips this page.
//

import SwiftUI

struct CrewDayBeforeReserve: View {
    let permission: String
    let whoSees: [CrewDayLineOfWordsDTO]
    /// Why the page after this one came back here: the price changed meanwhile.
    let problem: String?
    @Binding var mayArrange: Bool
    let onClose: @MainActor () -> Void
    let onContinue: @MainActor () -> Void
    @State private var pressed = false
    private static let tick = "crewDay.permission"

    var body: some View {
        CrewDaySheet(title: "Before you reserve", detents: [.large], onClose: onClose) {
            CrewDayField(label: "Can you approve this work?", isGroup: true) {
                CrewDayChoice(
                    title: permission,
                    isBox: true,
                    isSentence: true,
                    isMissing: pressed && !mayArrange,
                    isOn: mayArrange
                ) { mayArrange.toggle() }
                    .accessibilityIdentifier(Self.tick)
            }
            .id(Self.tick)
            if !whoSees.isEmpty { CrewDayWhoSees(lines: whoSees) }
        } dock: {
            CrewDayProblemNote(text: pressed && !mayArrange ? "Tick the box above first." : problem)
            Next(missing: mayArrange ? nil : Self.tick) {
                pressed = true
                if mayArrange { onContinue() }
            }
            Text("Nothing is reserved yet.")
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .frame(maxWidth: .infinity)
        }
    }

    /// Goes on, or shows the tick that is missing.
    private struct Next: View {
        let missing: String?
        let perform: @MainActor () -> Void
        @Environment(\.crewDayShowAtTop) private var showAtTop

        var body: some View {
            PrimaryButton(title: "Continue") {
                perform()
                if let missing { showAtTop(missing) }
            }
            .accessibilityIdentifier("crewDay.permission.continue")
        }
    }
}
