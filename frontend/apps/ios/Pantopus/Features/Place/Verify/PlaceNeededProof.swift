//
//  PlaceNeededProof.swift
//  Pantopus
//
//  A person verified by a fast check (FASTVERIFY) is refused the mail-level
//  parts of Place (letters and passes, the fridge card, Block founders, Rate
//  watch). A form or "Try again" can't change that, so they get the proof
//  it needs in place of the form: "Mail me a code" or, while no postcard can
//  be sent, "Add a document". Everyone else, and everyone while the switch is
//  off, keeps today's cards.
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

/// The card where a form the server would refuse would be.
struct PlaceNeededProofCard: View {
    let icon: PantopusIcon
    let title: String
    let proof: PlaceNeededProof

    var body: some View {
        PlaceLockedCard(icon: icon, title: title, reason: proof.reason, cta: proof.cta, onTap: proof.open)
    }
}
