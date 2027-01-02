//
//  FindWorkModel+Negotiate.swift
//  Pantopus
//
//  "Negotiate for me" for a helper (`docs/product/deal-agent/05-negotiation-contract.md`, section 7.2): what they do and bring, and
//  the terms read back a moment after each change. What was read under "What I may do" is what is turned on.
//

import Foundation

extension FindWorkModel {
    var level: DealLevel {
        get { Self.level(of: terms) }
        set {
            terms.level = newValue.rawValue
            // It counts for this one search, and starts with one.
            terms.auto = newValue == .handle ? terms.auto ?? HelperTerms.Automatic(mostJobs: 1) : nil
            problems = [:]
            needsPayouts = false
            (readTerms, cardId) = (nil, nil)
        }
    }

    /// "Repeat this" and "Handle everything" are never both: such a yes is for one search.
    func leaveHandling() {
        levels.removeAll { $0.id == .handle }
        if level == .handle { level = terms.targetCentsPerHour == nil ? .assist : .negotiate }
    }

    static func level(of terms: HelperTerms) -> DealLevel {
        terms.level.flatMap(DealLevel.init(rawValue:)) ?? .assist
    }

    /// "Yard work", once something was chosen.
    var goalTitle: String {
        terms.categories.isEmpty ? "What work do you want?" : categoriesText
    }

    /// "Sat–Sun · 9–5 · within 15 miles".
    var goalLine: String {
        [terms.windows.isEmpty ? nil : windowsText, "within \(radiusText)"].compactMap(\.self).joined(separator: " · ")
    }

    func choices(in seen: Seen) {
        // One that is chosen and isn't there now says why, in gray, beside the one there is. One that takes a verified home and
        // identity stands there with the way to it.
        levels = DealLevelChoice.from(seen.levels, handles: true).filter { choice in
            (choice.isOffered || choice.needsVerified != nil || choice.id == level) && !(repeating.isOn && choice.id == .handle)
        }
        if let most = seen.automatic?.most { mostJobs = max(1, most) }
        coversOptions = seen.coversOptions ?? []
        uses = seen.uses ?? []
        suggestion = seen.suggestion
    }

    /// What is ticked, of what can be.
    var covering: [String] {
        coversOptions.flatMap(\.items).map(\.key).filter(terms.covers.contains)
    }

    /// Written out, and counted while the list itself stands open under it.
    var coversText: String {
        let count = covering.count
        guard count > 0 else { return "Choose" }
        if open == .covers { return "\(DealWords.capital(DealWords.number(count))) \(count == 1 ? "thing" : "things")" }
        return coversOptions.flatMap(\.items).filter { terms.covers.contains($0.key) }.map(\.label).joined(separator: " · ").dotsStay
    }

    func toggle(covering key: String) {
        if terms.covers.contains(key) { terms.covers.removeAll { $0 == key } } else { terms.covers.append(key) }
    }

    /// What is on the screen, to be read back: with other terms Pantopus may do other things.
    var readBackKey: Asked? {
        stage == .ready ? Asked(terms: chosen, repeats: repeating.terms()) : nil
    }

    var isReadBack: Bool {
        readTerms != nil && readTerms == readBackKey
    }

    /// A moment after the last change.
    func readBack() async {
        guard let key = readBackKey, key != readTerms, !isSaving else { return }
        if permission == nil { refusal = nil }
        if permission != nil { try? await Task.sleep(for: .milliseconds(700)) }
        guard !Task.isCancelled else { return }
        do {
            let seen = try await preview(key.terms)
            // Changed meanwhile: what was read is about other terms, and these are read next.
            guard !Task.isCancelled, key == readBackKey else { return }
            choices(in: seen)
            permission = DealPermission(seen)
            found = seen.problems ?? []
            cardId = seen.cardId
            // The choices that came with it may be the first ones there are.
            readTerms = readBackKey
            // What isn't said yet is asked for once they try.
            let typed = ["last_cents_per_hour"] + (target.isEmpty ? [] : ["target_cents_per_hour"])
            needsPayouts = false
            show(found.filter { $0.field.map(typed.contains) == true })
        } catch {
            guard !Task.isCancelled else { return }
            if DealWords.code(of: error) == "DEAL_CHANGED" {
                // In a task of its own: this one ends with the terms it reads back.
                Task { await readChanged(DealWords.words(for: error)) }
                return
            }
            forgetReading()
            // "Pantopus can handle 5 at a time. Stop one first."
            refusal = DealWords.refused(error) == nil ? DealWords.unread : DealWords.words(for: error)
        }
    }

    /// Changed or paused elsewhere: what it says now is read before anything is saved over it.
    func readChanged(_ words: String) async {
        forgetReading()
        stage = .reading
        await read()
        changedElsewhere = words
        stoppedAt = .changed(words, after: stoppedAt)
    }

    /// It was answered: it isn't shown again before the terms are read.
    func suggestionGone(_ answered: LearningSuggestion) {
        if suggestion?.id == answered.id { suggestion = nil }
        readAnew()
    }

    /// The terms are as they were, and what is said about them isn't.
    func readAnew() {
        readTerms = nil
        Task { await readBack() }
    }

    /// Back from verifying: whether it is offered now. Nothing that was filled in is touched.
    func readVerified() async {
        readTerms = nil
        await readBack()
    }

    /// What was read is about other terms, or too old.
    func forgetReading() {
        (permission, readTerms, cardId) = (nil, nil, nil)
    }
}
