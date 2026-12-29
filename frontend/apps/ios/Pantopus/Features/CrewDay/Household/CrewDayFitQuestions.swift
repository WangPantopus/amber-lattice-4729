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

struct CrewDayFitQuestions: View {
    let service: String
    @Binding var fit: CrewDayFit

    private static let stories: [(value: Int?, words: String)] = [(1, "One"), (2, "Two"), (3, "Three"), (nil, "Not sure")]
    private static let guards: [(value: Bool?, words: String)] = [(false, "No"), (true, "Yes"), (nil, "Not sure")]
    private static let days = [
        (value: "weekday", words: "Weekdays"),
        (value: "weekend", words: "Weekends"),
        (value: "any", words: "Either")
    ]

    var body: some View {
        if !["leaf_cleanup", "other"].contains(service) {
            CrewDayField(label: "How many stories?", isGroup: true) {
                CrewDayPills(choices: Self.stories, isOn: { fit.stories == $0 }, pick: { fit.stories = $0 })
            }
        }
        if service == "gutter_cleaning" {
            CrewDayField(label: "Gutter guards?", isGroup: true) {
                CrewDayPills(choices: Self.guards, isOn: { fit.guards == $0 }, pick: { fit.guards = $0 })
            }
        }
        CrewDayField(label: "Which days?", isGroup: true) {
            CrewDayPills(choices: Self.days, isOn: { (fit.days ?? "any") == $0 }, pick: { fit.days = $0 })
        }
    }
}
