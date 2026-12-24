//
//  IdeaQuestion.swift
//  Pantopus
//
//  "Where are you?", asked only when an answer needs it: the phone's location on a tap, or a town. Several towns with one
//  name are buttons. A sheet over the page on a phone, beside it on the open Duo and an iPad, as every decision is; in Ask
//  Pantopus it is part of the card. While the first answer takes longer than a second, "Looking nearby…" stands here.
//

import SwiftUI

struct IdeaQuestion: View {
    @Bindable var model: OneIdeaModel
    let question: IdeaAnswerDTO
    /// In Ask Pantopus, where the question itself is kept: nothing is said there about the place being forgotten.
    var isInChat = false
    @FocusState private var isFocused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                    .scaledFont(21, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                if let line = question.message?.line {
                    Text(line)
                        .scaledFont(16)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            if model.couldNotLocate {
                Text(model.want == .friends ? IdeaSentences.noLocationForFriends : IdeaSentences.noLocation)
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.warning)
                    .accessibilityIdentifier("idea.noLocation")
            }
            VStack(spacing: 10) {
                if !model.asksForTown {
                    ForEach((question.places ?? []).prefix(6)) { town in
                        DecisionButton(act: Decision.Act(id: town.id, title: town.label, style: .outlined)) { model.pick(town) }
                    }
                    if question.state == "which" {
                        DecisionButton(act: Decision.Act(id: "other", title: IdeaSentences.typePlace, style: .quiet)) {
                            model.asksForTown = true
                        }
                    }
                }
                if model.asksForTown { field }
                ForEach(IdeaActs.shown(question.actions), id: \.self) { action in
                    // The field has taken this one's place.
                    if !(action.known == .typePlace && model.asksForTown) {
                        DecisionButton(act: act(action)) { run(action) }
                    }
                }
            }
            if model.isSlow {
                IdeaLooking { model.stop() }
            } else if let trouble = model.trouble {
                IdeaTroubleLine(trouble: trouble)
            }
            if let note = question.message?.note, !isInChat {
                Text(note)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .frame(maxWidth: .infinity)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("idea.question")
    }

    /// None of the towns was the one: it asks for a place again.
    private var title: String {
        let asksAgain = question.state == "which" && model.asksForTown
        return (asksAgain ? nil : question.message?.title) ?? IdeaSentences.where.title
    }

    private func act(_ action: IdeaActionDTO) -> Decision.Act {
        var act = IdeaActs.act(action, isBusy: action.known == .useLocation && model.isLocating)
        // One filled button: with a town being typed, that is "Look there".
        if model.asksForTown { act.style = .outlined }
        return act
    }

    private func run(_ action: IdeaActionDTO) {
        switch action.known {
        case .useLocation: model.useLocation()
        case .typePlace: model.asksForTown = true
        default: break
        }
    }

    private var field: some View {
        VStack(spacing: 10) {
            TextField(IdeaSentences.town, text: $model.town)
                .scaledFont(17)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .focused($isFocused)
                .onSubmit { model.useTown() }
                .padding(.horizontal, Spacing.s4)
                .frame(minHeight: 52)
                .typesInFieldOnTap($isFocused)
                .background(Theme.Color.appSurface, in: shape)
                .overlay(shape.strokeBorder(isFocused ? Theme.Color.primary600 : Theme.Color.appBorderStrong, lineWidth: isFocused ? 2 : 1))
                .accessibilityIdentifier("idea.town")
            DecisionButton(
                act: Decision.Act(
                    id: "find",
                    title: IdeaSentences.find,
                    isEnabled: !model.town.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                )
            ) { model.useTown() }
        }
        .onAppear { isFocused = true }
    }

    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
    }
}

/// The question in the place of an answer: in Ask Pantopus, and on the answer's page on an iPad and the Duo.
struct IdeaQuestionCard: View {
    let model: OneIdeaModel
    let question: IdeaAnswerDTO
    var isInChat = false

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                IdeaQuestion(model: model, question: question, isInChat: isInChat)
                // Asked from an answer: the way back to it.
                if model.answer != nil || model.hasPassed {
                    DecisionButton(act: Decision.Act(id: "back", title: "Back", style: .quiet)) { model.closeQuestion() }
                }
            }
            .padding(.vertical, Spacing.s4)
        }
    }
}

/// Over a page, or beside it: the question, or that it is still looking.
struct IdeaQuestionScreen: View {
    let model: OneIdeaModel
    let title: String
    let inPanel: Bool
    let onClose: () -> Void
    @State private var height: CGFloat = 320

    var body: some View {
        ScrollView {
            Group {
                if let question = model.question {
                    IdeaQuestion(model: model, question: question)
                } else {
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        Text(title)
                            .scaledFont(21, weight: .bold)
                            .foregroundStyle(Theme.Color.appText)
                            .accessibilityAddTraits(.isHeader)
                        IdeaLooking(onStop: onClose)
                    }
                }
            }
            .padding(.horizontal, Spacing.s5)
            .padding(.top, 60)
            .padding(.bottom, Spacing.s6)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        }
        .scrollBounceBehavior(.basedOnSize)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .topTrailing) {
            Button(action: onClose) {
                Icon(.x, size: 18, strokeWidth: 2.4, color: Theme.Color.appText)
                    .frame(width: 38, height: 38)
                    .background(Theme.Color.appSurfaceSunken, in: Circle())
                    .frame(width: 44, height: 44)
                    .contentShape(Circle())
                    .pointerHighlight(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .padding(.top, Spacing.s2)
            .padding(.trailing, Spacing.s3)
            .accessibilityLabel("Close")
            .accessibilityIdentifier("idea.question.close")
        }
        .closesOnEscape { onClose() }
        .modifier(IdeaSheetSize(inPanel: inPanel, height: height))
        .accessibilityIdentifier("idea.question.screen")
    }
}

private struct IdeaSheetSize: ViewModifier {
    let inPanel: Bool
    let height: CGFloat

    func body(content: Content) -> some View {
        if inPanel {
            content
        } else {
            content
                .frame(idealHeight: height)
                .presentationDetentsFittingContentOnIPad([.height(height), .large], dragIndicator: .visible)
        }
    }
}
