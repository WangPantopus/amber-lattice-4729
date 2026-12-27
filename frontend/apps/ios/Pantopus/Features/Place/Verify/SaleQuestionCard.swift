//
//  SaleQuestionCard.swift
//  Pantopus
//
//  "County records show this home was sold on {date}. Do you still live here?"
//  (VERIFY2, contract 3.6). Asked on Your Place and on the Home's own page,
//  which the notice opens. Nothing is removed here: "I moved out" opens the
//  existing leave-this-home step.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class SaleQuestionModel {
    enum Stage: Equatable {
        case none
        case asking(HomeSaleQuestion)
        /// Still here, at a fast mark: one more check keeps it.
        case confirmOnce
    }

    private(set) var stage: Stage = .none
    /// The answer being sent.
    private(set) var sending: String?
    private(set) var problem: String?
    private let homeId: String
    private let api: APIClient

    init(homeId: String, api: APIClient = .shared) {
        self.homeId = homeId
        self.api = api
    }

    /// What the server's answer says now: asked, answered and still needing a check, or settled.
    func follow(_ options: HomeVerifyOptions?) {
        guard sending == nil else { return }
        guard let options, options.isV2, let question = options.saleQuestion else {
            stage = .none
            return
        }
        stage = question.answer == "still_here" ? .confirmOnce : .asking(question)
    }

    /// Sends the answer. True when the person moved out and the leave-this-home step should open.
    func answer(stillHere: Bool) async -> Bool {
        guard sending == nil, case .asking = stage else { return false }
        let answer = stillHere ? "still_here" : "moved_out"
        sending = answer
        problem = nil
        defer { sending = nil }
        do {
            let response: SaleAnswerResponse = try await api.request(HomeFastVerifyEndpoints.saleAnswer(homeId: homeId, answer: answer))
            // Moved out: the question stays until they have left, so coming back without leaving finds it again.
            guard stillHere else { return response.leave == true }
            HomeVerifyOptionsStore.shared.changed(homeId: homeId)
            stage = response.needsCheck == true ? .confirmOnce : .none
            return false
        } catch {
            problem = (error as? APIError)?.errorDescription ?? "Something went wrong. Please try again."
            return false
        }
    }
}

struct SaleQuestionCard: View {
    let model: SaleQuestionModel
    let onMovedOut: () -> Void
    /// Opens the verify sheet.
    let onConfirm: () -> Void

    var body: some View {
        switch model.stage {
        case .none:
            EmptyView()
        case let .asking(question):
            card(icon: .house, text: Self.words(question)) {
                FittingColumns(minimum: 150, most: 2, spacing: Spacing.s2) {
                    PrimaryButton(title: "Yes, I live here", isLoading: model.sending == "still_here", isEnabled: model.sending == nil) {
                        _ = await model.answer(stillHere: true)
                    }
                    .accessibilityIdentifier("saleQuestion.stillHere")
                    GhostButton(title: "I moved out", isLoading: model.sending == "moved_out", isEnabled: model.sending == nil) {
                        if await model.answer(stillHere: false) { onMovedOut() }
                    }
                    .accessibilityIdentifier("saleQuestion.movedOut")
                }
            }
            .accessibilityIdentifier("saleQuestion")
        case .confirmOnce:
            card(icon: .shieldCheck, text: "Confirm once more to keep your Verified mark.") {
                PrimaryButton(title: HomeVerifyWords.mainButton) { onConfirm() }
                    .accessibilityIdentifier("saleQuestion.confirm")
            }
            .accessibilityIdentifier("saleQuestion.confirmOnce")
        }
    }

    static func words(_ question: HomeSaleQuestion) -> String {
        guard let day = HomeVerifyWords.calendarDay(question.saleDate) else {
            return "County records show this home was sold. Do you still live here?"
        }
        return "County records show this home was sold on \(day). Do you still live here?"
    }

    private func card(icon: PantopusIcon, text: String, @ViewBuilder buttons: () -> some View) -> some View {
        FastCheckCard {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                HStack(alignment: .top, spacing: Spacing.s3) {
                    PlaceIconTile(icon: icon, tone: .sky, size: 34)
                        .accessibilityHidden(true)
                    Text(text)
                        .scaledFont(16, weight: .medium)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let problem = model.problem {
                    Text(problem)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.error)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("saleQuestion.problem")
                }
                buttons()
            }
        }
        .accessibilityElement(children: .contain)
    }
}
