//
//  OrderIdea.swift
//  Pantopus
//
//  One order to look at (`docs/product/autopilot-v2/14-ordering-contract.md`, section 4), in the app's one shape for a
//  decision: a sheet over the answer it was asked from, or a panel beside it, and a card in Ask Pantopus. It orders
//  nothing: its filled button opens the shop's own checkout with the bag filled, and only that checkout takes an order.
//

import SwiftUI

@MainActor
enum OrderIdea {
    /// The suggestion as a decision; nil while something else is to be said.
    static func decision(_ model: OneIdeaModel) -> Decision? {
        guard model.question == nil, let idea = model.idea, let order = idea.order else { return nil }
        let isOnline = NetworkMonitor.shared.isOnline
        return Decision(
            id: idea.id,
            look: .idea(idea.look),
            title: idea.title,
            subtitle: idea.line,
            facts: facts(order),
            small: order.totalNote,
            note: note(model, isOnline: isOnline),
            acts: acts(model, idea, isOnline: isOnline),
            ifNothing: order.nothingLine
        )
    }

    static func tapped(_ tap: DecisionTap, _ model: OneIdeaModel, onRun: (IdeaActionDTO) -> Void) {
        // Another order may just have come under the finger.
        guard case let .act(id, _) = tap, !model.hasJustCome else { return }
        switch id {
        case "yes": if let yes = checkout(model.idea) { onRun(yes) }
        case "another": model.another()
        case "stop": model.stop()
        default: model.askWhere()
        }
    }

    /// The one button that leads on.
    private static func checkout(_ idea: IdeaDTO?) -> IdeaActionDTO? {
        IdeaActs.shown(idea?.actions).first { $0.known == .checkout || $0.known == .choose }
    }

    private static func acts(_ model: OneIdeaModel, _ idea: IdeaDTO, isOnline: Bool) -> [Decision.Act] {
        var acts: [Decision.Act] = []
        if let yes = checkout(idea) { acts.append(Decision.Act(id: "yes", title: yes.label, isEnabled: isOnline)) }
        if model.canAskAnother {
            acts.append(Decision.Act(
                id: "another",
                title: model.isSlow ? IdeaSentences.looking : IdeaSentences.anotherOrder,
                style: .outlined,
                isEnabled: isOnline && !model.isLooking
            ))
        }
        if model.isSlow {
            acts.append(Decision.Act(id: "stop", title: IdeaSentences.stop, style: .quiet))
        } else if model.answer?.near != nil {
            acts.append(Decision.Act(id: "place", title: IdeaSentences.anotherPlace, style: .quiet, isEnabled: isOnline))
        }
        return acts
    }

    private static func note(_ model: OneIdeaModel, isOnline: Bool) -> Decision.Note? {
        guard isOnline else { return Decision.Note(words: IdeaSentences.offlineOrder, tone: .warning, icon: .wifiOff) }
        guard let trouble = model.trouble, !model.isLooking else { return nil }
        let words = IdeaSentences.words(for: trouble)
        return Decision.Note(words: [words.title + ".", words.line].compactMap(\.self).joined(separator: " "), tone: .warning)
    }

    /// What there is to know before "Check out": what, when, when they are charged, where, and what nobody here can tell.
    /// The price is on the button, and only there.
    private static func facts(_ order: IdeaOrderDTO) -> [Decision.Fact] {
        func fact(_ icon: PantopusIcon, _ lines: String?...) -> Decision.Fact? {
            let said = lines.compactMap(\.self)
            guard let title = said.first else { return nil }
            return Decision.Fact(icon: icon, title: title, line: said.count > 1 ? said.dropFirst().joined(separator: " ") : nil)
        }
        let hasSeveral = order.items.count > 1 || order.items.contains { $0.quantity > 1 }
        let items = order.items.map { "\($0.quantity) \u{00D7} \($0.name)" }.joined(separator: ", ")
        let place = order.location
        return [
            hasSeveral ? fact(.shoppingBag, items) : nil,
            fact(.clock, order.readyLine, order.byLine),
            fact(.creditCard, order.answerLine),
            fact(.mapPin, place?.name == order.business.name ? nil : place?.name, place?.address),
            fact(.info, order.careLine)
        ].compactMap(\.self)
    }
}

/// "Order something to pick up", with whatever comes of it: the order, a question about the place, or why there is none.
struct OrderIdeaScreen: View {
    let model: OneIdeaModel
    let inPanel: Bool
    let onRun: (IdeaActionDTO) -> Void
    let onClose: () -> Void

