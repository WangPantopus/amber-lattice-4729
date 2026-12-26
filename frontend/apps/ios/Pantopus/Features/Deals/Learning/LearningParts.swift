//
//  LearningParts.swift
//  Pantopus
//
//  What the learning screens are drawn with (`docs/product/deal-agent/16-learning-screens.html`, 65 to 73): a suggestion with three
//  answers that look alike, the question after something is finished, what a change touched, and the week behind.
//

import SwiftUI

/// One of a few answers that look alike: none is chosen for anybody.
struct LearningButton: View {
    let title: String
    var isBusy = false
    var isChosen = false
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(isBusy ? TakenCareSentences.saving : title)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(isChosen ? Theme.Color.primaryInkStrong : Theme.Color.primaryInk)
                .multilineTextAlignment(.center)
                // A single word is never broken: three of these share a column of the open Duo.
                .lineLimit(title.contains(" ") ? nil : 1)
                .minimumScaleFactor(0.8)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, Spacing.s2)
                .padding(.vertical, Spacing.s2)
                .frame(maxWidth: .infinity, minHeight: 44, maxHeight: .infinity)
                .background(isChosen ? Theme.Color.primary50 : Theme.Color.appSurface, in: shape)
                .overlay(shape.strokeBorder(isChosen ? Theme.Color.primary600 : Theme.Color.appBorderStrong, lineWidth: isChosen ? 2 : 1))
                .contentShape(shape)
                .pointerHighlight(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isChosen ? .isSelected : [])
        .accessibilityIdentifier(identifier)
    }

    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
    }
}

/// Side by side where the words fit on a line, else one under the other.
struct LearningAnswers<Content: View>: View {
    @ViewBuilder var content: Content
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize >= .xxxLarge
            ? AnyLayout(VStackLayout(spacing: Spacing.s2))
            : AnyLayout(HStackLayout(spacing: Spacing.s2))
        // Side by side they are all as tall as the tallest: none stands out.
        layout { content }.fixedSize(horizontal: false, vertical: true)
    }
}

/// A line of quiet words in a card, read as one with its neighbors.
private struct LearningText: View {
    let text: String
    var isQuiet = false

    var body: some View {
        Text(text.dotsStay)
            .scaledFont(15)
            .foregroundStyle(isQuiet ? Theme.Color.appTextSecondary : Theme.Color.appTextStrong)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// "You chose delivery twice. Prefer delivery for large items?" All of it stands before the buttons, and only "Remember" keeps anything.
struct SuggestionCard: View {
    let suggestion: LearningSuggestion
    /// Saved: what to say, and what a sheet does with it.
    let onAnswered: (LearningSuggestion.Answer) -> Void
    /// It isn't what would be suggested now.
    let onStale: () -> Void
    @State private var model = SuggestionModel()

    var body: some View {
        if model.answered != suggestion.seen {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text("A suggestion")
                        .textCase(.uppercase)
                        .scaledFont(12, weight: .semibold)
                        .tracking(0.7)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Text(suggestion.title)
                        .scaledFont(17, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                    LearningText(text: suggestion.sourceLine, isQuiet: true)
                    LearningText(text: suggestion.does)
                    LearningText(text: suggestion.note, isQuiet: true)
                }
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isHeader)
                if let problem = model.problem {
                    DealCard(title: problem, tone: .warning, identifier: "suggestion.problem")
                }
                LearningAnswers {
                    ForEach(suggestion.actions, id: \.answer) { action in
                        LearningButton(
                            title: action.label,
                            isBusy: model.busy == action.answer,
                            identifier: "suggestion.\(action.answer.rawValue)"
                        ) { answer(action.answer) }
                    }
                }
                .disabled(model.busy != nil)
            }
            .dealBox(tone: .info)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("suggestion")
        }
    }

    private func answer(_ answer: LearningSuggestion.Answer) {
        Task {
            switch await model.answer(answer, to: suggestion) {
            case .saved: onAnswered(answer)
            case .stale: onStale()
            case .failed: break
            }
        }
    }
}

/// "Would you choose this again?", in "Done today". A tap on Yes or No is the answer; its reasons are extra, and nobody has to say one.
struct AgainCard: View {
    let question: LearningAgain
    let onOpen: (String) -> Void
    /// "Repeat this", after a yes: opens the sheet, and starts nothing. Nil where there is no such sheet.
    var onRepeat: ((LearningAgain.Repeat) -> Void)?
    /// It can't be asked about any more: the page around it reads again.
    let onGone: () -> Void
    @State private var model: AgainModel

    init(
        question: LearningAgain,
        onOpen: @escaping (String) -> Void,
        onRepeat: ((LearningAgain.Repeat) -> Void)? = nil,
        onGone: @escaping () -> Void
    ) {
        self.question = question
        self.onOpen = onOpen
        self.onRepeat = onRepeat
        self.onGone = onGone
        _model = State(initialValue: AgainModel(question))
    }

    var body: some View {
        Group {
            if !model.isGone { card }
        }
        .onChange(of: question) { _, fresh in model.take(fresh) }
        .onChange(of: model.isGone) { _, isGone in if isGone { onGone() } }
    }

