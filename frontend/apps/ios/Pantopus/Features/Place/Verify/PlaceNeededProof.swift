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

/// The proof a fast check doesn't give: what to say, and the screen that takes it or shows where it stands.
struct PlaceNeededProof {
    let reason: String
    let cta: String
    let open: (() -> Void)?

    static func mailedCode(_ open: @escaping () -> Void) -> Self {
        Self(reason: "This needs a mailed code. Ask for the postcard in Place.", cta: "Mail me a code", open: open)
    }

    static func document(_ open: @escaping () -> Void) -> Self {
        Self(
            reason: "This opens once a person at Pantopus has checked a document with your name and this address.",
            cta: "Add a document",
            open: open
        )
    }

    /// The verify sheet's words for a document that waits on a reviewer.
    static func inReview(_ open: (() -> Void)?) -> Self {
        Self(
            reason: "A person is reviewing your document. You'll get a notification when it's decided.",
            cta: "Check status",
            open: open
        )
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