    var body: some View {
        if let decision = OrderIdea.decision(model) {
            DecisionScreen(
                decision: decision,
                choice: .constant(nil),
                text: .constant(""),
                inPanel: inPanel,
                onTap: { OrderIdea.tapped($0, model, onRun: onRun) },
                onClose: onClose
            )
        } else {
            IdeaSheet(inPanel: inPanel, onClose: onClose) {
                if let question = model.question {
                    IdeaQuestion(model: model, question: question)
                    // Asked from an answer: the way back to it.
                    if model.answer != nil || model.hasPassed {
                        DecisionButton(act: Decision.Act(id: "back", title: "Back", style: .quiet)) { model.closeQuestion() }
                    }
                } else {
                    other
                }
            }
        }
    }

    private var other: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            if model.hasPassed {
                IdeaPassedCard(model: model, isEnabled: NetworkMonitor.shared.isOnline)
            } else if let answer = model.answer {
                IdeaMessageCard(message: answer.message ?? IdeaSentences.failed) {
                    ForEach(IdeaActs.shown(answer.actions), id: \.self) { action in
                        DecisionButton(act: IdeaActs.act(action)) { onRun(action) }
                    }
                    if answer.near != nil {
                        DecisionButton(act: Decision.Act(id: "place", title: IdeaSentences.anotherPlace, style: .quiet)) {
                            model.askWhere()
                        }
                    }
                }
                if let nearest = answer.nearest { IdeaCard(idea: nearest, showsMap: false, onRun: onRun) {} }
            } else if let trouble = model.trouble {
                IdeaMessageCard(message: IdeaSentences.words(for: trouble)) {
                    // Asked to wait: no button that would do nothing.
                    if trouble != .tooMany {
                        DecisionButton(act: Decision.Act(id: "again", title: IdeaSentences.tryAgain, style: .outlined)) { model.tryAgain() }
                    }
                }
            }
            if model.isLooking, model.isSlow || model.answer == nil {
                IdeaLooking { if model.answer == nil, !model.hasPassed { onClose() } else { model.stop() } }
            } else if let trouble = model.trouble, model.answer != nil || model.hasPassed {
                IdeaTroubleLine(trouble: trouble)
            }
        }
    }
}

/// What showed isn't true any more, in the words for it.
struct IdeaPassedCard: View {
    let model: OneIdeaModel
    var isEnabled = true

    var body: some View {
        if model.want == .order {
            IdeaMessageCard(message: IdeaSentences.orderPassed) {
                // The same dish may still be the best one: it isn't left out.
                DecisionButton(act: Decision.Act(id: "again", title: IdeaSentences.lookAgain, isEnabled: isEnabled)) { model.tryAgain() }
            }
        } else {
            IdeaMessageCard(message: IdeaSentences.passed) {
                DecisionButton(act: Decision.Act(id: "another", title: IdeaSentences.another, isEnabled: isEnabled)) { model.another() }
            }
        }
    }
}

/// The page's own order: asked for from its answer, shown over it or beside it. What the order opens waits for the sheet
/// to go, or the shop's page would come up under it.
struct OrdersInstead: ViewModifier {
    let orders: OneIdeaModel
    @Binding var isOrdering: Bool
    /// What a button does once nothing covers the page.
    let onRun: (IdeaActionDTO) -> Void
    @State private var next: IdeaActionDTO?

    func body(content: Content) -> some View {
        content
            .panelBesideOrSheet(
                isPresented: $isOrdering,
                idealWidth: 440,
                onSheetDismiss: { runNext() },
                panel: { inPanel in
                    OrderIdeaScreen(
                        model: orders,
                        inPanel: inPanel,
                        onRun: { run($0, inPanel: inPanel) },
                        onClose: { isOrdering = false }
                    )
                }
            )
            .onChange(of: isOrdering) { _, isOpen in
                guard !isOpen else { return }
                orders.stop()
                // Its words stay while the sheet slides away; then the answer goes, and the place with it.
                Task {
                    try? await Task.sleep(for: .milliseconds(400))
                    if !isOrdering { orders.close() }
                }
            }
            // Its switch went off for this person.
            .onChange(of: orders.want == nil) { _, isClosed in if isClosed { isOrdering = false } }
    }

    private func run(_ action: IdeaActionDTO, inPanel: Bool) {
        switch action.known {
        case .tryAgain: orders.tryAgain()
        case .useLocation, .typePlace:
            orders.askWhere()
            if action.known == .typePlace { orders.typesTown() }
        // The shop opens over this, and Back from it comes back here.
        case .directions, .web, .checkout, .choose: onRun(action)
        // "Change my ask" goes back to the answer it was asked from.
        case .change, .signIn: isOrdering = false
        default:
            next = action
            isOrdering = false
            if inPanel { runNext() }
        }
    }

    private func runNext() {
        guard let next else { return }
        self.next = nil
        onRun(next)
    }
}
