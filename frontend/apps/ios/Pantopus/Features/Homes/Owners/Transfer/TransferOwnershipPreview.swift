//
//  TransferOwnershipPreview.swift
//  Pantopus
//
//  What the transfer changes, beside the form on a big screen (`FormShell.livePreview`): who stays on record, who
//  leaves and who joins, and the steps from the confirmation to the new owner. The transfer is always of the person's
//  whole ownership, so it names no shares.
//

import SwiftUI

struct TransferOwnershipPreview: View {
    let viewModel: TransferOwnershipViewModel

    var body: some View {
        HomeFormPreview(
            title: "What this changes",
            caption: "Nothing changes until you confirm.",
            identifier: "transferOwnershipPreview"
        ) {
            // Only once the owners are read: until then a co-owner's approval would be missing from both cards.
            switch viewModel.loadState {
            case .loaded:
                owners
                HomeFormNextSteps(steps: steps)
            case .loading:
                Shimmer(height: 180, cornerRadius: Radii.lg)
                Shimmer(height: 180, cornerRadius: Radii.lg)
            case .error:
                Text("This shows once your home's owners load.")
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .homeFormPreviewCard()
            }
        }
    }

    private var owners: some View {
        VStack(spacing: Spacing.s0) {
            row("You", status: "No longer an owner, still a member", icon: .user, ink: Theme.Color.error)
            divider
            if viewModel.otherOwnerCount > 0 {
                row(coOwners, status: "No change", icon: .users, ink: Theme.Color.appTextSecondary)
                divider
            }
            row(
                viewModel.recipientIsValid ? viewModel.recipientEmail : "The buyer",
                status: "Owner once verified",
                icon: .userCheck,
                ink: Theme.Color.success
            )
        }
        .homeFormPreviewCard()
    }

    private func row(_ name: String, status: String, icon: PantopusIcon, ink: Color) -> some View {
        HStack(spacing: Spacing.s3) {
            Icon(icon, size: 18, color: ink)
                .frame(width: 28, height: 28)
            VStack(alignment: .leading, spacing: 1) {
                Text(name)
                    .pantopusTextStyle(.body)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text(status)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(ink)
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(.vertical, Spacing.s2)
        .accessibilityElement(children: .combine)
    }

    private var divider: some View {
        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
    }

    private var coOwners: String {
        viewModel.coOwnerNames.isEmpty ? "The other owners" : viewModel.coOwnerNames
    }

    private var steps: [String] {
        var steps = ["You confirm with \(viewModel.biometryLabel)."]
        if viewModel.otherOwnerCount > 0 {
            steps.append("\(viewModel.approver) must approve before it takes effect.")
        }
        steps.append("When it takes effect, your own owner record ends.")
        steps.append("The buyer verifies ownership and becomes an owner.")
        return steps
    }
}
