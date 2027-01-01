//
//  CrewDayFitQuestions.swift
//  Pantopus
//
//  When a home wants the work, and the little that helps a crew tell which homes go on one trip. "Not sure" is an answer:
//  that home gets a private price.
//

import SwiftUI

struct CrewDayMonths: View {
    @Binding var months: Set<String>

    var body: some View {
        CrewDayField(label: "When?", hint: "Leave empty for any month. Up to six months ahead.", isGroup: true) {
            CrewDayPills(
                choices: CrewDayAskModel.months.map { ($0.id, $0.label) },
                isOn: { months.contains($0) },
                pick: { month in
                    if months.contains(month) { months.remove(month) } else { months.insert(month) }
                }
            )
        }
    }
}

/// The questions for each kind of work, read once while the app is open.
@Observable
@MainActor
final class CrewDayQuestions {
    static let shared = CrewDayQuestions()

    private var read: [String: [CrewDayQuestionDTO]]?
    /// Tried without an answer: what every server takes is asked then.
    private var isWithout = false

    /// Nil until they were read.
    func of(_ service: String) -> [CrewDayQuestionDTO]? {
        if let read { return read[service] ?? [] }
        return isWithout ? Self.before(service) : nil
    }

    func load() async {
        guard read == nil else { return }
        do {
            let answer: CrewDayQuestionsDTO = try await APIClient.shared.request(CrewDayEndpoints.questions())
            read = Dictionary(answer.services.map { ($0.service, $0.questions) }) { first, _ in first }
        } catch is CancellationError {
            return
        } catch {
            isWithout = true
        }
    }

    private static func before(_ service: String) -> [CrewDayQuestionDTO] {
        let stories = CrewDayQuestionDTO(key: "stories", ask: "How many stories?", options: [
            .init(value: .number(1), label: "One"), .init(value: .number(2), label: "Two"), .init(value: .number(3), label: "Three or more")
        ])
        let guards = CrewDayQuestionDTO(key: "guards", ask: "Gutter guards?", options: [
            .init(value: .isTrue(false), label: "No"), .init(value: .isTrue(true), label: "Yes")
        ])
        return switch service {
        case "leaf_cleanup", "other": []
        case "gutter_cleaning": [stories, guards]
        default: [stories]
        }
    }
}

/// About the home, never which one it is. Nothing here has to be answered, and nothing is answered for them.
struct CrewDayFitQuestions: View {
    let service: String
    @Binding var fit: CrewDayFit
    private let questions = CrewDayQuestions.shared

    private static let days = [
        (value: "weekday", words: "Weekdays"),
        (value: "weekend", words: "Weekends"),
        (value: "any", words: "Either")
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s5) {
            if let asked = questions.of(service), !asked.isEmpty {
                CrewDayWords(text: "Answer what you know, and skip the rest.", isQuiet: true)
                ForEach(asked) { question in
                    CrewDayField(label: question.ask, isGroup: true) {
                        CrewDayPills(
                            choices: Self.choices(question),
                            isOn: { fit.isSaid($0, to: question.key) },
                            pick: { fit.say($0, to: question.key) }
                        )
                    }
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("crewDay.fit.\(question.key)")
                }
            }
            CrewDayField(label: "Which days?", isGroup: true) {
                CrewDayPills(choices: Self.days, isOn: { (fit.days ?? "any") == $0 }, pick: { fit.days = $0 })
            }
        }
        .task { await questions.load() }
    }

    private static func choices(_ question: CrewDayQuestionDTO) -> [(value: CrewDayAnswer?, words: String)] {
        let options: [(value: CrewDayAnswer?, words: String)] = question.options.map { ($0.value, $0.label) }
        return options + [(nil, "Not sure")]
    }
}
