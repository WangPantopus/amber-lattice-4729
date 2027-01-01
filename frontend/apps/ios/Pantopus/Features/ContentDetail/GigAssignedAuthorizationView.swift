import SwiftUI

struct GigAssignedAuthorizationView: View {
    @State var model: GigAssignedAuthorizationViewModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if model.isCurrent, model.purpose == .first { Text("Task amount: \(PaymentRefundRequestDTO.money(model.amount)) USD.") }
                    Text(model.message).accessibilityIdentifier("gigAuthorization.status")
                    if let error = model.error { Text(error).foregroundStyle(Theme.Color.error) }
                }
                if model.isCurrent {
                    Section {
                        Button(model.busy ? "Checking…" : "Check payment status") { Task { await model.checkStatus() } }
                            .disabled(model.busy).accessibilityIdentifier("gigAuthorization.checkStatus")
                        if model.mayContinue || model.mayRenew {
                            Button(model.continueLabel) { Task { await model.continueAuthorization() } }
                                .accessibilityIdentifier("gigAuthorization.continue")
                        }
                    }
                }
            }
            .tellsCardItsHeight()
            .navigationTitle(model.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", action: close)
                        .disabled(model.busy)
                }
            }
            .interactiveDismissDisabled(model.busy)
            .task { await model.checkStatus() }
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        }
        .closesOnEscape(enabled: !model.busy, perform: close)
    }

    private func close() {
        model.retire()
        dismiss()
    }
}
