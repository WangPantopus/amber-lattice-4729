//
//  InviteOwnerPreview.swift
//  Pantopus
//
//  What the invitation does, beside the form on a big screen (`FormShell.livePreview`): who is invited to co-own which
//  Home, and the steps between Send and their becoming an owner.
//

import SwiftUI

struct InviteOwnerPreview: View {
    let viewModel: InviteOwnerFormViewModel

    var body: some View {
        HomeFormPreview(
            title: "Your invitation",
            caption: "Nothing is sent until you tap Send.",
            identifier: "inviteOwnerPreview"
        ) {
            invitation
            HomeFormNextSteps(steps: steps)
        }
    }

    private var invitation: some View {
        VStack(spacing: Spacing.s3) {
            HStack(spacing: Spacing.s3) {
                tile(.home, ink: Theme.Color.appTextInverse, fill: Theme.Color.homeSolid)
                VStack(alignment: .leading, spacing: 1) {
                    Text(viewModel.homeContext.title)
                        .pantopusTextStyle(.body)
                        .fontWeight(.semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text(viewModel.homeContext.subtitle)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer(minLength: Spacing.s0)
            }
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
            HStack(spacing: Spacing.s3) {
                tile(.user, ink: Theme.Color.primaryInkStrong, fill: Theme.Color.primary50)
                VStack(alignment: .leading, spacing: 1) {
                    Text(email.isEmpty ? "Who you're inviting" : email)
                        .pantopusTextStyle(.body)
                        .fontWeight(.semibold)
                        .foregroundStyle(email.isEmpty ? Theme.Color.appTextMuted : Theme.Color.appText)
                    // No share: the form's split is worked out on the phone and the invitation doesn't carry it.
                    Text("Invited to co-own")
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer(minLength: Spacing.s0)
            }
        }
        .homeFormPreviewCard()
        .accessibilityElement(children: .combine)
    }

    private func tile(_ icon: PantopusIcon, ink: Color, fill: Color) -> some View {
        Icon(icon, size: 18, color: ink)
            .frame(width: 40, height: 40)
            .background(fill, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
    }

    private var email: String {
        viewModel.fields[.email]?.value.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }

    private var steps: [String] {
        [
            "They need a Pantopus account with this email.",
            viewModel.fastTrack
                ? "You vouch for them, and they still verify that they own the home."
                : "They verify that they own the home.",
            "Once they're verified, they're listed as an owner beside you."
        ]
    }
}
