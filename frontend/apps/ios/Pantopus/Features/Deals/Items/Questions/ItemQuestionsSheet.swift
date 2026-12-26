//
//  ItemQuestionsSheet.swift
//  Pantopus
//
//  A question about something they sell, asked once for everyone who wants to know (`docs/product/deal-agent/design-revision-2.html`,
//  04B). The box that makes the answer a fact of the listing starts unchecked, and what it does is said for each answer.
//

import SwiftUI

struct ItemQuestionsSheet: View {
    @State private var model: ItemQuestionsModel
    @State private var asksToSkip = false
    /// The listing says something else now.
    private let onChanged: () -> Void
    private let onClose: () -> Void

    init(model: ItemQuestionsModel, onChanged: @escaping () -> Void, onClose: @escaping () -> Void) {
        _model = State(initialValue: model)
        self.onChanged = onChanged
        self.onClose = onClose
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: title, isBusy: model.busy != nil, onClose: onClose)
            ScrollView {
                content
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, Spacing.s2)
                    .padding(.bottom, Spacing.s6)
            }
            .scrollDismissesKeyboard(.interactively)
            .bringsRefusalIntoSight(model.problem)
            if let question = model.question { buttons(question) }
        }
        .background(Theme.Color.appBg)
        .task { await model.read() }
        .onChange(of: model.done) { onChanged() }
        .keepsTypedWords(model.isTouched, isBusy: model.busy != nil)
        .closesOnEscape(enabled: !model.isTouched && model.busy == nil, perform: onClose)
        .cardIdealHeight(640)
        .presentationDetentsFittingContentOnIPad([.large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("itemQuestions")
    }

    private var title: String {
        let count = model.page?.questions.count ?? 0
        return count > 1 ? "\(DealWords.capital(DealWords.number(count))) questions" : "Question"
    }

    @ViewBuilder private var content: some View {
        switch model.stage {
        case .reading:
            DealSkeleton(rows: 3)
        case let .unread(words):
            DealUnread(words: words) { await model.read() }
                .padding(.top, Spacing.s10)
        case .ready:
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if let said = model.said { DealCard(title: said, tone: .good, identifier: "itemQuestions.said") }
                if model.isAnotherOne {
                    DealCard(
                        title: "That question is answered already.",
                        line: "This one still waits.",
                        identifier: "itemQuestions.another"
                    )
                }
                if let question = model.question { asked(question) } else { none }
            }
        }
    }

    private var none: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealCard(
                title: model.done > 0 ? "That\u{2019}s all. Nothing waits here any more." : "Nobody is waiting for an answer.",
                tone: model.done > 0 ? .good : .plain,
                identifier: "itemQuestions.none"
            )
            DecisionButton(
                act: Decision.Act(id: "listing", title: model.isPrivate ? "Close" : "See your listing", style: .outlined), action: onClose
            )
                .accessibilityIdentifier("itemQuestions.listing")
        }
    }

    // MARK: One question

    private func asked(_ question: ItemQuestion) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealHeading(text: question.question)
            DealCard(title: question.countLine, line: question.note, identifier: "itemQuestions.count")
            DealOverline(text: "Your answer")
            answer(question)
            if model.isUnsure {
                DealNote(text: question.unsure.line)
            } else if model.answer != nil {
                fact(question)
            }
            if let problem = model.problem {
                DealCard(title: problem, tone: .warning, identifier: "itemQuestions.problem").id(RefusalInSight.place)
            }
        }
        .animation(.easeInOut(duration: 0.2), value: model.answer)
        .id(question.key)
    }

    @ViewBuilder
    private func answer(_ question: ItemQuestion) -> some View {
        if question.type == "yes_no" {
            DealSegments(
                choices: ["yes", "no", ItemQuestionsModel.unsure],
                chosen: $model.choice,
                identifier: "itemQuestions.answer",
                about: question.question
            ) { ["yes": "Yes", "no": "No"][$0] ?? question.unsure.label }
                .dealBox()
        } else {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if question.type == "count" {
                    field(question.label, key: question.key, wholeOnly: true, about: question.question)
                } else {
                    FittingColumns(minimum: 92, most: 3, spacing: Spacing.s2) {
                        ForEach(ListingItemModel.Side.allCases, id: \.self) { side in
                            field(side.label, key: side.rawValue, wholeOnly: false, about: "\(side.label), in inches")
                        }
                    }
                }
                DealTickRow(title: question.unsure.label, isOn: model.isUnsure, identifier: "itemQuestions.unsure") {
                    Keyboard.close()
                    model.choice = model.isUnsure ? "" : ItemQuestionsModel.unsure
                }
            }
            .dealBox()
        }
    }

    private func field(_ label: String, key: String, wholeOnly: Bool, about: String) -> some View {
        ListingNumberField(
            label: label,
            text: Binding(get: { model.typed[key] ?? "" }, set: { model.typed[key] = $0 }),
            wholeOnly: wholeOnly,
            about: about,
            identifier: "itemQuestions.\(key)"
        )
        .disabled(model.isUnsure)
        .opacity(model.isUnsure ? 0.5 : 1)
    }

    /// The box, what it does for this answer, and the other way.
    private func fact(_ question: ItemQuestion) -> some View {
        let publish = question.publish
        return VStack(alignment: .leading, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                DealTickRow(title: publish.label, isOn: model.publishes, identifier: "itemQuestions.publish") { model.publishes.toggle() }
                if model.publishes, let line = publish.sees?[model.choice] ?? publish.line {
                    DealNote(text: line)
                }
            }
            .dealBox(isChosen: model.publishes)
            if model.publishes, let line = publish.ends?[model.choice] {
                DealCard(title: line, tone: .warning, identifier: "itemQuestions.ends")
            }
            if model.adds, let line = publish.whatTheySee?[model.choice] {
                DealCard(title: "What they\u{2019}ll see", line: line, tone: .info, identifier: "itemQuestions.theySee")
            }
            DealNote(text: model.adds
                ? "Answer once instead to share only with the people who asked."
                : "\(question.once.label): \(question.once.line.prefix(1).lowercased())\(question.once.line.dropFirst())")
        }
    }

    private func buttons(_ question: ItemQuestion) -> some View {
        let isOnline = NetworkMonitor.shared.isOnline
        let mayTap = isOnline && model.busy == nil
        let once = DealAct(
            title: question.once.label,
            isEnabled: model.answer != nil && mayTap,
            isBusy: model.busy == .once,
            identifier: "itemQuestions.once"
        ) { send(.once) }
        let skip = DealAct(title: question.skip.label, isEnabled: mayTap, isBusy: model.busy == .skip, identifier: "itemQuestions.skip") {
            Keyboard.close()
            asksToSkip = true
        }
        let publish = DealAct(
            title: question.publish.button,
            isEnabled: mayTap,
            isBusy: model.busy == .publish,
            identifier: "itemQuestions.save"
        ) { send(.publish) }
        return VStack(spacing: Spacing.s0) {
            if model.adds {
                DealBottomBar(primary: publish, quiet: once, last: skip, why: isOnline ? nil : DealWords.offline)
            } else {
                DealBottomBar(
                    primary: once,
                    quiet: skip,
                    why: !isOnline ? DealWords.offline : model.answer == nil ? "Choose an answer first." : nil,
                    isNextStep: isOnline
                )
            }
        }
        .alert("Skip this question?", isPresented: $asksToSkip) {
            Button(question.skip.label) { send(.skip) }
            Button("Not now", role: .cancel) {}
        } message: { Text(question.skip.line) }
    }

    private func send(_ step: ItemQuestionsModel.Step) {
        Keyboard.close()
        Task { await model.run(step) }
    }
}
