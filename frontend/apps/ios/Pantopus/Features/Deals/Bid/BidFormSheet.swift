//
//  BidFormSheet.swift
//  Pantopus
//
//  "Send a bid" while `gig_scope` is on (`docs/product/deal-agent/design-revision-2.html`, 09B and 02A, and
//  `03-seven-screens.html`, 17): the time, the total, what is part of it, then what the helper takes home, and only then
//  the button that sends. One sheet with its pages on a stack of its own, so folding or turning keeps every one.
//

import SwiftUI

struct BidFormSheet: View {
    @State private var model: BidFormModel
    /// It was sent: the words to show, and the page behind reads again.
    private let onSent: (String) -> Void
    private let onSetUpPayouts: () -> Void
    @State private var asksToClose = false
    @Environment(\.dismiss) private var dismiss

    init(target: BidFormTarget, onSent: @escaping (String) -> Void, onSetUpPayouts: @escaping () -> Void) {
        _model = State(initialValue: BidFormModel(target: target))
        self.onSent = onSent
        self.onSetUpPayouts = onSetUpPayouts
    }

    /// What is filled in waits as a draft while the payouts are set up.
    private func setUpPayouts() {
        model.saveDraft()
        onSetUpPayouts()
    }

    var body: some View {
        NavigationStack(path: $model.path) {
            BidFormPage(model: model, onClose: close, onSaveDraft: saveDraft, onSetUpPayouts: setUpPayouts)
                .toolbar(.hidden, for: .navigationBar)
                .navigationDestination(for: BidFormModel.Page.self) { page in
                    destination(page)
                        .toolbar(.hidden, for: .navigationBar)
                }
        }
        .task { await model.read() }
        .interactiveDismissDisabled(model.isTouched || model.isSending)
        .closesOnEscape(enabled: !model.isSending, perform: close)
        .confirmationDialog("Keep this \(model.noun) as a draft?", isPresented: $asksToClose, titleVisibility: .visible) {
            Button("Save draft") { saveDraft() }
            Button("Discard changes", role: .destructive) { dismiss() }
            Button("Keep editing", role: .cancel) {}
        } message: {
            Text("A draft stays on this phone. Nothing is sent.")
        }
        .presentationSizingPageOnIPad()
        .accessibilityIdentifier("bidForm")
    }

    @ViewBuilder
    private func destination(_ page: BidFormModel.Page) -> some View {
        switch page {
        case let .requirement(key): BidAnswerPage(model: model, key: key, onClose: close)
        case .extras:
            BidExtrasPage(
                options: model.extraOptions,
                extras: $model.extras,
                onBack: { if !model.path.isEmpty { model.path.removeLast() } },
                onClose: close
            )
        case .review: BidReviewPage(model: model, onClose: close, onSetUpPayouts: setUpPayouts) { sent() }
        case .trip: BidTripPage(model: model, onClose: close)
        }
    }

    private func close() {
        guard !model.isSending else { return }
        Keyboard.close()
        if model.isTouched { asksToClose = true } else { dismiss() }
    }

    private func saveDraft() {
        Keyboard.close()
        model.saveDraft()
        dismiss()
    }

    private func sent() {
        let total = model.totalText ?? ""
        let words = switch model.target.kind {
        case .bid: model.isEditing ? "Your \(total) bid is up to date." : "Your \(total) bid is sent."
        case .yes: "You said yes to \(total)."
        case .suggest: "You suggested \(total)."
        }
        dismiss()
        onSent(words)
    }
}

