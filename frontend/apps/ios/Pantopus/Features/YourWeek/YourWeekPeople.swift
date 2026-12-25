//
//  YourWeekPeople.swift
//  Pantopus
//
//  What sends a message from "Your week": asked one at a time, each with the exact words the other person gets. While the
//  house's jobs wait, a phone lists them; beside the house the first shows at once.
//

import SwiftUI

struct YourWeekPeople: View {
    let model: YourWeekModel
    /// Under seven days across there is room for the question itself, as beside the house.
    var isUnderDays = false
    let onTakenCareOf: () -> Void
    let onOpen: (String) -> Void
    @Environment(\.wideColumnsSplit) private var isBeside

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            ForEach(model.waitingFor) { asked in
                YourWeekAskedLine(asked: asked, onSee: onTakenCareOf)
                    .padding(.top, Spacing.s3)
            }
            if let orphan = model.orphan {
                VStack(alignment: .leading, spacing: 2) {
                    if let title = orphan.about?.title {
                        Text(title)
                            .scaledFont(15)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    YourWeekRefusal(words: orphan.words)
                }
                .padding(.horizontal, 2)
                .padding(.top, Spacing.s4)
            }
            if let unsure = model.unsure, unsure.spot == .question, unsure.about?.id != model.question?.id {
                VStack(alignment: .leading, spacing: 2) {
                    if let title = unsure.about?.title {
                        Text(title)
                            .scaledFont(15)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    YourWeekUnsure(model: model)
                }
                .padding(.horizontal, 2)
                .padding(.top, Spacing.s4)
            }
            if let question = model.question {
                let lists = model.listsQuestions && !isBeside && !isUnderDays
                TakenCareHeading(title: model.openRows.isEmpty || model.added != nil ? YourWeekSentences.now : YourWeekSentences.then)
                if lists {
                    YourWeekQuestionList(questions: model.questions) { model.open($0) }
                } else {
                    YourWeekQuestionCard(model: model, question: question, onOpen: onOpen)
                        .id(question.id)
                }
                if let words = note(lists: lists) {
                    Text(words)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 2)
                        .padding(.top, Spacing.s3)
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("yourWeek.people")
    }

    /// "1 more after this", else that it sends a message, where it does.
    private func note(lists: Bool) -> String? {
        let after = model.questions.count - 1
        if !lists, after > 0 { return YourWeekSentences.after(after) }
        // Looking at who asked sends nothing.
        let sends = model.questions.contains { !$0.actions.allSatisfy { $0.known == nil || $0.known == .open } }
        return sends ? model.week?.questionsLine : nil
    }
}

/// "Sam has been asked", and where that can be followed and taken back.
private struct YourWeekAskedLine: View {
    let asked: WeekDTO.Asked
    let onSee: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            let layout = typeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2))
                : AnyLayout(HStackLayout(spacing: 14))
            layout {
                VStack(alignment: .leading, spacing: 2) {
                    Text(asked.title)
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    if let line = asked.line {
                        Text(line)
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
                Button(action: onSee) {
                    Text(YourWeekSentences.seeIt)
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("yourWeek.seeIt")
            }
            .padding(.vertical, Spacing.s3)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("yourWeek.asked")
    }
}

private struct YourWeekQuestionList: View {
    let questions: [WeekDTO.Question]
    let onPick: (WeekDTO.Question) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            ForEach(questions) { question in
                if question.id != questions.first?.id { TakenCareDivider() }
                Button { onPick(question) } label: {
                    HStack(spacing: Spacing.s3) {
                        if !typeSize.isAccessibilitySize { YourWeekFaces(people: Array(question.people.prefix(1)), size: 38) }
                        VStack(alignment: .leading, spacing: 2) {
                            Text(question.title)
                                .scaledFont(16, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                            if let line = question.line {
                                Text(line)
                                    .scaledFont(14)
                                    .foregroundStyle(Theme.Color.appTextSecondary)
                            }
                        }
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                            .accessibilityHidden(true)
                    }
                    .padding(.vertical, Spacing.s3)
                    .contentShape(Rectangle())
                    .pointerTextRowHover()
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("yourWeek.question.row")
            }
        }
    }
}

/// One question: who, what, the exact words that go out, and its two answers.
private struct YourWeekQuestionCard: View {
    let model: YourWeekModel
    let question: WeekDTO.Question
    let onOpen: (String) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    private var person: WeekDTO.Question.Person? {
        model.person(for: question)
    }

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .top, spacing: 14) {
                    if !typeSize.isAccessibilitySize {
                        YourWeekFaces(people: person.map { [$0] } ?? question.people, size: 46)
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        Text(model.said(question.title, in: question))
                            .scaledFont(18, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .accessibilityAddTraits(.isHeader)
                        if let line = question.line {
                            Text(line)
                                .scaledFont(15)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                if question.asksHome, question.people.count > 1 { choice }
                if let message = question.message { words(message) }
                if let refusal = model.refused(.question) { YourWeekRefusal(words: refusal) }
                // In place of its buttons: nothing is sent until it is known whether the last one went out.
                if model.unsure?.about?.id == question.id { YourWeekUnsure(model: model) } else { NeedsYouActs(acts: acts).belowCrease() }
            }
            .padding(.vertical, Spacing.s4)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("yourWeek.question")
    }

    /// "Sam gets:" and the message, word for word.
    private func words(_ message: WeekDTO.Question.Message) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(model.said(message.label, in: question))
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appTextSecondary)
            Text(message.text)
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appText)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Spacing.s3)
        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("yourWeek.message")
    }

    private var choice: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(YourWeekSentences.whoToAsk)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
            if typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: Spacing.s2) { chips(oneLine: false) }
            } else {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: Spacing.s2) { chips(oneLine: true) }
                    VStack(alignment: .leading, spacing: Spacing.s2) { chips(oneLine: false) }
                }
            }
        }
    }

    private func chips(oneLine: Bool) -> some View {
        ForEach(question.people) { one in
            let isChosen = one.userId == person?.userId
            Button { model.choose(one, for: question) } label: {
                Text(one.name)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(isChosen ? Theme.Color.primaryInk : Theme.Color.appText)
                    .lineLimit(oneLine ? 1 : nil)
                    .fixedSize(horizontal: oneLine, vertical: true)
                    .padding(.horizontal, Spacing.s4)
                    .frame(minHeight: 44)
                    .background(isChosen ? Theme.Color.primary50 : Theme.Color.appSurface, in: Capsule())
                    .overlay(Capsule().strokeBorder(
                        isChosen ? Theme.Color.primary600 : Theme.Color.appBorderStrong,
                        lineWidth: isChosen ? 2 : 1
                    ))
                    .contentShape(Capsule())
                    .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(isChosen ? .isSelected : [])
            .accessibilityIdentifier("yourWeek.person")
        }
    }

    /// The filled one first, as everywhere on Today.
    private var acts: [NeedsYouActLabel] {
        let known = question.actions.filter { $0.known != nil }
        let answers = (known.filter { $0.style == "filled" } + known.filter { $0.style != "filled" }).map { action in
            let isBusy = model.isBusy(action, in: question)
            return NeedsYouActLabel(
                title: model.said(action.label, in: question),
                isMain: action.style == "filled",
                isBusy: isBusy,
                rests: !isBusy && (action.known == .open ? model.busy != nil : !model.canSend),
                identifier: "yourWeek.act.\(action.kind)"
            ) {
                if action.known == .open, let link = action.link { onOpen(link) } else { model.answer(question, action) }
            }
        }
        guard model.canSkip(question) else { return answers }
        let skip = NeedsYouActLabel(title: YourWeekSentences.skip, isMain: false, rests: model.busy != nil, identifier: "yourWeek.skip") {
            model.skip(question)
        }
        return answers + [skip]
    }
}

/// The people it is about: their photo, else their first letter.
struct YourWeekFaces: View {
    let people: [WeekDTO.Question.Person]
    let size: CGFloat

    var body: some View {
        if people.isEmpty {
            NeedsYouPicture(look: .of("plan_requests"), size: size)
        } else {
            HStack(spacing: -size * 0.22) {
                ForEach(people.prefix(2)) { person in
                    Circle()
                        .fill(Theme.Color.primary100)
                        .frame(width: size, height: size)
                        .overlay(
                            Text(person.name.prefix(1).uppercased())
                                .font(.system(size: size * 0.4, weight: .bold))
                                .foregroundStyle(Theme.Color.primaryInk)
                        )
                        .overlay(AvatarPhoto(url: person.pictureURL.flatMap(URL.init(string:))))
                        .overlay(Circle().strokeBorder(Theme.Color.appSurface, lineWidth: people.count > 1 ? 2 : 0))
                }
            }
            .accessibilityHidden(true)
        }
    }
}
