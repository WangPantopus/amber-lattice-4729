//
//  GigTaskWordsSections.swift
//  Pantopus
//
//  What the server says about a task that somebody has taken, as cards and sheets, with the same words as the
//  website: what silence means once the work is marked done, "Report a problem", ending it by agreement, and the
//  way out after a block.
//

import SwiftUI

// MARK: - Cards

/// Whoever blocked the other side: this task still stands, and here is the way out. Nobody else sees it.
struct GigBlockedCard: View {
    let blocked: GigBlockedDTO
    let onAct: @MainActor (_ step: String) -> Void

    var body: some View {
        if let line = blocked.line, let step = blocked.step {
            GigNoteCard(title: "You blocked the other side", text: line, identifier: "gigDetail.blocked") {
                if step != "open" {
                    GigNoteButton(title: blocked.label ?? "Open the task", identifier: "gigDetail.blocked.act") { onAct(step) }
                }
            }
        }
    }
}

/// A new time for a booked task: the helper says yes or no, the poster reads what became of it and can suggest another.
struct GigNewTimeCard: View {
    let newTime: GigNewTimeDTO
    let onSuggest: @MainActor () -> Void
    let onAnswer: @MainActor (_ answer: String) async -> GigDetailViewModel.StepOutcome

    @State private var isSending = false
    @State private var failure: String?

    private var title: String {
        guard newTime.state == "asked" else { return "The time of this task" }
        return newTime.mine == true ? "You suggested a new time" : "Does another time work for you?"
    }

    var body: some View {
        if let line = newTime.line {
            GigNoteCard(title: title, text: line, identifier: "gigDetail.newTime") { answers }
        }
    }

    @ViewBuilder private var answers: some View {
        Group {
            if newTime.allows("yes") {
                GigNoteButton(title: "Yes, that works", identifier: "gigDetail.newTime.yes") { send("yes") }
            }
            if newTime.allows("no") {
                GigNoteButton(title: "I can’t then", isQuiet: true, identifier: "gigDetail.newTime.no") { send("no") }
            }
            if newTime.allows("suggest") {
                GigNoteButton(title: "Suggest another time", isQuiet: true, identifier: "gigDetail.newTime.suggest") { onSuggest() }
            }
            if newTime.allows("withdraw") {
                GigNoteButton(title: "Take it back", isQuiet: true, identifier: "gigDetail.newTime.withdraw") { send("withdraw") }
            }
        }
        .disabled(isSending)
        if let failure {
            Text(failure).font(.system(size: 13)).foregroundStyle(Theme.Color.error).accessibilityIdentifier("gigDetail.newTime.error")
        }
    }

    private func send(_ answer: String) {
        guard !isSending else { return }
        isSending = true
        failure = nil
        Task {
            if case let .failed(message) = await onAnswer(answer) { failure = message }
            isSending = false
        }
    }
}

/// A suggestion to end the task that is open: what a yes means, and the answers this reader can give.
struct GigEndingCard: View {
    let ending: GigEndingDTO
    let onAnswer: @MainActor (_ answer: String) async -> GigDetailViewModel.StepOutcome

    @State private var isSending = false
    @State private var isSure = false
    @State private var failure: String?

    var body: some View {
        if let line = ending.line {
            if ending.allows("ask") {
                // Support has looked at it and the task goes on. The way to suggest it again is in the panel above.
                Text(line)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, Spacing.s5)
                    .padding(.top, Spacing.s3)
            } else {
                GigNoteCard(
                    title: ending.state == "with_support" ? "Support decides" : "Ending this task",
                    text: line,
                    identifier: "gigDetail.ending"
                ) { answers(line) }
            }
        }
    }

    @ViewBuilder private func answers(_ line: String) -> some View {
        Group {
            if ending.allows("agree") {
                GigNoteButton(title: "Agree and end it", identifier: "gigDetail.ending.agree") { isSure = true }
                    .confirmationDialog("End this task?", isPresented: $isSure, titleVisibility: .visible) {
                        Button("Yes, end it", role: .destructive) { send("agree") }
                        Button("Not now", role: .cancel) {}
                    } message: {
                        Text(line)
                    }
            }
            if ending.allows("decline") {
                GigNoteButton(title: "I don’t agree", isQuiet: true, identifier: "gigDetail.ending.decline") { send("decline") }
            }
            if ending.allows("withdraw") {
                GigNoteButton(title: "Take it back", isQuiet: true, identifier: "gigDetail.ending.withdraw") { send("withdraw") }
            }
        }
        .disabled(isSending)
        if let failure {
            Text(failure).font(.system(size: 13)).foregroundStyle(Theme.Color.error).accessibilityIdentifier("gigDetail.ending.error")
        }
    }

    private func send(_ answer: String) {
        guard !isSending else { return }
        isSending = true
        failure = nil
        Task {
            if case let .failed(message) = await onAnswer(answer) { failure = message }
            isSending = false
        }
    }
}

