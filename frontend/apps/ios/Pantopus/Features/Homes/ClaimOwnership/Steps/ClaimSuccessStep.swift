//
//  ClaimSuccessStep.swift
//  Pantopus
//
//  Final step of the Claim Ownership wizard. Routes through the
//  shared T3.6 Status / Waiting view so all "submitted" surfaces
//  share the same chrome, ETA chip, and follow-up cards.
//

import SwiftUI

struct ClaimSuccessStep: View {
    let homeName: String?
    /// Extra line on what happens next: who reviews the document, and
    /// what the current owner sees when the Home already has one (the
    /// web's `submitted` page, `?challenge=1`).
    let outcomeNote: String?
    /// False when nothing on the photo could be read: the note asks for another one, and nobody is reading this one.
    let isBeingRead: Bool

    init(homeName: String? = nil, outcomeNote: String? = nil, isBeingRead: Bool = true) {
        self.homeName = homeName
        self.outcomeNote = outcomeNote
        self.isBeingRead = isBeingRead
    }

    var body: some View {
        // Dock-less body: `WizardShell` already supplies the sticky CTA dock,
        // so the full `StatusWaitingView` would stack a second one. Mirrors
        // Android's `ClaimOwnershipWizardScreen` using `StatusWaitingBody`.
        VStack(alignment: .leading, spacing: Spacing.s3) {
            // The same words as on Place, My homes and the website while a person at Pantopus reads it.
            Text(isBeingRead ? "We're reading your document" : "Document saved").font(.title2)
            if isBeingRead {
                Text("A person at Pantopus checks it, and we'll let you know. You don't need to send it again.")
            }
            if let outcomeNote {
                Text(outcomeNote)
                    .scaledFont(12, weight: .regular)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(Spacing.s3)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.Color.appSurfaceMuted)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md))
                    .accessibilityIdentifier("claimOwnership_outcomeNote")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .shortPageCard(padding: Spacing.s5, pageInsets: Spacing.s4 + Spacing.s8)
    }
}

#Preview {
    ClaimSuccessStep(homeName: "412 Elm St")
        .background(Theme.Color.appBg)
}
