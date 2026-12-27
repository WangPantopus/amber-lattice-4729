//
//  GigStopReasons.swift
//  Pantopus
//
//  The part of a task's cancel page that asks why. What a reason does to the late fee stands right under it, before the button.
//

import SwiftUI

struct GigStopReasons: View {
    @Bindable var model: GigStopViewModel
    /// The poster set this task's price, so a helper can say that it was bigger than described.
    var hasPostersPrice = false

    var body: some View {
        let told = model.toldChoices(hasPostersPrice: hasPostersPrice)
        if !told.isEmpty {
            Section(model.toldLine) {
                ForEach(told) { row($0) }
                if model.choice?.reason == .biggerThanDescribed {
                    Text("They'll be told it was bigger than described. This leaves no mark against you.")
                        .accessibilityIdentifier("gigStop.biggerThanDescribed")
                }
            }
        }
        if !model.privateChoices.isEmpty {
            Section(model.privateLine) {
                ForEach(model.privateChoices) { row($0) }
                if let safety = model.choice?.safety { GigStopSafety(safety: safety, personId: model.otherPerson) }
            }
        }
        if let fee = model.choice?.fee { lateFee(fee) }
    }

    private func row(_ choice: GigStopChoice) -> some View {
        let isChosen = model.choice?.id == choice.id
        return Button { Task { await model.choose(choice) } } label: {
            HStack(spacing: Spacing.s3) {
                Text(choice.label)
                    .foregroundStyle(Theme.Color.appText)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if isChosen { Icon(.check, size: 18, color: Theme.Color.primary600) }
            }
            .contentShape(Rectangle())
        }
        .disabled(model.busy)
        .accessibilityAddTraits(isChosen ? .isSelected : [])
        .accessibilityIdentifier("gigStop.reason.\(choice.id)")
    }

    /// "The $5 late fee is waived this time." Or it stays, and somebody can look at it first.
    private func lateFee(_ fee: GigStopChoice.Fee) -> some View {
        Section("Late fee") {
            Text(fee.line.dotsStay).accessibilityIdentifier("gigStop.fee")
            if let ask = fee.ask {
                Toggle(ask.label, isOn: $model.asksAboutFee)
                    .disabled(model.busy)
                    .accessibilityIdentifier("gigStop.fee.ask")
                if model.asksAboutFee { Text(ask.line.dotsStay).accessibilityIdentifier("gigStop.fee.ask.line") }
            }
        }
    }
}

/// "In danger? Call 911.", with the two ways that exist. Neither cancels the task.
private struct GigStopSafety: View {
    let safety: GigStopChoice.Safety
    let personId: String?
    @State private var asksToBlock = false
    @State private var isBlocked = false
    @State private var isReporting = false
    @State private var words: String?

    var body: some View {
        Text(safety.line)
            .fontWeight(.semibold)
            .foregroundStyle(Theme.Color.warning)
            .accessibilityIdentifier("gigStop.safety")
        if let personId {
            Button(isBlocked ? "Blocked" : safety.block, role: .destructive) { asksToBlock = true }
                .disabled(isBlocked)
                .accessibilityIdentifier("gigStop.block")
                .alert("\(safety.block)?", isPresented: $asksToBlock) {
                    Button(safety.block, role: .destructive) { Task { await block(personId) } }
                    Button("Not now", role: .cancel) {}
                } message: {
                    Text("They can\u{2019}t write to you or see your things. The task stays until you cancel it.")
                }
            Button(safety.report) { isReporting = true }
                .accessibilityIdentifier("gigStop.report")
                .sheet(isPresented: $isReporting) {
                    ReportUserSheet(
                        userId: personId,
                        handle: nil,
                        displayName: "them",
                        onClose: { isReporting = false },
                        onSubmitted: {
                            isReporting = false
                            words = "Reported. Somebody at Pantopus looks at it."
                        }
                    )
                }
        }
        if let words { Text(words).accessibilityIdentifier("gigStop.safety.words") }
    }

    private func block(_ personId: String) async {
        do {
            _ = try await APIClient.shared.request(BlocksEndpoints.block(userId: personId), as: EmptyResponse.self)
            ReinventedViewerPresenter.shared.authorChanged()
            isBlocked = true
            words = nil
        } catch {
            words = "They aren\u{2019}t blocked yet. Try again."
        }
    }
}
