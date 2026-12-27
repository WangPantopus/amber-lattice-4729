//
//  HomeAwaySheet.swift
//  Pantopus
//
//  Asking someone at home, or giving them a task, from "Home while you're away": whom, where there is more than one, then the
//  exact words they get. That the person is away is never part of it, and the sheet says so.
//

import SwiftUI

struct HomeAwaySheet: ViewModifier {
    @Bindable var model: HomeAwayModel
    let onOpen: (HomeAwayDTO.Action) -> Void

    func body(content: Content) -> some View {
        content
            .decision(shown) { _, tap in tapped(tap) }
            .alert(
                model.pausing.map { confirm($0)?.title ?? HomeAwaySentences.pause($0.title) } ?? "",
                isPresented: Binding(get: { model.pausing != nil }, set: { if !$0 { model.pausing = nil } }),
                presenting: model.pausing
            ) { row in
                Button(confirm(row)?.yes ?? "Pause") { model.pause(row) }
                Button(confirm(row)?.no ?? "Not now", role: .cancel) {}
            } message: { row in
                Text(confirm(row)?.body ?? HomeAwaySentences.pauseBody)
            }
    }

    /// What "Pause" asks first, in the server's words.
    private func confirm(_ row: AITakenCareRowDTO) -> AITakenCareRowDTO.Confirm? {
        row.buttons.first { $0.known == .pause }?.confirm
    }

    /// Not closed while it sends: nobody would see that it failed.
    private var shown: Binding<Decision?> {
        Binding(get: { decision }, set: { if $0 == nil, model.busy != HomeAwayModel.sending { model.asking = nil } })
    }

    private func tapped(_ tap: DecisionTap) {
        switch tap {
        case let .answer(userId): model.choose(userId)
        case .act("send", _): Task { await model.send() }
        case .act("check", _): Task { await model.checkAgain() }
        case .act("else", _): model.choose(nil)
        case .act("open", _):
            guard !model.hasJustMoved, let action = model.askedAction else { return }
            model.asking = nil
            Task {
                // The page lets no tap through while its sheet closes.
                try? await Task.sleep(for: .milliseconds(550))
                onOpen(action)
            }
        default:
            if model.busy != HomeAwayModel.sending { model.asking = nil }
        }
    }

    // MARK: What it says

    private var decision: Decision? {
        guard let row = model.askedRow, let action = model.askedAction, let kind = action.known else { return nil }
        let look = NeedsYouLook.of(row.kind == "bins" ? "home_ask" : "task")
        let line = "\(row.title) \u{00B7} \(row.day)"
        let notNow = Decision.Act(id: "close", title: "Not now", style: .quiet, isEnabled: model.busy == nil)
        if kind == .open {
            return Decision(
                id: "away.open.\(row.id)",
                look: look,
                title: action.label,
                subtitle: line,
                facts: [Decision.Fact(icon: .info, title: action.note ?? "")],
                acts: [Decision.Act(id: "open", title: action.label), notNow]
            )
        }
        let people = action.people ?? []
        guard let person = model.askedPerson else {
            return Decision(
                id: "away.who.\(row.id)",
                look: look,
                title: kind == .ask ? "Who do you want to ask?" : "Who do you want to give it to?",
                subtitle: line,
                answers: people.map { Decision.Answer(id: $0.userId, title: $0.name) },
                acts: [notNow],
                ifNothing: HomeAwaySentences.nothing
            )
        }
        let label = people.count == 1 ? action.label : kind == .ask ? "Ask \(person.name)" : "Give it to \(person.name)"
        return Decision(
            id: "away.send.\(row.id).\(person.userId)",
            look: look,
            title: "\(label)?",
            subtitle: line,
            words: person.says,
            wordsLabel: person.says == nil ? nil : HomeAwaySentences.gets(person.name),
            facts: facts(person, asks: kind == .ask),
            note: note(person),
            acts: acts(label, person, hasOthers: people.count > 1) + [notNow],
            ifNothing: model.isUnsure || model.busy == HomeAwayModel.sending ? nil : HomeAwaySentences.nothing
        )
    }

    private func facts(_ person: HomeAwayDTO.Person, asks: Bool) -> [Decision.Fact] {
        let notTold = Decision.Fact(icon: .eyeOff, title: HomeAwaySentences.notTold(person.name, asks: asks))
        guard let line = person.line, !line.isEmpty else { return [notTold] }
        let known = Decision.Fact(icon: asks ? .messageCircle : .users, title: line)
        // The server's line about a task says it too, from a newer server.
        return line.contains("told that you") ? [known] : [known, notTold]
    }

    private func acts(_ label: String, _ person: HomeAwayDTO.Person, hasOthers: Bool) -> [Decision.Act] {
        let isOnline = NetworkMonitor.shared.isOnline
        if model.isUnsure {
            let isChecking = model.busy == HomeAwayModel.checking
            let title = isChecking ? "Checking\u{2026}" : "Check again"
            return [Decision.Act(id: "check", title: title, isBusy: isChecking, isEnabled: isOnline)]
        }
        let isSending = model.busy == HomeAwayModel.sending
        let send = Decision.Act(
            id: "send",
            title: isSending ? "Sending\u{2026}" : label,
            isBusy: isSending,
            isEnabled: isOnline && person.says != nil && model.busy == nil
        )
        return hasOthers ? [send, Decision.Act(id: "else", title: "Someone else", style: .outlined, isEnabled: model.busy == nil)] : [send]
    }

    private func note(_ person: HomeAwayDTO.Person) -> Decision.Note? {
        if !NetworkMonitor.shared.isOnline { return Decision.Note(words: HomeAwaySentences.offline, tone: .warning, icon: .wifiOff) }
        let words = model.isUnsure
            ? HomeAwaySentences.unsure(person.name)
            : model.problem ?? (person.says == nil ? HomeAwaySentences.noWords : nil)
        return words.map { Decision.Note(words: $0, tone: .warning, icon: .alertCircle) }
    }
}
