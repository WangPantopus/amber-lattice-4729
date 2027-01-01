//
//  CrewDayHomeQuestions.swift
//  Pantopus
//
//  The invitation and the crew's check at the door use the same server questions.
//

import SwiftUI

struct CrewDayHomeQuestions: View {
    let model: CrewDayHomeDetailsModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            CrewDayHeading(text: "About your home")
            if let packages = model.packages {
                CrewDayWords(text: packages.text, isQuiet: true)
                ForEach(visible(packages.questions)) { question in
                    CrewDayPackageQuestion(question: question, answers: model.answers, prefix: "crewDay.details.question") {
                        model.say($0, to: question.key)
                    }
                }
                if let fit = model.answer?.fit, fit.outcome == "no" {
                    CrewDayStateCard(tone: "warn", title: "This crew can't do it at your home", words: fit.reasons.joined(separator: " "))
                }
            } else if let problem = model.questionProblem {
                CrewDayProblemNote(text: problem)
                GhostButton(title: "Try again") { await model.readQuestions() }
            } else {
                Shimmer(height: 48, cornerRadius: Radii.lg)
            }
        }
    }

    private func visible(_ questions: [CrewDayQuestionDTO]) -> [CrewDayQuestionDTO] {
        let index = questions.firstIndex { !model.answers.said.keys.contains($0.key) } ?? questions.count
        return Array(questions.prefix(model.answer?.fit?.outcome == "no" ? index : index + 1))
    }
}

struct CrewDayPackageQuestion: View {
    let question: CrewDayQuestionDTO
    let answers: CrewDayFit
    let prefix: String
    let pick: @MainActor (CrewDayAnswer?) -> Void

    var body: some View {
        CrewDayField(label: question.ask, isGroup: true) {
            CrewDayPills(
                choices: question.options.map { (Optional($0.value), $0.label) } + [(nil, "Not sure")],
                isOn: { answers.isSaid($0, to: question.key) },
                pick: pick
            )
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("\(prefix).\(question.key)")
    }
}
