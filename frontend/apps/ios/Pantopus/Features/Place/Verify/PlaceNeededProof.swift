//
//  PlaceNeededProof.swift
//  Pantopus
//
//  A person verified by a fast check (FASTVERIFY) is refused the mail-level
//  parts of Place (letters and passes, the fridge card, Block founders, Rate
//  watch). Trying again can't change that, so they get the way to the proof
//  it needs: "Mail me a code" or, while no postcard can be sent, "Add a
//  document". Everyone else, and everyone while the switch is off, keeps
//  today's cards and "Try again".
//

import SwiftUI

/// The proof a fast check doesn't give, and the screen that takes it.
struct PlaceNeededProof {
    let method: PlaceVerifyMethod
    let open: () -> Void

    var reason: String {
        method == .mail
            ? "This needs a mailed code. Ask for the postcard in Place."
            : "This opens once a person at Pantopus has checked a document with your name and this address."
    }

    var cta: String {
        method == .mail ? "Mail me a code" : "Add a document"
    }
}

/// The whole card, where a form the server would refuse would be.
struct PlaceNeededProofCard: View {
    let icon: PantopusIcon
    let title: String
    let proof: PlaceNeededProof

    var body: some View {
        PlaceLockedCard(icon: icon, title: title, reason: proof.reason, cta: proof.cta, onTap: proof.open)
    }
}

/// The button under a Place card's load error.
struct PlaceProofRetry: View {
    let proof: PlaceNeededProof?
    let retry: () async -> Void

    var body: some View {
        Button {
            if let proof {
                proof.open()
            } else {
                Task { await retry() }
            }
        } label: {
            // Drawn as today's "Try again" link, so nothing moves while the switch is off.
            Text(proof?.cta ?? "Try again")
                .font(.system(size: 13, weight: .semibold))
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .foregroundStyle(Theme.Color.primaryInk)
        .accessibilityIdentifier(identifier)
    }

    private var identifier: String {
        switch proof?.method {
        case nil: "place.tryAgain"
        case .mail: "place.mailCode"
        default: "place.addDocument"
        }
    }
}
