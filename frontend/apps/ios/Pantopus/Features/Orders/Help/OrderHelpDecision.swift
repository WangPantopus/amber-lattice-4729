//
//  OrderHelpDecision.swift
//  Pantopus
//
//  The sheet of "Something was wrong", step by step, in the app's one shape for a decision: the choices, the exact words
//  with who sees them, a letter to the team, and what just went out.
//

import Foundation

extension OrderHelpModel {
    /// What the sheet shows now; nil while it is closed. The order's own state wins: answered meanwhile, there is nothing
    /// left to choose.
    func decision(for order: StorefrontOrderDTO) -> Decision? {
        guard let step else { return nil }
        switch step {
        case let .done(title, line):
            return Decision(
                id: "orderHelp.done",
                look: NeedsYouLook(.check, Theme.Color.success, Theme.Color.successBg),
                title: title,
                subtitle: line,
                acts: [Decision.Act(id: "close", title: "Close", style: .outlined)],
                isCentered: true
            )
        case let .team(reason):
            return letterDecision(order, isFromReason: reason != nil)
        case .why:
            guard let help = help(of: order), help.isChoosing, !help.reasons.isEmpty else { return nil }
            return Decision(
                id: "orderHelp.why",
                look: .of("bill"),
                title: OrderHelpWords.open,
                subtitle: "\(order.business.name), order \(order.orderNumber)",
                question: OrderHelpWords.question,
                answers: help.reasons.map { Decision.Answer(id: $0.key, title: $0.label) },
                acts: [Decision.Act(id: "close", title: "Close", style: .quiet)]
            )
        case let .words(key):
            guard let help = help(of: order), help.isChoosing, let reason = help.reasons.first(where: { $0.key == key }) else { return nil }
            return wordsDecision(order, help: help, reason: reason)
        }
    }

    private func wordsDecision(_ order: StorefrontOrderDTO, help: OrderHelpDTO, reason: OrderHelpDTO.Reason) -> Decision {
        let ask = help.state == .canAsk ? help.ask : nil
        let isOnline = NetworkMonitor.shared.isOnline
        let canSend = isOnline && !words(for: reason).isEmpty
        var facts = [Decision.Fact(icon: .store, title: ask?.seenBy ?? "Only \(order.business.name) sees this", line: ask?.after)]
        if let told = help.toldLine { facts.append(Decision.Fact(icon: .messageCircle, title: told)) }
        var acts: [Decision.Act] = []
        if let button = help.action(.ask) {
            acts.append(Decision.Act(
                id: "ask",
                title: busy == "ask" ? "Sending\u{2026}" : button.label,
                isBusy: busy == "ask",
                isEnabled: canSend
            ))
        }
        if let button = help.action(.tell) {
            acts.append(Decision.Act(
                id: "tell",
                title: busy == "tell" ? "Sending\u{2026}" : button.label,
                style: ask == nil ? .filled : .outlined,
                isBusy: busy == "tell",
                isEnabled: canSend
            ))
        }
        if let button = help.action(.write) { acts.append(Decision.Act(id: "team", title: button.label, style: .outlined)) }
        acts.append(Decision.Act(id: "back", title: "Back", style: .quiet))
        return Decision(
            id: "orderHelp.words.\(reason.key)",
            look: .of("bill"),
            title: ask?.title ?? reason.label,
            subtitle: ask?.line ?? help.line,
            words: shown(reason),
            field: (reason.words == nil ? OrderHelpWords.ownWords : reason.question)
                .map { Decision.Field(label: $0, most: Self.mostWords) },
            facts: facts,
            note: note(isOnline: isOnline),
            acts: acts,
            ifNothing: ask == nil ? nil : "If you do nothing, nothing is asked."
        )
    }

    private func letterDecision(_ order: StorefrontOrderDTO, isFromReason: Bool) -> Decision {
        let isOnline = NetworkMonitor.shared.isOnline
        return Decision(
            id: "orderHelp.letter",
            look: NeedsYouLook(.mail, Theme.Color.primaryInk, Theme.Color.primary100),
            title: OrderHelpWords.write,
            subtitle: "Order \(order.orderNumber), \(order.business.name)",
            field: Decision.Field(label: "Your message", most: Self.mostLetter),
            facts: [Decision.Fact(icon: .mail, title: "Goes to the Pantopus team", line: "They answer by email.")],
            note: note(isOnline: isOnline),
            acts: [
                Decision.Act(
                    id: "letter",
                    title: busy == "letter" ? "Sending\u{2026}" : "Send",
                    isBusy: busy == "letter",
                    isEnabled: isOnline && hasLetter
                ),
                Decision.Act(id: isFromReason ? "back" : "close", title: isFromReason ? "Back" : "Close", style: .quiet)
            ]
        )
    }

    private func note(isOnline: Bool) -> Decision.Note? {
        if !isOnline { return Decision.Note(words: OrderHelpWords.offline, tone: .warning, icon: .wifiOff) }
        return problem.map { Decision.Note(words: $0, tone: .warning, icon: .alertCircle) }
    }
}
