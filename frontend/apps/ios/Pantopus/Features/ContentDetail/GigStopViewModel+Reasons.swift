//
//  GigStopViewModel+Reasons.swift
//  Pantopus
//
//  Why somebody leaves a task: one list the other person reads, and one that only Pantopus does. Two of the private reasons can change a
//  late fee, so the terms are read again for them before anything is sent.
//

import Foundation

extension GigStopViewModel {
    /// Also where the late fee is all that stands in the way, and a reason would waive it.
    var mayChoose: Bool {
        guard isCurrent, !recoveryOnly, attempt == nil, let preview, preview.activeRequestId == nil else { return false }
        return (preview.eligible && preview.financialAction != .review) || !privateChoices.isEmpty
    }

    /// "Something else" and the like. An older server lists none: then the app's own, as before.
    func toldChoices(hasPostersPrice: Bool) -> [GigStopChoice] {
        guard let preview, preview.eligible else { return [] }
        let own = GigStopReason.choices(for: displayedAction, hasPostersPrice: hasPostersPrice)
        guard let reasons = preview.reasons else { return own.map(GigStopChoice.init) }
        // Leaving a price the poster set has a reason that the server's list doesn't have.
        return reasons.filter(\.isKnown) + own.filter { $0 == .biggerThanDescribed }.map(GigStopChoice.init)
    }

    var privateChoices: [GigStopChoice] {
        let all = preview?.privateReasons?.choices.filter(\.isKnown) ?? []
        return preview?.eligible == true ? all : all.filter { $0.fee?.waived == true }
    }

    /// "Only Pantopus sees this", over those.
    var privateLine: String {
        let line = preview?.privateReasons?.line ?? ""
        return line.hasSuffix(".") ? String(line.dropLast()) : line
    }

    /// "The helper reads this", where there is somebody who does.
    var toldLine: String {
        guard preview?.privateReasons != nil, let terms, terms.workerId != nil else { return "Reason" }
        return displayedAction == .workerRelease ? "The poster reads this" : "The helper reads this"
    }

    /// The other person of the task, for "Safety concern".
    var otherPerson: String? {
        guard let terms else { return nil }
        return displayedAction == .workerRelease ? terms.ownerId : terms.workerId
    }

    /// What comes of it, on the page and in the question before it is sent.
    var consequence: String {
        guard attempt == nil, asksAboutFee, let ask = choice?.fee?.ask else { return message }
        return ask.line
    }

    /// That sentence stands under the switch then, right above the button: once is enough on one page.
    var isSaidAtTheSwitch: Bool {
        mayChoose && asksAboutFee && choice?.fee?.ask != nil
    }

    /// The one the page opened on, once there is a list to choose from.
    func chooseOpening() {
        guard choice == nil, mayChoose, let openingReason else { return }
        choice = GigStopChoice(openingReason)
    }

    func choose(_ next: GigStopChoice) async {
        guard mayChoose, next.id != choice?.id else { return }
        // Only a reason that says something about the fee has terms of its own, or one that can take "late" away.
        let isLate = preview?.lateLine != nil || lateWithoutReason
        let reason = next.fee == nil && !isLate ? nil : next.reason
        guard reason != previewReason else { return keep(next) }
        guard begin() else { return }
        defer { finish() }
        do {
            if previewReason == nil { lateWithoutReason = isLate }
            _ = try await readPreview(action: action, reason: reason)
            // With its newest words: what is waived can have changed meanwhile.
            keep(privateChoices.first { $0.id == next.id } ?? next)
        } catch {
            choice = nil
            retireIfDenied(error)
            fail(isLate ? "That reason couldn\u{2019}t be checked. Choose it again."
                : "The fee for that reason couldn\u{2019}t be read. Choose it again.")
        }
    }

    private func keep(_ next: GigStopChoice) {
        choice = next
        asksAboutFee = false
    }

    func submit(needsReason: Bool = true) async {
        guard let choice else {
            if !needsReason { await submit(reason: nil) }
            return
        }
        await submit(reason: choice.reason, asksAboutFee: asksAboutFee && choice.fee?.ask != nil)
    }
}
