//
//  LearningForOwners.swift
//  Pantopus
//
//  What learning adds to a poster's and a seller's sheet (`docs/product/deal-agent/10-learning-contract.md`, sections 6 and 8): which part
//  of the day comes first at the same price, who loads, what a remembered preference filled in with a way to it, and "Repeat this" for
//  each new task.
//

import SwiftUI

/// Which of two bids that cost the same comes first.
enum SameTime: String, CaseIterable, Hashable {
    case morning, afternoon, evening
    case neither = "none"

    var label: String {
        switch self {
        case .morning: "Mornings first"
        case .afternoon: "Afternoons first"
        case .evening: "Evenings first"
        case .neither: "None"
        }
    }
}

extension LetPantopusModel {
    /// Nil where the server says nothing about it.
    var preferredTime: SameTime? {
        get {
            switch sameTime["prefer_time"] {
            case let .string(part)?: SameTime(rawValue: part)
            case .null?: .neither
            default: nil
            }
        }
        set { sameTime["prefer_time"] = newValue.map { $0 == .neither ? .null : .string($0.rawValue) } }
    }

    /// What the server filled in, or what stands in the instructions; what a draft says already stays.
    func takeSameTime(from terms: PosterTerms) {
        for name in ["prefer_time", "learned"] {
            guard let value = opened.rest[name] ?? terms.rest[name] else { continue }
            sameTime[name] = value
            opened.rest[name] = value
        }
    }

    /// "Just this time" sets it by hand; after "Remember" it is what stands there from now on as well.
    func took(_ suggestion: LearningSuggestion, _ answer: LearningSuggestion.Answer) {
        self.suggestion = nil
        if answer != .no, sameTime["prefer_time"] != nil, let part = suggestion.id.split(separator: ":").last.map(String.init),
           let time = SameTime(rawValue: part) {
            preferredTime = time
        }
        readLearnedAgain()
    }

    /// The terms are as they were, and what is said about them isn't.
    func readLearnedAgain() {
        readTerms = nil
        Task { await readBack() }
    }

    /// The same instructions for each new task like this one.
    var forNewTasks: RepeatTasksModel {
        if case let .task(gigId, _) = subject { return RepeatTasksModel(gigId: gigId, from: terms) }
        return RepeatTasksModel(category: task?.category, from: terms)
    }
}

struct LetPantopusLearning: View {
    @Bindable var model: LetPantopusModel
    @State private var repeating: RepeatSheet?
    /// It repeats now: said here, since the task at hand keeps its own instructions.
    @State private var repeats = false

    var body: some View {
        if DealLearningFlags.shared.isOn {
            if let time = model.preferredTime {
                PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                    Menu {
                        Picker("At the same price", selection: Binding(get: { time }, set: { model.preferredTime = $0 })) {
                            ForEach(SameTime.allCases, id: \.self) { Text($0.label).tag($0) }
                        }
                    } label: {
                        DealRow(label: "At the same price", value: time.label, opens: true)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("letPantopus.sameTime")
                }
            }
            LearningInSheet(
                uses: model.uses,
                suggestion: model.suggestion,
                onAnswered: { model.took($0, $1) },
                onChanged: { model.readLearnedAgain() }
            )
            if repeats {
                DealCard(
                    title: "It repeats from now on.",
                    line: "I use it for each new task you post. You find it in Taken care of.",
                    tone: .good,
                    identifier: "letPantopus.repeats"
                )
            } else if !model.isChange {
                DealCard(
                    title: "Repeat this",
                    line: "Use these for each new task you post. You still pick and pay each time.",
                    opens: true,
                    identifier: "letPantopus.repeat"
                ) {
                    Keyboard.close()
                    repeating = .tasks(model.forNewTasks)
                }
                .repeats($repeating) { _ in repeats = true }
            }
        }
    }
}

/// Under a seller's rules: what was filled in for who loads, and what could be remembered.
struct SellLearning: View {
    @Bindable var model: SellModel

    var body: some View {
        if DealLearningFlags.shared.isOn {
            LearningInSheet(
                uses: model.reader.seen?.uses ?? [],
                suggestion: model.reader.seen?.suggestion,
                onAnswered: { model.took($0, $1) },
                onChanged: { model.readLearnedAgain() }
            )
        }
    }
}

extension SellModel {
    /// "Just this time" sets the row of this sheet; after "Remember" it stands there from now on as well.
    func took(_ suggestion: LearningSuggestion, _ answer: LearningSuggestion.Answer) {
        if answer != .no, asksLoading, let who = suggestion.id.split(separator: ":").last.map(String.init),
           ["buyer", "seller"].contains(who) {
            terms.loading = who
        }
        readLearnedAgain()
    }

    func readLearnedAgain() {
        reader.forget()
        Task { await reader.readBack(terms) }
    }
}
