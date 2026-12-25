import SwiftUI

struct GigStopView: View {
    @State var model: GigStopViewModel
    @State var reason = GigStopReason.changedPlans
    /// The poster set this task's price, so there is no bidding to reopen.
    var hasPostersPrice = false
    @State private var confirming = false
    @Environment(\.dismiss) private var dismiss

    private var actionLabel: String {
        hasPostersPrice && model.displayedAction == .reopenBidding ? "Replace worker" : model.displayedAction.label
    }

    var body: some View {
        NavigationStack {
            Form {
                if model.isCurrent {
                    content
                } else {
                    Text(model.message).accessibilityIdentifier("gigStop.sessionChanged")
                }
            }
            .tellsCardItsHeight()
            .navigationTitle(actionLabel)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(model.completed ? "Done" : "Close", action: close)
                }
            }
            .task { await model.checkStatus() }
            .onDisappear { model.retire() }
            .onChange(of: model.maySubmit) { _, allowed in if !allowed { confirming = false } }
            .confirmationDialog(actionLabel + "?", isPresented: $confirming, titleVisibility: .visible) {
                Button(actionLabel, role: .destructive) { Task { await model.submit(reason: reason) } }
                Button("Keep task", role: .cancel) {}
            } message: { Text(model.message) }
        }
        .closesOnEscape(model.completed ? "Done" : "Close", perform: close)
    }

    private func close() {
        model.retire()
        dismiss()
    }

    @ViewBuilder private var content: some View {
        if let terms = model.terms {
            Section("Task details") {
                LabeledContent("Task amount", value: PaymentRefundRequestDTO.money(terms.amountCents))
                if model.maySubmit {
                    LabeledContent("Cancellation fee", value: PaymentRefundRequestDTO.money(terms.policyFeeCents))
                }
            }
        }
        Section {
            Text(model.message).accessibilityIdentifier(model.completed ? "gigStop.completed" : "gigStop.status")
            if let error = model.error { Text(error).foregroundStyle(Theme.Color.error).accessibilityIdentifier("gigStop.error") }
            if !model.completed {
                Button(model.busy ? "Checking…" : "Check status") { Task { await model.checkStatus() } }
                    .disabled(model.busy)
                    .accessibilityIdentifier("gigStop.checkStatus")
            }
            if model.mayRetry {
                Button("Retry this request") { Task { await model.retry() } }
                    .accessibilityIdentifier("gigStop.retry")
            }
        }
        if model.maySubmit {
            Section {
                Picker("Reason", selection: $reason) {
                    ForEach(GigStopReason.choices(for: model.displayedAction, hasPostersPrice: hasPostersPrice), id: \.self) {
                        Text($0.label).tag($0)
                    }
                }
                if reason == .biggerThanDescribed {
                    Text("They'll be told it was bigger than described. This leaves no mark against you.")
                        .accessibilityIdentifier("gigStop.biggerThanDescribed")
                }
                Button(actionLabel, role: .destructive) { confirming = true }
                    .accessibilityIdentifier("gigStop.submit")
            }
        }
    }
}
