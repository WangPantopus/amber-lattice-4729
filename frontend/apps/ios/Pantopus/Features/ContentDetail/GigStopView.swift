import SwiftUI

struct GigStopView: View {
    @State var model: GigStopViewModel
    /// The poster set this task's price, so there is no bidding to reopen.
    var hasPostersPrice = false
    /// Pantopus made this booking by itself: its own words, and no reason has to be given for what costs nothing.
    var booking: AutomaticBooking?
    /// Two people agreed on it in private: nobody else is asked when one of them leaves.
    var isPrivateVisit = false
    /// As it stood when the sheet opened: once it is canceled the page behind has none any more.
    @State private var opened: AutomaticBooking?
    @State private var confirming = false
    @Environment(\.dismiss) private var dismiss

    private var actionLabel: String {
        if let cancel = leaving?.cancel, cancel.action == model.displayedAction.rawValue { return cancel.label }
        return hasPostersPrice && model.displayedAction == .reopenBidding ? "Replace worker" : model.displayedAction.label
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
            .onAppear { opened = opened ?? booking }
            .task {
                await model.checkStatus()
                model.chooseOpening()
            }
            .onDisappear { model.retire() }
            .onChange(of: model.maySubmit) { _, allowed in if !allowed { confirming = false } }
        }
        .closesOnEscape(model.completed ? "Done" : "Close", perform: close)
    }

    private var leaving: AutomaticBooking? {
        opened ?? booking
    }

    /// This is the button on the booking's card. Leaving such a booking never costs anything, so it goes out without a reason too.
    private var leavesBooking: Bool {
        leaving?.cancel?.action == model.displayedAction.rawValue
    }

    private var needsReason: Bool {
        model.preview?.reasonNeeded ?? !leavesBooking
    }

    /// Before it is sent, what leaving such a booking does. What came of it is said as for every task.
    private var consequence: String {
        if isPrivateVisit, model.mayChoose, model.preview?.eligible == true, model.displayedAction.resultingStatus == "open" {
            let told = model.displayedAction == .workerRelease ? "They\u{2019}re" : "Your helper is"
            let hold = model.preview?.financialAction == .release ? " " + model.consequence : ""
            return told + " told, and this visit ends. Nobody else is asked." + hold
        }
        guard leavesBooking, model.mayChoose else { return model.consequence }
        return model.displayedAction == .workerRelease
            ? "They\u{2019}re told, and the task opens for others again." + holdLine(whose: "their")
            : "Your helper is told, and your task opens for offers again." + holdLine(whose: "your")
    }

    /// The hold can be over before the booking is: the server says what happens to the money, once it has answered.
    private func holdLine(whose: String) -> String {
        guard let action = model.preview?.financialAction else {
            return " If \(whose) money is held for it, that hold is released."
        }
        switch action {
        case .none: return ""
        case .release: return " The hold on \(whose) card is let go."
        case .refund, .review, .fee: return " " + model.consequence
        }
    }

    private var lateLine: String? {
        // A server that answers for the chosen reason has the last word, also with nothing.
        if model.preview?.reasonNeeded != nil { return model.preview?.lateLine }
        return leavesBooking ? leaving?.cancel?.lateLine : nil
    }

    private func close() {
        model.retire()
        dismiss()
    }

    @ViewBuilder private var content: some View {
        if let terms = model.terms {
            Section("Task details") {
                LabeledContent("Task amount", value: PaymentRefundRequestDTO.money(terms.amountCents))
                if model.mayChoose {
                    LabeledContent("Cancellation fee", value: PaymentRefundRequestDTO.money(terms.policyFeeCents))
                }
            }
        }
        Section {
            if !model.isSaidAtTheSwitch {
                Text(consequence.dotsStay).accessibilityIdentifier(model.completed ? "gigStop.completed" : "gigStop.status")
            }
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
        if model.mayChoose {
            GigStopReasons(model: model, hasPostersPrice: hasPostersPrice)
            Section {
                if !needsReason { Text("You don\u{2019}t have to give a reason.").foregroundStyle(Theme.Color.appTextSecondary) }
                if let lateLine { Text(lateLine).accessibilityIdentifier("gigStop.late") }
                Button(actionLabel, role: .destructive) { confirming = true }
                    .disabled(!model.maySubmit || needsReason && model.choice == nil)
                    .accessibilityIdentifier("gigStop.submit")
                    // On the button that asks: the bubble points at it.
                    .confirmationDialog(actionLabel + "?", isPresented: $confirming, titleVisibility: .visible) {
                        Button(actionLabel, role: .destructive) { Task { await model.submit(needsReason: needsReason) } }
                        Button(leavesBooking ? "Keep the booking" : "Keep task", role: .cancel) {}
                    } message: { Text(consequence) }
            }
        }
    }
}