    private var card: some View {
        let asked = model.question
        return VStack(alignment: .leading, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text(asked.title)
                    .scaledFont(17, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                LearningText(text: asked.about, isQuiet: true)
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            LearningAnswers {
                ForEach(asked.answers, id: \.answer) { choice in
                    LearningButton(
                        title: choice.label,
                        isChosen: model.said?.answer == choice.answer,
                        identifier: "again.\(choice.answer.rawValue)"
                    ) {
                        let kept = model.said?.answer == choice.answer ? model.said?.reasons ?? [] : []
                        Task { await model.say(choice.answer, reasons: kept) }
                    }
                }
            }
            if let said = model.said { reasons(asked, said) }
            if let problem = model.problem { DealCard(title: problem, tone: .warning, identifier: "again.problem") }
            LearningText(text: asked.line, isQuiet: true)
            links(asked)
        }
        .disabled(model.isBusy)
        .dealBox()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("again")
    }

    private func reasons(_ asked: LearningAgain, _ said: LearningAgain.Said) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("\(asked.reasonsTitle[said.answer]) You don\u{2019}t have to say.")
                .scaledFont(15, weight: .medium)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.bottom, Spacing.s1)
            ForEach(asked.reasons[said.answer]) { reason in
                DealTickRow(
                    title: reason.label,
                    isOn: said.reasons.contains(reason.id),
                    identifier: "again.reason.\(reason.id)"
                ) { Task { await model.toggle(reason.id) } }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("again.reasons")
    }

    private func links(_ asked: LearningAgain) -> some View {
        let next = model.said?.answer == .yes ? asked.again : nil
        var acts: [DealAct] = []
        if let next, let onRepeat { acts.append(DealAct(title: next.label, identifier: "again.repeat") { onRepeat(next) }) }
        if model.said != nil {
            acts.append(DealAct(title: "Take my answer back", identifier: "again.takeBack") { Task { await model.takeBack() } })
        }
        return VStack(spacing: 0) {
            DealQuietRow(acts: acts)
            // A way of its own, whatever was answered.
            if let problem = asked.problem, let link = problem.link {
                DealQuietButton(act: DealAct(title: problem.label, identifier: "again.trouble") { onOpen(link) })
            }
        }
    }
}

/// "What it touched": said once, by name. What waits to be read again comes first and stands out.
struct TouchedList: View {
    let touched: [LearningTouched]
    let onOpen: (String) -> Void

    private var goesOn: [LearningTouched] {
        touched.filter { !$0.waits }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealOverline(text: "What it touched")
            ForEach(touched.filter(\.waits)) { one in
                DealCard(title: one.title, line: one.line, tone: .warning, opens: true, identifier: "touched.row") {
                    if let link = one.link { onOpen(link) }
                }
            }
            if !goesOn.isEmpty {
                PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                    ForEach(goesOn) { one in
                        if one.id != goesOn.first?.id { PlaceRowDivider() }
                        LearningRow(title: one.title, line: one.line, identifier: "touched.row") {
                            if let link = one.link { onOpen(link) }
                        }
                    }
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("touched")
    }
}

/// A name with a line under it, that opens something.
struct LearningRow: View {
    let title: String
    var line: String?
    /// Found and gone again: each on lines of its own, without blame.
    var missed: [LearningWeek.Missed] = []
    var isOpen = false
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    if let line, !line.isEmpty {
                        Text(line.dotsStay)
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    ForEach(Array(missed.enumerated()), id: \.offset) { _, one in
                        VStack(alignment: .leading, spacing: 0) {
                            Text("Missed: \(one.title)")
                                .scaledFont(14, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                            Text(one.line.dotsStay)
                                .scaledFont(14)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        .padding(.top, Spacing.s1)
                    }
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.chevronRight, size: 15, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                    .accessibilityHidden(true)
            }
            .padding(.vertical, Spacing.s3)
            .frame(minHeight: 48)
            .contentShape(Rectangle())
            .pointerTextRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isOpen ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier(identifier)
    }
}

/// "Your last seven days", closed, at the end of "Done today". What waits for a decision stands first.
struct WeekBehind: View {
    let week: LearningWeek
    let onOpen: (String) -> Void
    @State private var isOpen = false

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            Button {
                withAnimation(.easeInOut(duration: 0.2)) { isOpen.toggle() }
            } label: {
                HStack(spacing: Spacing.s3) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(week.title)
                            .scaledFont(16, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                        Text(line.dotsStay)
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Icon(isOpen ? .chevronUp : .chevronDown, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                        .accessibilityHidden(true)
                }
                .padding(.vertical, Spacing.s3)
                .frame(minHeight: 48)
                .contentShape(Rectangle())
                .pointerTextRowHover()
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isButton)
            .accessibilityValue(isOpen ? "Open" : "Closed")
            .accessibilityIdentifier("weekBehind.toggle")
            if isOpen { inside }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("weekBehind")
    }

    /// "Dec 23–30 · 1 to decide".
    private var line: String {
        week.decide.isEmpty ? week.range : "\(week.range) · \(week.decide.count) to decide"
    }

    @ViewBuilder private var inside: some View {
        if !week.decide.isEmpty {
            DealOverline(text: "To decide")
            // It has an end, so it stands out from what only ran.
            ForEach(Array(week.decide.enumerated()), id: \.offset) { _, one in
                DealCard(title: one.title, line: one.line, tone: .warning, opens: true, identifier: "weekBehind.decide") {
                    onOpen(one.link)
                }
                .padding(.vertical, Spacing.s1)
            }
        }
        if !week.rows.isEmpty {
            DealOverline(text: "What ran")
            ForEach(week.rows) { row in
                if row.id != week.rows.first?.id { PlaceRowDivider() }
                LearningRow(title: row.title, line: row.line, missed: row.missed, identifier: "weekBehind.row") { onOpen(row.link) }
            }
        }
    }
}