// MARK: - Sheets

/// "End this task": how it works, why, and anything to add.
struct GigEndSheet: View {
    let ending: GigEndingDTO
    let onSubmit: @MainActor (_ reason: String, _ note: String?) async -> String?
    let onDismiss: @MainActor () -> Void

    @State private var reason: String?
    @State private var note = ""
    @State private var isSending = false
    @State private var failure: String?

    var body: some View {
        GigStepSheet(title: "End this task", text: ending.rule ?? "", height: 580, identifier: "gigDetail.endSheet") {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("Why?").font(.system(size: 14, weight: .semibold)).foregroundStyle(Theme.Color.appText)
                ForEach(ending.reasons ?? []) { choice in
                    RadioRow(label: choice.label, selected: reason == choice.key, identifier: "gigDetail.endSheet.\(choice.key)") {
                        reason = choice.key
                        failure = nil
                    }
                }
            }
            GigStepField(hint: "Anything to add? They read this.", text: $note, max: 1000, identifier: "gigDetail.endSheet.note")
            GigStepButtons(
                no: "Never mind",
                yes: isSending ? "Sending…" : "Suggest ending it",
                failure: failure,
                isSending: isSending,
                identifier: "gigDetail.endSheet",
                onNo: onDismiss,
                onYes: submit
            )
        }
        .sendsOnCommandReturn("Suggest Ending It", enabled: reason != nil, isSending: isSending, perform: submit)
        .keepsTypedWords(isSending || !note.isEmpty)
        .closesOnEscape("Never Mind", enabled: !isSending && note.isEmpty, perform: onDismiss)
    }

    private func submit() {
        guard !isSending else { return }
        guard let reason else { return failure = "Choose what fits best." }
        isSending = true
        failure = nil
        let said = note.trimmingCharacters(in: .whitespacesAndNewlines)
        Task {
            failure = await onSubmit(reason, said.isEmpty ? nil : said)
            isSending = false
        }
    }
}

/// "Report a problem" with work marked done: nothing is confirmed or charged by itself from then on, and support answers.
/// At any other time "Something went wrong", for either side.
struct GigProblemSheet: View {
    enum Kind: Equatable {
        case markedDone(again: Bool, paid: Bool)
        case anyTime(hasStops: Bool)
    }

    let kind: Kind
    /// `leg`: the stop it is about, pickup or dropoff.
    let onSubmit: @MainActor (_ message: String, _ leg: String?) async -> String?
    let onDismiss: @MainActor () -> Void

    @State private var message = ""
    @State private var leg: String?
    @State private var isSending = false
    @State private var failure: String?

    var body: some View {
        GigStepSheet(
            title: title,
            text: text,
            height: asksForStop ? 520 : nil,
            identifier: "gigDetail.problemSheet"
        ) {
            if asksForStop { stops }
            GigStepField(hint: "What went wrong?", text: $message, max: 3000, identifier: "gigDetail.problemSheet.message")
            GigStepButtons(
                no: "Cancel",
                yes: isSending ? "Sending…" : "Send to support",
                failure: failure,
                isSending: isSending,
                identifier: "gigDetail.problemSheet",
                onNo: onDismiss,
                onYes: submit
            )
        }
        .sendsOnCommandReturn("Send to Support", enabled: !message.isEmpty, isSending: isSending, perform: submit)
        .keepsTypedWords(isSending || !message.isEmpty)
        .closesOnEscape("Cancel", enabled: !isSending && message.isEmpty, perform: onDismiss)
    }

