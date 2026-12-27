//
//  PlanGuestWords.swift
//  Pantopus
//
//  What a guest wrote with their answer ("I'll bring bread"): under their name for the host, and on the plan for the
//  guest who wrote it. The server sends it to nobody else.
//

import SwiftUI

/// Under a guest's name, on the host's page and in "Who's coming".
struct PlanGuestWords: View {
    let note: String?

    var body: some View {
        if let note, !note.isEmpty {
            Text("\u{201C}\(note)\u{201D}")
                .planFont(.small)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("planGuestWords")
        }
    }
}

/// "You wrote to Sam: …", once they are in.
struct PlanMyWords: View {
    let note: String?
    let host: String

    var body: some View {
        if let note, !note.isEmpty {
            Text("You wrote to \(host): \u{201C}\(note)\u{201D}")
                .planFont(.small)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("planMyWords")
        }
    }
}
