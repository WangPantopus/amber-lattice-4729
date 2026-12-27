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

extension PosterTerms {
    mutating func forgetSameTime() {
        rest["prefer_time"] = nil
        rest["learned"] = nil
    }
}

extension LetPantopusModel {
    /// What was picked here, or what was read back for these terms. Nil where the server says nothing of it.
    var preferredTime: SameTime? {
        get {
            switch pickedTime ?? readTime {
            case let .string(part)?: SameTime(rawValue: part)
            case .null?: .neither
            default: nil
            }
        }
        set { pickedTime = newValue.map { $0 == .neither ? .null : .string($0.rawValue) } }
    }

    /// "Just this time" sets it by hand; after "Remember" the preference stands in by itself.
    func took(_ suggestion: LearningSuggestion, _ answer: LearningSuggestion.Answer) {
        self.suggestion = nil
        if answer == .once, readTime != nil, let part = suggestion.id.split(separator: ":").last.map(String.init),
           let time = SameTime(rawValue: part) {
            preferredTime = time
        }
        if answer == .remember { readLearned() } else { readAnew() }
    }

    /// What is remembered may stand in again: a field that is left out is where it can.
    func readLearned() {
        opened.forgetSameTime()
        pickedTime = nil
        readAnew()
    }

    /// The terms are as they were, and what is said about them isn't.
    private func readAnew() {
        readTerms = nil
        Task { await readBack() }
    }

    /// The same instructions for each new task like this one.
    var forNewTasks: RepeatTasksModel {
        if case let .task(gigId, _) = subject { return RepeatTasksModel(gigId: gigId, from: terms) }
        return RepeatTasksModel(category: task?.category, from: terms)
    }
}

struct LetPantopusLearning<Rest: View>: View {
    @Bindable var model: LetPantopusModel
    /// The permission, which stands under it with and without learning.
    @ViewBuilder var rest: Rest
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
                onChanged: { model.readLearned() },
                rest: {
                    again
                    rest
                }
            )
        } else {
            rest
        }
    }

    @ViewBuilder private var again: some View {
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

/// Under a seller's rules: what was filled in for who loads, and what could be remembered.
struct SellLearning<Rest: View>: View {
    @Bindable var model: SellModel
    /// The permission, which stands under it with and without learning.
    @ViewBuilder var rest: Rest

    var body: some View {
        if DealLearningFlags.shared.isOn {
            LearningInSheet(
                uses: model.reader.seen?.uses ?? [],
                suggestion: model.reader.seen?.suggestion,
                onAnswered: { model.took($0, $1) },
                onChanged: { model.readLearned() },
                rest: { rest }
            )
        } else {
            rest
        }
    }
}

extension SellModel {
    /// "Just this time" sets the row of this sheet. After "Remember" the server fills it in, now and from now on, and
    /// says that it is from memory.
    func took(_ suggestion: LearningSuggestion, _ answer: LearningSuggestion.Answer) {
        if answer == .remember { return fillIn() }
        if answer != .no, asksLoading, let who = suggestion.id.split(separator: ":").last.map(String.init),
           ["buyer", "seller"].contains(who) {
            terms.loading = who
        }
        readAnew()
    }

    /// What stood there from memory was forgotten or changed: the row takes what the server fills in now.
    func readLearned() {
        guard reader.seen?.uses?.contains(where: { $0.field == "loading" }) == true else { return readAnew() }
        fillIn()
    }

    /// Reads with the row left out, so that what is remembered may stand in.
    private func fillIn() {
        var asked = terms
        (asked.loading, asked.saysLoading) = (nil, false)
        asked.rest["learned"] = nil
        Task {
            guard let seen = try? await reader.preview(asked) else { return readAnew() }
            terms.loading = seen.terms.loading
            terms.rest["learned"] = seen.terms.rest["learned"]
            readAnew()
        }
    }

    private func readAnew() {
        reader.forget()
        Task { await reader.readBack(terms) }
    }
}