    private var title: String {
        switch kind {
        case let .markedDone(again, _): again ? "Write to support" : "Report a problem"
        case .anyTime: "Something went wrong"
        }
    }

    private var text: String {
        switch kind {
        case let .markedDone(_, paid):
            "Your message goes to support with the task in it, and they answer by email. Nothing is "
                + "\(paid ? "charged" : "confirmed") by itself until it’s settled."
        case .anyTime:
            "A person at Pantopus reads this and answers. The other side doesn’t see what you write."
        }
    }

    private var asksForStop: Bool {
        kind == .anyTime(hasStops: true)
    }

    private var stops: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("What is it about?").font(.system(size: 14, weight: .semibold)).foregroundStyle(Theme.Color.appText)
            RadioRow(label: "The whole task", selected: leg == nil, identifier: "gigDetail.problemSheet.whole") { leg = nil }
            RadioRow(label: "The pickup", selected: leg == "pickup", identifier: "gigDetail.problemSheet.pickup") { leg = "pickup" }
            RadioRow(label: "The drop-off", selected: leg == "dropoff", identifier: "gigDetail.problemSheet.dropoff") { leg = "dropoff" }
        }
        .disabled(isSending)
    }

    private func submit() {
        guard !isSending else { return }
        let said = message.trimmingCharacters(in: .whitespacesAndNewlines)
        guard said.count >= 5 else { return failure = "Tell us in a few words what went wrong." }
        isSending = true
        failure = nil
        Task {
            failure = await onSubmit(said, leg)
            isSending = false
        }
    }
}

private struct GigStepSheet<Content: View>: View {
    let title: String
    let text: String
    /// For a sheet with more than half a screen holds: its buttons stay in sight.
    var height: CGFloat?
    let identifier: String
    @ViewBuilder let content: () -> Content

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(title)
                        .font(.system(size: 18, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityAddTraits(.isHeader)
                    Text(text)
                        .font(.system(size: 13.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                content()
            }
            .padding(Spacing.s5)
        }
        .presentationDetentsFittingContentOnIPad([height.map { .height($0) } ?? .medium, .large])
        .accessibilityIdentifier(identifier)
    }
}

private struct GigStepField: View {
    let hint: String
    @Binding var text: String
    let max: Int
    let identifier: String

    var body: some View {
        TextField(hint, text: $text, axis: .vertical)
            .lineLimit(3...6)
            .font(.system(size: 14))
            .foregroundStyle(Theme.Color.appText)
            .padding(Spacing.s3)
            .typesInFieldOnTap()
            .background(Theme.Color.appSurfaceSunken)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .onChange(of: text) { _, new in if new.count > max { text = String(new.prefix(max)) } }
            .accessibilityIdentifier(identifier)
    }
}

private struct GigStepButtons: View {
    let no: String
    let yes: String
    let failure: String?
    let isSending: Bool
    let identifier: String
    let onNo: @MainActor () -> Void
    let onYes: @MainActor () -> Void

    var body: some View {
        if let failure {
            Text(failure).font(.system(size: 13)).foregroundStyle(Theme.Color.error).accessibilityIdentifier("\(identifier).error")
        }
        HStack(spacing: Spacing.s2) {
            SheetButton(title: no, style: .ghost, enabled: !isSending, identifier: "\(identifier).cancel", action: onNo)
            SheetButton(title: yes, style: .primary, enabled: !isSending, identifier: "\(identifier).submit", action: onYes)
        }
    }
}

// MARK: - Before the card is held

/// "Hold $55.00 for Lena Hart?": one question and one text before the card form, on every way to pick somebody. The same words
/// as on the website.
enum GigHoldFirst {
    static let words = "It’s held on your card now, and charged when you confirm the work. If you don’t answer or report a "
        + "problem within three days after it’s marked done, it counts as confirmed."

