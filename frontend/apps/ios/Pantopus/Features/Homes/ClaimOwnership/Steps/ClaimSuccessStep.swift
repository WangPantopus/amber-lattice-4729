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

    init(homeName: String? = nil, outcomeNote: String? = nil) {
        self.homeName = homeName
        self.outcomeNote = outcomeNote
    }

    var body: some View {
        // Dock-less body: `WizardShell` already supplies the sticky CTA dock,
        // so the full `StatusWaitingView` would stack a second one. Mirrors
        // Android's `ClaimOwnershipWizardScreen` using `StatusWaitingBody`.
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("Document saved for review").font(.title2)
            Text("Your claim is pending. You can reopen its documents from My claims. Uploading does not change household access.")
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
