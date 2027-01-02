//
//  AssistantPauseSection.swift
//  Pantopus
//
//  Pause or resume what Pantopus does for the business by itself, for its whole team
//  (`GET` and `PATCH /api/businesses/:id/assistant-pause`). It is not anybody's own "Pause all". The server writes the
//  words, says who may, and answers how it is now, also when a colleague was first.
//

import Observation
import SwiftUI

public struct AssistantPauseDTO: Decodable, Sendable, Hashable {
    public struct Paused: Decodable, Sendable, Hashable {
        public let line: String
    }

    public struct Question: Decodable, Sendable, Hashable {
        public let title: String
        public let text: String
    }

    /// Nil while nothing is paused.
    public let paused: Paused?
    public let line: String
    public let question: Question
}

@Observable
@MainActor
final class AssistantPauseModel {
    /// Nil until it is read, and for anyone who may not pause it.
    private(set) var setting: AssistantPauseDTO?
    /// It couldn't be read: whether it is paused isn't known.
    private(set) var isUnread = false
    /// Why the last press wasn't saved.
    private(set) var failure: String?
    private(set) var isSaving = false
    private let businessId: String
    private let client: APIClient

    init(businessId: String, client: APIClient = .shared) {
        self.businessId = businessId
        self.client = client
    }

    func load() async {
        do {
            setting = try await client.request(BusinessInsightsEndpoints.assistantPause(businessId: businessId))
            isUnread = false
        } catch APIError.forbidden {
            setting = nil
            isUnread = false
        } catch {
            isUnread = setting == nil && !Task.isCancelled
        }
    }

    func set(paused: Bool) async {
        guard !isSaving else { return }
        isSaving = true
        defer { isSaving = false }
        failure = nil
        do {
            setting = try await client.request(BusinessInsightsEndpoints.setAssistantPause(businessId: businessId, paused: paused))
        } catch {
            failure = (error as? APIError)?.errorDescription ?? "Couldn\u{2019}t save that. Please try again."
            // The press may have arrived all the same.
            await load()
        }
    }
}

extension EnvironmentValues {
    /// The business's pause for the page editor; nil where there is none (a preview, a new business).
    @Entry var assistantPause: AssistantPauseModel?
}

@MainActor
struct AssistantPauseSection: View {
    let model: AssistantPauseModel
    @State private var asks = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("HELP FROM PANTOPUS")
                .font(.system(size: 11, weight: .semibold))
                .tracking(0.6)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
            Text(model.setting.map { $0.paused?.line ?? $0.line } ?? "Couldn\u{2019}t load this right now.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            button
            if let failure = model.failure {
                Text(failure)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.horizontal, Spacing.s4)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("editBusinessPage.assistantPause")
    }

    @ViewBuilder private var button: some View {
        if let setting = model.setting {
            GhostButton(title: setting.paused == nil ? "Pause all" : "Resume", isLoading: model.isSaving) {
                if setting.paused == nil { asks = true } else { await model.set(paused: false) }
            }
            .accessibilityIdentifier("assistantPause.button")
            .confirmationDialog(setting.question.title, isPresented: $asks, titleVisibility: .visible) {
                Button("Pause all") { Task { await model.set(paused: true) } }
                Button("Not now", role: .cancel) {}
            } message: {
                Text(setting.question.text)
            }
        } else {
            GhostButton(title: "Try again") { await model.load() }
        }
    }
}
