//
//  CrewDayScopeSheet.swift
//  Pantopus
//
//  Checking a package changes nothing. Only an explicit proposal reaches the household.
//

import SwiftUI

struct CrewDayScopeSheet: View {
    let home: CrewDayHomeDTO
    let package: CrewDayPackageDTO
    let model: CrewDayHomeModel
    @State private var answers: CrewDayFit
    @State private var result: CrewDayPackageFit?
    @State private var problem: String?
    @State private var checking = false

    init(home: CrewDayHomeDTO, package: CrewDayPackageDTO, model: CrewDayHomeModel) {
        self.home = home
        self.package = package
        self.model = model
        _answers = State(initialValue: package.fit)
    }

    var body: some View {
        CrewDaySheet(
            title: "Check what's here",
            line: "Change what's different. Checking saves and charges nothing.",
            holdsWork: answers != package.fit,
            isBusy: checking,
            detents: [.large],
            onClose: model.close
        ) {
            ForEach(package.questions) { question in
                CrewDayPackageQuestion(question: question, answers: answers, prefix: "crewDay.scope.question") {
                    answers.say($0, to: question.key)
                    result = nil
                    problem = nil
                }
                .disabled(checking)
            }
            if let result {
                CrewDayStateCard(tone: result.same == true ? "info" : "warn", title: result.label ?? "About this home", words: result.text)
                    .accessibilityIdentifier("crewDay.scope.result")
                ForEach(result.reasons, id: \.self) { CrewDayWords(text: $0, isQuiet: true) }
            }
        } dock: {
            CrewDayProblemNote(text: problem)
            if let result, let cents = result.moreCents, cents > 0, home.offers("extra"), home.seesMoney != false {
                PrimaryButton(title: "Propose extra work") {
                    model.open(.extra(prices: true, suggestion: result))
                }
                .accessibilityIdentifier("crewDay.scope.extra")
            } else {
                PrimaryButton(title: "Check", isLoading: checking) { await check() }
                    .accessibilityIdentifier("crewDay.scope.check")
            }
        }
        .accessibilityIdentifier("crewDay.scope")
    }

    private func check() async {
        guard !checking else { return }
        problem = nil
        checking = true
        defer { checking = false }
        do {
            let found: CrewDayPackageFit = try await APIClient.shared.request(CrewDayCrewEndpoints.scope(home: home.id, answers: answers))
            guard !Task.isCancelled, model.page?.home.package == package else { return }
            result = found
        } catch {
            problem = CrewDayErrors.message(error)
        }
    }
}
