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
    /// iOS won't ask again: only Settings can turn the location on.
    @State private var isRefused = false
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openPantopusLink) private var openLink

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
                    if let line = question.placesLine, question.state == "which" {
                        Text(line)
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .frame(maxWidth: .infinity)
                    }
                    if question.state == "which", !IdeaActs.shown(question.actions).contains(where: { $0.known == .typePlace }) {
                        DecisionButton(act: Decision.Act(id: "other", title: IdeaSentences.typePlace, style: .quiet)) {
                            model.asksForTown = true
                        }
                    }
                }
                if model.asksForTown { field }
                ForEach(IdeaActs.shown(question.actions), id: \.self) { action in
                    // The field has taken this one's place.
                    if action.known == .useLocation, model.couldNotLocate, isRefused {
                        settings
                    } else if !(action.known == .typePlace && model.asksForTown) {
                        DecisionButton(act: act(action)) { run(action) }
                    }
                }
                if model.couldNotLocate, model.want == .friends, PlansFlags.shared.plans {
                    // It needs no place, so nobody is stuck here.
                    DecisionButton(act: Decision.Act(id: "startPlan", title: IdeaSentences.startPlan, style: .outlined)) { startPlan() }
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
        .onChange(of: model.couldNotLocate, initial: true) { _, _ in isRefused = DeviceLocationProvider.shared.isRefused }
        .onChange(of: scenePhase) { _, phase in
            guard phase == .active else { return }
            let was = isRefused
            isRefused = DeviceLocationProvider.shared.isRefused
            if was, !isRefused { model.locationWasAllowed() }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("idea.question")
    }

    private var settings: some View {
        DecisionButton(
            act: Decision.Act(id: "settings", title: IdeaSentences.openSettings, style: model.asksForTown ? .outlined : .filled)
        ) {
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
        }
    }

    /// The composer is in the Plans tab: what lies over Today goes first.
    private func startPlan() {
        if isInChat, let url = URL(string: "pantopus://plans/new") { return openLink(url) }
        model.close()
        Task {
            try? await Task.sleep(for: .milliseconds(600))
            DeepLinkRouter.shared.handle(path: "/plans/new")
        }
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
        // Under the towns.
        if question.state == "which", action.known == .typePlace { act.style = .quiet }
        return act
    }

    private func run(_ action: IdeaActionDTO) {
        switch action.known {
        case .useLocation: model.useLocation()
        case .typePlace: model.typesTown()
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
                .onChange(of: model.town) { _, words in if !words.isEmpty, model.isLocating { model.typesTown() } }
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

/// Over a page, or beside it: the question, or that it is still looking.
struct IdeaQuestionScreen: View {
    let model: OneIdeaModel
    let title: String
    let inPanel: Bool
    let onClose: () -> Void

    var body: some View {
        IdeaSheet(inPanel: inPanel, onClose: onClose) {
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
    }
}

/// A sheet over the page or a panel beside it, as tall as what it says, with its Close.
struct IdeaSheet<Content: View>: View {
    let inPanel: Bool
    let onClose: () -> Void
    @ViewBuilder let content: () -> Content
    @State private var height: CGFloat = 320

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s0, content: content)
                .frame(maxWidth: .infinity, alignment: .leading)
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
