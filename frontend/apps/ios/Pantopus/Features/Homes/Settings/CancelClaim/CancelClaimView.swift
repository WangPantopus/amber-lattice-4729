//
//  CancelClaimView.swift
//  Pantopus
//
//  Destructive confirmation to cancel an ownership claim or a renter's
//  residency document. Mirrors Android `CancelClaimScreen`.
//

import SwiftUI

public struct CancelClaimView: View {
    @State private var viewModel: CancelClaimViewModel
    private let onBack: @MainActor () -> Void
    private let onCancelled: @MainActor () -> Void

    public init(
        viewModel: CancelClaimViewModel,
        onBack: @escaping @MainActor () -> Void,
        onCancelled: @escaping @MainActor () -> Void
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onBack = onBack
        self.onCancelled = onCancelled
    }

    public var body: some View {
        // On a big screen the button sits with the question, in a card; on phones it is the form's bottom button.
        let isCard = WideLayout.isBigScreen
        return FormShell(
            title: "Cancel claim",
            leading: .back,
            rightActionLabel: nil,
            bottomActionLabel: isCard ? nil : actionLabel,
            isValid: viewModel.canSubmit,
            isDirty: false,
            isSaving: viewModel.isSubmitting,
            onClose: onBack,
            onCommit: { viewModel.submit() },
            content: {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if let errorMessage = viewModel.errorMessage {
                        Text(errorMessage)
                            .pantopusTextStyle(.small)
                            .foregroundStyle(Theme.Color.error)
                            .accessibilityIdentifier("cancelClaimError")
                    }
                    switch viewModel.phase {
                    case .loading:
                        Shimmer(width: 320, height: 120, cornerRadius: Radii.lg)
                    case let .error(message):
                        Text(message)
                            .pantopusTextStyle(.small)
                            .foregroundStyle(Theme.Color.error)
                            .accessibilityIdentifier("cancelClaimLoadError")
                    case .noClaim:
                        // No claim, so no kind to name (ownership or residency).
                        Text("No open claim for this home.")
                            .pantopusTextStyle(.small)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    case .ready, .submitting:
                        Text(viewModel.isResidency ? "Cancel this residency claim?" : "Cancel this ownership claim?")
                            .font(.system(size: 20, weight: .bold))
                            .foregroundStyle(Theme.Color.appText)
                            .accessibilityAddTraits(.isHeader)
                        Text(
                            "Your pending claim will be withdrawn. Its verification and audit history will be retained. "
                                + "You can start a new claim later if needed."
                        )
                        .pantopusTextStyle(.small)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    }
                    if isCard {
                        PrimaryButton(
                            title: actionLabel,
                            isLoading: viewModel.isSubmitting,
                            isEnabled: viewModel.canSubmit && !viewModel.isSubmitting
                        ) { viewModel.submit() }
                            .accessibilityIdentifier("formBottomCommitButton")
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(Spacing.s4)
                .shortPageCard(pageInsets: Spacing.s4 + Spacing.s8)
            }
        )
        .hidesTabBar()
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("cancelClaim")
        .task { viewModel.load() }
        .onChange(of: viewModel.shouldDismissAfterCancel) { _, shouldDismiss in
            guard shouldDismiss else { return }
            viewModel.acknowledgeDismiss()
            onCancelled()
        }
    }

    private var actionLabel: String {
        if viewModel.isSubmitting { return "Cancelling…" }
        if case .error = viewModel.phase, viewModel.canSubmit { return "Try again" }
        return "Cancel claim"
    }
}
