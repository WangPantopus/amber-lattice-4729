//
//  IdeaChatCard.swift
//  Pantopus
//
//  One idea in Ask Pantopus (`docs/product/autopilot-v2/11-finding-things-contract.md`, section 8): the server's answer as
//  a card in the reply. When it needs a place the card asks and sends the request itself, so the place reaches neither
//  the assistant nor the conversation that is kept. An idea whose time has passed doesn't come back with the history.
//

import SwiftUI

extension ChatAIDraftCard {
    /// The assistant's `idea` card; nil when it can't be read or isn't true any more.
    init?(idea draft: [String: Any]) {
        guard JSONSerialization.isValidJSONObject(draft),
              let data = try? JSONSerialization.data(withJSONObject: draft),
              let answer = try? JSONDecoder().decode(IdeaAnswerDTO.self, from: data),
              answer.passesAt.map({ $0 > Date() }) ?? true else { return nil }
        self.init(
            id: "idea_\(UUID().uuidString)",
            type: "idea",
            title: answer.idea?.title ?? answer.message?.title ?? "",
            summary: nil,
            priceLabel: nil,
            valid: true
        )
        idea = answer
    }
}

struct IdeaChatCard: View {
    @State private var model: OneIdeaModel
    @Environment(RootTabModel.self) private var tabs: RootTabModel?
    @Environment(\.openURL) private var openURL
    @Environment(\.chatAIActions) private var handlers
    @Environment(\.scenePhase) private var scenePhase

    init(answer: IdeaAnswerDTO) {
        _model = State(initialValue: OneIdeaModel(first: answer))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let question = model.question {
                PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        IdeaQuestion(model: model, question: question, isInChat: true)
                        // Asked from an answer: the way back to it.
                        if model.answer != nil || model.hasPassed {
                            DecisionButton(act: Decision.Act(id: "back", title: "Back", style: .quiet)) { model.closeQuestion() }
                        }
                    }
                    .padding(.vertical, Spacing.s4)
                }
            } else {
                if let near = model.answer?.near {
                    Text(near.label)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                answer
                if model.isSlow {
                    IdeaLooking { model.stop() }
                } else if let trouble = model.trouble {
                    IdeaTroubleLine(trouble: trouble)
                }
            }
        }
        .onAppear { model.watchTime() }
        .onChange(of: scenePhase) { _, phase in if phase == .active { model.watchTime() } }
        .onDisappear { model.stop() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("chatIdeaCard")
    }

    @ViewBuilder private var answer: some View {
        if let idea = model.idea {
            IdeaCard(idea: idea, showsMap: false, onRun: run) {
                if model.canAskAnother {
                    DecisionButton(act: Decision.Act(id: "another", title: IdeaSentences.another, style: .quiet)) { model.another() }
                }
                elsewhere
            }
        } else if model.hasPassed {
            IdeaMessageCard(message: IdeaSentences.passed) {
                DecisionButton(act: Decision.Act(id: "another", title: IdeaSentences.another)) { model.another() }
            }
        } else if let answer = model.answer {
            IdeaMessageCard(message: answer.message ?? IdeaSentences.failed) {
                ForEach(IdeaActs.shown(answer.nearest?.actions) + IdeaActs.shown(answer.actions), id: \.self) { action in
                    DecisionButton(act: IdeaActs.act(action)) { run(action) }
                }
                elsewhere
            }
            if let nearest = answer.nearest { IdeaCard(idea: nearest, showsMap: false, showsButtons: false, onRun: run) {} }
        }
    }

    @ViewBuilder private var elsewhere: some View {
        if model.answer?.near != nil, model.want != .done {
            DecisionButton(act: Decision.Act(id: "place", title: IdeaSentences.anotherPlace, style: .quiet)) { model.askWhere() }
        }
    }

    private func run(_ action: IdeaActionDTO) {
        switch action.known {
        case .change: handlers.changeAsk(nil)
        case .ask: handlers.changeAsk(action.text)
        case .tryAgain: model.tryAgain()
        case .useLocation, .typePlace: model.askWhere()
        default: IdeaOpener(tabs: tabs, openURL: openURL).run(action)
        }
    }
}
