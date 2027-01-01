//
//  PlanTellSheet.swift
//  Pantopus
//
//  "Tell the group", in the app's one shape for a decision: over Today, Needs you, Taken care of or a table that fell
//  through, wherever its button stands. "Change the plan" opens the plan's own change screen, filled in.
//

import SwiftUI

extension View {
    /// Shows the sheet for `ask`; closing it sets it to nil. `isOnTop`: off while another page covers this one.
    func tellsGroup(_ ask: Binding<PlanTellAsk?>, onSent: @escaping () -> Void = {}) -> some View {
        modifier(TellsGroup(ask: ask, onSent: onSent))
    }
}

private struct TellsGroup: ViewModifier {
    @Binding var ask: PlanTellAsk?
    let onSent: () -> Void
    @State private var model: PlanTellModel?
    @Environment(RootTabModel.self) private var tabs: RootTabModel?
    @Environment(PagesOver.self) private var pages: PagesOver?

    func body(content: Content) -> some View {
        content
            .decision(decision, text: Binding(get: { model?.words ?? "" }, set: { model?.words = $0 })) { _, tap in
                tapped(tap)
            }
            .onChange(of: ask, initial: true) { _, ask in
                guard let ask else {
                    model?.closed()
                    return
                }
                let model = PlanTells.model(for: ask)
                self.model = model
                Task { await model.open() }
            }
            .onChange(of: model?.sent?.title) { _, title in if title != nil { onSent() } }
    }

    /// Not closed while it sends: nobody would see that it failed.
    private var decision: Binding<Decision?> {
        Binding(
            get: { ask == nil ? nil : model.map(PlanTellDecision.of) },
            set: { if $0 == nil, model?.isSending != true { ask = nil } }
        )
    }

    private func tapped(_ tap: DecisionTap) {
        guard let model, !model.hasJustMoved, case let .act(id, _) = tap else { return }
        switch id {
        case "send": Task { await model.send() }
        case "edit": model.edit()
        case "again": Task { await model.open() }
        case "change":
            guard let change = model.page?.change else { return }
            ask = nil
            let link = PlanChangeAsk(startsAt: change.startsAt, atPlaces: change.place == true)
                .link(planId: change.planId ?? model.ask.planId)
            PagesOver.open(link, over: pages, tabs: tabs)
        default: ask = nil
        }
    }
}

@MainActor
enum PlanTellDecision {
    private static let people = NeedsYouLook(.users, Theme.Color.primaryInk, Theme.Color.primary100)

    static func of(_ model: PlanTellModel) -> Decision {
        if let sent = model.sent {
            return Decision(
                id: "tell.sent",
                look: NeedsYouLook(.check, Theme.Color.success, Theme.Color.successBg),
                title: sent.title,
                subtitle: sent.line,
                acts: [close],
                isCentered: true
            )
        }
        if let page = model.page { return page.send == nil ? nobody(page) : message(page, model) }
        if let gone = model.gone {
            return Decision(id: "tell.gone", look: people, title: PlanTellWords.over, subtitle: gone.isEmpty ? nil : gone, acts: [close])
        }
        if model.couldNotRead {
            return Decision(
                id: "tell.failed",
                look: people,
                title: "Couldn\u{2019}t load the message",
                subtitle: model.isUnsure ? PlanTellWords.unreadUnsure : "It may be your connection, or it may be us. No one has been told.",
                acts: [Decision.Act(id: "again", title: "Try again"), Decision.Act(id: "close", title: "Not now", style: .quiet)]
            )
        }
        return Decision(
            id: "tell.loading",
            look: people,
            title: "Tell the group",
            subtitle: "Loading\u{2026}",
            acts: [Decision.Act(id: "close", title: "Not now", style: .quiet)]
        )
    }

    private static let close = Decision.Act(id: "close", title: "Close", style: .outlined)

    private static func message(_ page: PlanTellDTO, _ model: PlanTellModel) -> Decision {
        let isOnline = NetworkMonitor.shared.isOnline
        let isWritten = !model.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let send = Decision.Act(
            id: "send",
            title: model.isSending ? "Sending\u{2026}" : page.send?.label ?? "",
            isBusy: model.isSending,
            isEnabled: isOnline && isWritten
        )
        var acts = [send]
        if !model.isUnsure {
            // It keeps its place while the words are edited, and rests: what sends never moves to where it just was.
            let canEdit = !model.isSending && !model.isEditing
            acts.append(Decision.Act(id: "edit", title: PlanTellWords.edit, style: .outlined, isEnabled: canEdit))
        }
        if let change = page.change {
            acts.append(Decision.Act(id: "change", title: change.label, style: .quiet, isEnabled: !model.isSending))
        }
        return Decision(
            id: "tell.message",
            already: page.told?.line,
            look: people,
            title: page.title,
            subtitle: page.line,
            words: model.isEditing && !model.isUnsure ? nil : model.text,
            field: model.isEditing && !model.isUnsure
                ? Decision.Field(label: "Your message", most: PlanTellModel.mostLetters, startsWriting: model.askedToEdit)
                : nil,
            facts: facts(page),
            note: note(model, isOnline: isOnline),
            acts: acts,
            // Once it may have arrived, "no one is told" may not be true any more.
            ifNothing: model.isUnsure ? nil : page.nothingLine
        )
    }

    /// The server says so: nobody finds a message in the chat yet.
    private static func nobody(_ page: PlanTellDTO) -> Decision {
        var acts: [Decision.Act] = []
        if let change = page.change { acts.append(Decision.Act(id: "change", title: change.label, style: .outlined)) }
        acts.append(Decision.Act(id: "close", title: "Close", style: .quiet))
        let alone = Decision.Fact(icon: .users, title: page.goesTo?.line ?? PlanTellWords.nobody)
        return Decision(
            id: "tell.nobody",
            look: people,
            title: page.title,
            subtitle: page.line,
            facts: [alone] + reach(page),
            acts: acts
        )
    }

    private static func facts(_ page: PlanTellDTO) -> [Decision.Fact] {
        let goes = page.goesTo.map { Decision.Fact(icon: .messageCircle, title: $0.line, line: $0.names) }
        return [goes].compactMap(\.self) + reach(page)
    }

    private static func reach(_ page: PlanTellDTO) -> [Decision.Fact] {
        [
            page.notReached.map { Decision.Fact(icon: .userX, title: $0.line) },
            page.betterTime.map { better in
                Decision.Fact(icon: .sun, title: better.line, line: page.change.map { "\u{201C}\($0.label)\u{201D} fills it in." })
            }
        ].compactMap(\.self)
    }

    private static func note(_ model: PlanTellModel, isOnline: Bool) -> Decision.Note? {
        if !isOnline {
            let words = model.isUnsure ? PlanTellWords.offlineUnsure : PlanTellWords.offline
            return Decision.Note(words: words, tone: .warning, icon: .wifiOff)
        }
        return model.problem.map { Decision.Note(words: $0, tone: .warning, icon: .alertCircle) }
    }
}