/// 09B: the form itself.
private struct BidFormPage: View {
    @Bindable var model: BidFormModel
    let onClose: () -> Void
    let onSaveDraft: () -> Void
    let onSetUpPayouts: () -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: model.screenTitle, isBusy: model.isSending, onClose: onClose)
            ScrollView {
                Group {
                    switch model.stage {
                    case .reading: DealSkeleton(rows: 5)
                    case let .unread(words): DealUnread(words: words) { await model.read() }
                    case .ready: form
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            .scrollDismissesKeyboard(.interactively)
            .bringsRefusalIntoSight(model.refusal)
            if model.stage == .ready { buttons }
        }
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("bidForm.page")
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealHeading(text: model.heading)
            if let words = model.taskChanged { DealCard(title: words, tone: .warning, identifier: "bidForm.changed") }
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                time
                PlaceRowDivider()
                if model.target.kind == .yes {
                    DealRow(label: "Their price", value: model.totalText ?? "", identifier: "bidForm.total")
                } else {
                    DealAmountRow(
                        label: model.target.kind == .bid ? "Total bid" : "Your price",
                        placeholder: model.postedText.map { "More than \($0)" } ?? "$0",
                        text: $model.total,
                        identifier: "bidForm.total"
                    )
                }
            }
            if model.target.kind == .suggest, !model.isEditing {
                DealNote(text: "You can do this once. They\u{2019}ll say yes or pass.").accessibilityIdentifier("bidForm.once")
            }
            if !model.rows.isEmpty {
                DealOverline(text: "What will you provide?")
                ForEach(model.rows) { row in answer(row) }
            }
            ForEach(model.posters) { DealNote(text: $0.label) }
            if !model.extraOptions.isEmpty {
                PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                    DealRow(label: "Other paid extras", value: model.extrasText, opens: true, identifier: "bidForm.extras") {
                        Keyboard.close()
                        model.path.append(.extras)
                    }
                }
            }
            if !model.rows.isEmpty {
                DealNote(text: "Each row opens Included, Excluded or Unsure."
                    + (model.target.kind == .suggest ? "" : " You can add notes about access or equipment."))
            }
            note
            if let coverage = model.coverage {
                DealCard(title: coverage.title, line: coverage.line, tone: coverage.tone, identifier: "bidForm.coverage")
            }
            BidRefusal(model: model, onSetUpPayouts: onSetUpPayouts)
        }
    }

    private func answer(_ row: GigRequirementRow) -> some View {
        let given = model.answers[row.key]
        return DealCard(
            title: row.label,
            line: given == .included ? nil : given.map(\.label) ?? "Not answered yet",
            isChosen: given == .included,
            opens: true,
            identifier: "bidForm.row.\(row.key)"
        ) {
            Keyboard.close()
            model.path.append(.requirement(row.key))
        }
        .accessibilityValue(given?.label ?? "Not answered yet")
    }

    private var time: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: "Your time",
                value: model.timeText,
                problem: model.timeProblem,
                opens: true,
                isOpen: model.opensTime,
                identifier: "bidForm.time"
            ) {
                Keyboard.close()
                model.proposeTime()
                withAnimation(.easeInOut(duration: 0.2)) { model.opensTime.toggle() }
            }
            if model.opensTime, let starts = model.starts, let ends = model.ends {
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    DatePicker(
                        "Start",
                        selection: Binding(get: { starts }, set: { model.setStart($0) }),
                        in: startRange(starts),
                        displayedComponents: [.date, .hourAndMinute]
                    )
                    .accessibilityIdentifier("bidForm.time.start")
                    DatePicker(
                        "Finish",
                        selection: Binding(get: { ends }, set: { model.ends = $0 }),
                        in: starts.addingTimeInterval(300)...max(ends, starts.addingTimeInterval(24 * 3600)),
                        displayedComponents: [.date, .hourAndMinute]
                    )
                    .accessibilityIdentifier("bidForm.time.end")
                    Button { model.clearTime() } label: {
                        Text("Leave my time out")
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.primaryInk)
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                            .pointerHighlightsWords()
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("bidForm.time.clear")
                }
                .datePickerStyle(.compact)
                .environment(\.timeZone, model.zone)
                .environment(\.calendar, DealTimes.calendar(model.zone))
                .scaledFont(15)
                .tint(Theme.Color.primary600)
                .padding(.bottom, Spacing.s2)
            }
        }
    }

    /// Inside the task's own window, where it has one; what stands there is always in it.
    private func startRange(_ shown: Date) -> ClosedRange<Date> {
        let window = model.window ?? Date()...Date().addingTimeInterval(180 * 24 * 3600)
        return min(window.lowerBound, shown)...max(window.upperBound, shown)
    }

    private var note: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            DealOverline(text: model.target.kind == .suggest ? "Why?" : "Note")
            TextField(
                "",
                text: $model.note,
                prompt: Text(model.target.kind == .suggest ? "What makes it cost more" : "Anything they should know"),
                axis: .vertical
            )
            .scaledFont(15)
            .foregroundStyle(Theme.Color.appText)
            .lineLimit(2...6)
            .padding(.vertical, 2)
            .typesInFieldOnTap()
            .dealBox()
            .accessibilityLabel(model.target.kind == .suggest ? "Why this price" : "Note")
            .accessibilityIdentifier("bidForm.note")
        }
    }

    /// The one thing a review can't do without.
    private var firstStep: String? {
        model.totalCents == nil ? "Enter your total first." : nil
    }

    private var buttons: some View {
        DealBottomBar(
            primary: DealAct(
                title: "Review \(model.totalText.map { "\($0) " } ?? "")\(model.noun)",
                isEnabled: model.canReview && NetworkMonitor.shared.isOnline,
                isBusy: model.isLooking,
                identifier: "bidForm.review"
            ) {
                Keyboard.close()
                Task { await model.review() }
            },
            // For one that is out already "Save draft" would read like saving the change.
            quiet: DealAct(
                title: model.isEditing ? "Keep as a draft" : "Save draft",
                identifier: "bidForm.saveDraft",
                run: onSaveDraft
            ),
            why: NetworkMonitor.shared.isOnline ? model.stillNeeds ?? firstStep : DealWords.offline,
            isNextStep: NetworkMonitor.shared.isOnline && model.stillNeeds == nil
        )
    }
}

/// Why it wasn't sent, with the way to set up payouts where that is the reason.
struct BidRefusal: View {
    let model: BidFormModel
    let onSetUpPayouts: () -> Void

    var body: some View {
        if let words = model.refusal {
            DealCard(
                title: model.refusalTitle ?? words,
                line: model.refusalTitle == nil ? nil : words,
                tone: .warning,
                identifier: "bidForm.refusal"
            )
            .id(RefusalInSight.place)
            if model.needsPayouts {
                DecisionButton(act: Decision.Act(id: "wallet", title: "Go to Wallet", style: .outlined), action: onSetUpPayouts)
                    .accessibilityIdentifier("bidForm.wallet")
            }
        }
    }
}

extension GigScopeAnswer {
    var label: String {
        switch self {
        case .included: "Included"
        case .excluded: "Excluded"
        case .unsure: "Unsure"
        }
    }
}
