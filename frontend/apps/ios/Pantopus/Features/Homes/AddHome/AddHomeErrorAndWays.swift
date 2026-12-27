//
//  AddHomeErrorAndWays.swift
//  Pantopus
//
//  What went wrong in a step of "Add home" and the ways on from it, above the step.
//

import SwiftUI

struct AddHomeErrorAndWays: View {
    let viewModel: AddHomeWizardViewModel

    var body: some View {
        if let error = viewModel.errorMessage {
            VStack(alignment: .leading, spacing: Spacing.s5) {
                AddHomeErrorBanner(message: error)
                if viewModel.currentStep == .confirm {
                    Button("Try again", action: viewModel.retryCheckAddress)
                        .disabled(viewModel.isCheckingAddress || !viewModel.isCurrent)
                    Button("Edit address", action: viewModel.leadingTapped)
                    if !viewModel.unitChoices.isEmpty {
                        AddHomeUnitChoices(choices: viewModel.unitChoices, onChoose: viewModel.chooseUnit)
                            .disabled(viewModel.isCheckingAddress || !viewModel.isCurrent)
                    }
                    if viewModel.offersNoUnitAttestation {
                        Button("My home doesn't have a unit number", action: viewModel.attestNoUnit)
                            .disabled(viewModel.isCheckingAddress || !viewModel.isCurrent)
                            .accessibilityIdentifier("addHome_noUnitAttestation")
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            // At its own height: the fold helper sets a fixed one, which the stack would share out again and cut the error short.
            .fixedSize(horizontal: false, vertical: true)
        }
    }
}
