//
//  LearningInSheet.swift
//  Pantopus
//
//  What a sheet says of learning (`docs/product/deal-agent/16-learning-screens.html`, 67B and 68): what a remembered preference filled in
//  or decides, with a way to it, and a suggestion that keeps nothing without a tap. What a person says for this search wins.
//

import SwiftUI

extension [String: JSONValue] {
    /// The same words as a type of this app; nil where they don't fit it.
    func read<Read: Decodable>(_ type: Read.Type) -> Read? {
        guard let data = try? JSONEncoder().encode(self) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }
}

extension LearningAgain.Repeat {
    func read<Read: Decodable>(_ type: Read.Type) -> Read? {
        terms.read(type)
    }
}

/// What comes first at the same price, for people whose search may be delivered or picked up.
enum SameTotal: String, CaseIterable, Hashable {
    case delivery, pickup
    case neither = "none"

    var label: String {
        switch self {
        case .delivery: "Delivery first"
        case .pickup: "Pickup first"
        case .neither: "None"
        }
    }
}

struct LearningInSheet<Rest: View>: View {
    let uses: [LearningUse]
    let suggestion: LearningSuggestion?
    /// Saved: with "Just this time" the sheet sets its own field.
    let onAnswered: (LearningSuggestion, LearningSuggestion.Answer) -> Void
    /// What is remembered changed: the sheet reads again.
    let onChanged: () -> Void
    /// What stands under it on the sheet, so that nothing remembered leaves no gap.
    @ViewBuilder var rest: Rest
    @State private var looking: LookedAt?
    @State private var said: String?

    /// A preference that is looked at over the sheet.
    private struct LookedAt: Identifiable {
        let id: String
    }

    var body: some View {
        // Always there: the sheet over it stays when what was used is forgotten in it.
        VStack(alignment: .leading, spacing: Spacing.s3) {
            ForEach(uses) { use in
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    DealCard(title: use.title, line: use.line, identifier: "learning.use")
                    DealQuietButton(act: DealAct(title: LearningWords.seePreference, identifier: "learning.use.see") {
                        looking = LookedAt(id: use.memoryId)
                    })
                }
            }
            if let suggestion {
                SuggestionCard(suggestion: suggestion) { answer in
                    said = LearningWords.said(after: answer)
                    onAnswered(suggestion, answer)
                } onStale: {
                    onChanged()
                }
            }
            if let said { DealNote(text: said).accessibilityIdentifier("learning.said") }
            rest
        }
        .sheet(item: $looking) { one in
            PreferenceSheet(memoryId: one.id, onChanged: onChanged) { looking = nil }
        }
    }
}

/// Under a buyer's rules: which way comes first at the same price, what was remembered, and "Repeat this".
struct FindItemLearning: View {
    @Bindable var model: FindItemModel

    var body: some View {
        if DealLearningFlags.shared.isOn {
            if model.terms.handoff == "either", model.sameTotal != nil {
                PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                    Menu {
                        Picker("At the same price", selection: Binding(
                            get: { model.sameTotal ?? .neither },
                            set: { model.sameTotal = $0 }
                        )) {
                            ForEach(SameTotal.allCases, id: \.self) { Text($0.label).tag($0) }
                        }
                    } label: {
                        DealRow(label: "At the same price", value: (model.sameTotal ?? .neither).label, opens: true)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("findItem.sameTotal")
                }
            }
            LearningInSheet(
                uses: model.reader.seen?.uses ?? [],
                suggestion: model.reader.seen?.suggestion,
                onAnswered: { model.took($0, $1) },
                onChanged: { model.readLearned() },
                rest: {
                    if !model.isChange || model.repeating.isOn {
                        RepeatFields(
                            role: .buyer,
                            draft: $model.repeating,
                            problem: { model.reader.problem($0) },
                            zone: model.zone,
                            isAlways: model.isChange
                        )
                    }
                }
            )
        }
    }
}

extension FindItemModel {
    /// What was picked here, or what was read back for these terms; "None" is an answer too. Nil where the server says nothing of it.
    var sameTotal: SameTotal? {
        get {
            switch terms.rest["prefer"] ?? reader.seen?.terms.rest["prefer"] {
            case let .string(way)?: SameTotal(rawValue: way)
            case .null?: .neither
            default: nil
            }
        }
        set { terms.rest["prefer"] = newValue.flatMap { $0 == .neither ? .null : .string($0.rawValue) } }
    }

    /// "Just this time" sets the row of this sheet by hand; after "Remember" the preference stands in by itself.
    func took(_ suggestion: LearningSuggestion, _ answer: LearningSuggestion.Answer) {
        switch answer {
        case .once: if let way = suggestion.id.split(separator: ":").last { terms.rest["prefer"] = .string(String(way)) }
        case .remember: readLearned()
        case .no: readAnew()
        }
    }

    /// What is remembered may stand in again: a field that is left out is where it can.
    func readLearned() {
        terms.forgetSameTotal()
        readAnew()
    }

    /// The terms are as they were, and what is said about them isn't.
    private func readAnew() {
        reader.forget()
        Task { await reader.readBack(terms) }
    }
}

extension BuyerTerms {
    mutating func forgetSameTotal() {
        rest["prefer"] = nil
        rest["learned"] = nil
    }
}

/// Under a helper's rules: what was filled in, a suggestion, and "Repeat this".
struct FindWorkLearning: View {
    @Bindable var model: FindWorkModel

    var body: some View {
        if DealLearningFlags.shared.isOn {
            LearningInSheet(
                uses: model.uses,
                suggestion: model.suggestion,
                onAnswered: { model.took($0, $1) },
                onChanged: { model.readAnew() },
                rest: {
                    if !model.isChange || model.repeating.isOn {
                        RepeatFields(
                            role: .helper,
                            draft: $model.repeating,
                            problem: { model.problems[$0] },
                            zone: model.zone,
                            isAlways: model.isChange,
                            isHandling: model.level == .handle
                        )
                    }
                }
            )
        }
    }
}

extension FindWorkModel {
    /// A kind of work that is taken for this search alone, or from now on: it is ticked here, and the person sees it.
    func took(_ suggestion: LearningSuggestion, _ answer: LearningSuggestion.Answer) {
        if answer != .no, let kind = suggestion.id.split(separator: ":").last.map(String.init), !terms.categories.contains(kind) {
            toggle(kind)
        }
        suggestionGone(suggestion)
    }
}
