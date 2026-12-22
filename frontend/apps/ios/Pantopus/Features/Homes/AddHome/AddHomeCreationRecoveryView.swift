import SwiftUI

struct AddHomeCreationRecoveryView: View {
    @Bindable var viewModel: AddHomeWizardViewModel
    @State private var confirmsCancellation = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            HeadlineBlock(headline)
            SubcopyBlock(explanation)
            if let draft = viewModel.pendingCreation {
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    Text(draft.residencyHomeId != nil ? "Your residency request" : draft.form.details.nickname
                        .isEmpty ? "Your Home request" : draft.form.details.nickname)
                        .pantopusTextStyle(.body)
                        .foregroundStyle(Theme.Color.appText)
                    Text([
                        draft.form.address.street,
                        draft.form.address.unit,
                        draft.form.address.city,
                        draft.form.address.state,
                        draft.form.address.zipCode
                    ].filter { !$0.isEmpty }.joined(separator: ", "))
                        .pantopusTextStyle(.body)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    if let role = draft.form.role { Text(role.label).pantopusTextStyle(.caption) }
                    let count = draft.body.dictValue?["access_secrets"]?.arrayValue?.count ?? 0
                    if count > 0 {
                        Text("\(count) access \(count == 1 ? "detail" : "details") included")
                            .pantopusTextStyle(.caption)
                    }
                }
                .padding(Spacing.s4)
                .frame(maxWidth: .infinity, alignment: .leading)
                // On a big screen the step is a card itself, and this one sits in it.
                .background(WideLayout.isBigScreen ? Theme.Color.appSurfaceSunken : Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg))
            }
            if viewModel.creationOutcome?.isTerminal != true, viewModel.pendingCreation != nil {
                Button("Check status", action: viewModel.checkCreationStatus)
                    .frame(minHeight: 44)
                    .disabled(viewModel.isSubmitting)
                    .accessibilityIdentifier("addHomeRecoveryCheck")
                Button("Cancel request", role: .destructive) { confirmsCancellation = true }
                    .frame(minHeight: 44)
                    .disabled(viewModel.isSubmitting)
                    .accessibilityIdentifier("addHomeRecoveryCancel")
                    .dialogsOpenHere { $0.modifier(cancelQuestion(.button("cancel"))) }
            }
            // A saved Home needs no recovery note; unavailable storage can't promise one.
            if viewModel.creationStorageUnavailable {
                Text("Keep this screen open and retry recovery before starting another request.")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            } else if viewModel.creationOutcome?.state != .completed {
                Text("The original details are saved securely on this device. You can close this screen and return to Add Home.")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .shortPageCard(padding: Spacing.s5, pageInsets: Spacing.s4 + Spacing.s8)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("addHomeCreationRecovery")
        .modifier(cancelQuestion(.screen))
    }

    private func cancelQuestion(_ place: DialogPlace) -> CancelRequestQuestion {
        CancelRequestQuestion(isAsked: $confirmsCancellation, place: place, cancel: viewModel.cancelCreation)
    }

    private var headline: String {
        if viewModel.creationStorageUnavailable { return "Recover your saved request" }
        switch viewModel.creationOutcome?.state {
        case .completed: return viewModel.pendingCreation?.residencyHomeId != nil ? "Residency request saved" : "Home saved"
        case .cancelled: return "Request cancelled"
        case .rejected:
            return viewModel.pendingCreation?.residencyHomeId != nil ? "Review your residency request" : "Review your Home details"
        case .pending, nil:
            return viewModel.pendingCreation?.residencyHomeId != nil ? "Recover your residency request" : "Finish adding your Home"
        }
    }

    private var explanation: String {
        if viewModel.creationStorageUnavailable {
            return "Recovery storage is unavailable. Retry recovery before making another Home request."
        }
        switch viewModel.creationOutcome?.state {
        case .completed:
            if viewModel.pendingCreation?.residencyHomeId != nil {
                return "Your residency request is recorded. Open My Homes to check its current status, "
                    + "household access and verification steps."
            }
            return viewModel.completionOpensYourPlace
                ? "Open Your Place to see your Home and its verification options. Saving a Home does not verify residency or ownership."
                : "Open My Homes to see your current setup and verification options. Saving a Home does not verify residency or ownership."
        case .cancelled:
            if viewModel.pendingCreation?.residencyHomeId != nil {
                return "This request cannot submit a residency claim. Check the street, apartment and relationship before starting again."
            }
            return "This request can no longer create a Home. You can edit its details and start again."
        case .rejected:
            return viewModel.creationOutcome?.error ?? "The server rejected this request. Review its details before trying again."
        case .pending, nil:
            return "The save has not been confirmed. Check its status, try saving the same details again, "
                + "or cancel the request before editing."
        }
    }
}

private struct CancelRequestQuestion: ViewModifier {
    @Binding var isAsked: Bool
    let place: DialogPlace
    let cancel: @MainActor () -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(
            "Cancel this Home request?",
            isPresented: place.isPresented(isAsked ? "cancel" : nil) { isAsked = false },
            titleVisibility: .visible
        ) {
            Button("Cancel request", role: .destructive, action: cancel)
                .accessibilityIdentifier("addHomeRecoveryCancelConfirm")
            Button("Keep request", role: .cancel) {}
        } message: {
            Text(
                "We’ll check whether it has finished. If the request was already saved, you’ll see that result. "
                    + "Cancellation cannot undo a saved Home or residency request."
            )
        }
    }
}