    static func title(amount: Double?, name: String?) -> String {
        let money = String(format: "$%.2f", amount ?? 0)
        return name.map { "Hold \(money) for \($0)?" } ?? "Hold \(money)?"
    }
}

extension View {
    func asksToHold<Pick>(
        _ pick: Binding<Pick?>, title: (Pick) -> String, onGo: @escaping @MainActor (Pick) -> Void
    ) -> some View {
        alert(
            pick.wrappedValue.map(title) ?? "Hold the money?",
            isPresented: Binding(get: { pick.wrappedValue != nil }, set: { if !$0 { pick.wrappedValue = nil } }),
            presenting: pick.wrappedValue
        ) { chosen in
            Button("Go on") { onGo(chosen) }
            Button("Not now", role: .cancel) {}
        } message: { _ in
            Text(GigHoldFirst.words)
        }
    }
}

// MARK: - The sheets on the task's page

/// Kept apart from the page so its body stays readable.
struct GigStepSheets: ViewModifier {
    let viewModel: GigDetailViewModel
    @Binding var isEnding: Bool
    @Binding var isReportingProblem: Bool
    /// The offer whose amount is about to be held; asked before Stripe's form.
    @Binding var pickToHold: GigBidDTO?
    @Binding var toast: ToastMessage?
    let onHold: @MainActor (GigBidDTO) -> Void

    func body(content: Content) -> some View {
        content
            .onReceive(NotificationCenter.default.publisher(for: .pantopusBlocksDidChange)) { _ in
                Task { await viewModel.refreshSilently() }
            }
            .sheet(isPresented: $isEnding) {
                if let ending = viewModel.rawGig?.words?.ending {
                    GigEndSheet(
                        ending: ending,
                        onSubmit: { reason, note in
                            let outcome = await viewModel.suggestEnding(reason: reason, note: note)
                            return finish(outcome, said: "Your suggestion is out.") { isEnding = false }
                        },
                        onDismiss: { isEnding = false }
                    )
                }
            }
            .sheet(isPresented: $isReportingProblem) {
                GigProblemSheet(
                    kind: .markedDone(again: viewModel.problemIsReported, paid: viewModel.rawGig?.paymentId != nil),
                    onSubmit: { message, _ in
                        await finish(viewModel.reportProblem(message), said: "We have your message and answer by email.") {
                            isReportingProblem = false
                        }
                    },
                    onDismiss: { isReportingProblem = false }
                )
            }
            .asksToHold(
                $pickToHold,
                title: { GigHoldFirst.title(amount: $0.bidAmount, name: $0.bidder?.resolvedDisplayName) },
                onGo: onHold
            )
    }

    /// Nil when it went through, else the sentence for the sheet.
    private func finish(_ outcome: GigDetailViewModel.StepOutcome, said: String, close: () -> Void) -> String? {
        switch outcome {
        case .done:
            close()
            toast = ToastMessage(text: said, kind: .success)
            return nil
        case let .failed(message):
            return message
        }
    }
}

extension GigDetailViewModel {
    /// "Good to know": the poster's answers for this kind of task. Pickup and drop-off have a card of their own.
    static func factsModule(_ gig: GigDTO, viewerUserId: String?) -> ContentDetailModule? {
        let isPoster = viewerUserId != nil && viewerUserId == gig.userId
        let hasStops = gig.pickupAddress?.isEmpty == false && gig.dropoffAddress?.isEmpty == false
        let rows = (gig.words?.answers ?? [])
            .filter { !(hasStops && ["pickup", "dropoff"].contains($0.key)) }
            .map { ContentDetailFacts.Row(id: $0.key, label: $0.label, value: $0.value, isLocked: isPoster && $0.helperOnly == true) }
        let note = gig.words?.answersNote
        guard !rows.isEmpty || note != nil else { return nil }
        return .facts(ContentDetailFacts(title: "Good to know", rows: rows, note: note))
    }
}

struct GigFactsList: View {
    let facts: ContentDetailFacts

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            ForEach(facts.rows) { row in
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: Spacing.s1) {
                        Text(row.label)
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                        if row.isLocked {
                            Icon(.lock, size: 11, color: Theme.Color.appTextSecondary)
                                .accessibilityLabel("Only you and the helper you pick read this")
                        }
                    }
                    Text(row.value)
                        .scaledFont(15)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
            }
            if let note = facts.note {
                Text(note)
                    .scaledFont(12.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("gigDetail.answers")
    }
}
