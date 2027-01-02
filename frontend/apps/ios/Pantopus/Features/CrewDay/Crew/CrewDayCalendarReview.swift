//
//  CrewDayCalendarReview.swift
//  Pantopus
//
//  A calendar the crew must look at before continuing. Each answer belongs to a single attempted change.
//

import SwiftUI

@MainActor
@Observable
final class CrewDayCalendarReview {
    struct Question: Decodable, Identifiable {
        let id = UUID()
        let field: String
        let error: String
        let tickText: String

        private enum CodingKeys: String, CodingKey {
            case field, error
            case tickText = "tick_text"
        }
    }

    private(set) var question: Question?
    private var waiting: CheckedContinuation<Bool, Never>?
    private var presenters = Set<UUID>()

    func appear(_ presenter: UUID) {
        presenters.insert(presenter)
    }

    func leave(_ presenter: UUID) {
        presenters.remove(presenter)
        if presenters.isEmpty { answer(false) }
    }

    func answer(_ approved: Bool) {
        question = nil
        let reply = waiting
        waiting = nil
        reply?.resume(returning: approved)
    }

    /// Nothing is tried again unless the server asked for this specific check and the person agreed on this screen.
    func request<Reply: Decodable & Sendable>(
        _ endpoint: Endpoint,
        as _: Reply.Type = Reply.self,
        beforeRetry: (@MainActor () async throws -> Bool)? = nil
    ) async throws -> Reply {
        let seen = CrewDayReports.shared.asked
        do {
            return try await APIClient.shared.request(endpoint, expectedSessionGeneration: seen.session)
        } catch {
            guard !presenters.isEmpty, waiting == nil, !Task.isCancelled, seen == CrewDayReports.shared.asked,
                  case .clientError(409, _) = error as? APIError, let raw = MoneyErrorBody.rawBody(of: error),
                  let ask = try? JSONDecoder().decode(Question.self, from: Data(raw.utf8)),
                  ask.field == "calendar_checked", !ask.error.isEmpty, !ask.tickText.isEmpty,
                  let body = endpoint.body, endpoint.bodyData == nil else { throw error }
            let agreed: Bool = await withTaskCancellationHandler {
                await withCheckedContinuation { reply in
                    waiting = reply
                    question = ask
                }
            } onCancel: {
                Task { @MainActor [weak self] in
                    if self?.question?.id == ask.id { self?.answer(false) }
                }
            }
            guard agreed, !Task.isCancelled, seen == CrewDayReports.shared.asked else { throw error }
            if let beforeRetry {
                guard try await beforeRetry(), !Task.isCancelled, seen == CrewDayReports.shared.asked, !presenters.isEmpty else {
                    throw error
                }
            }
            let checked = Endpoint(
                method: endpoint.method,
                path: endpoint.path,
                query: endpoint.query,
                body: Reviewed(original: body),
                headers: endpoint.headers,
                authenticated: endpoint.authenticated,
                cachePolicy: endpoint.cachePolicy,
                timeout: endpoint.timeout,
                requiresDPoP: endpoint.requiresDPoP,
                verifiesCredential: endpoint.verifiesCredential,
                reportsServerErrors: endpoint.reportsServerErrors,
                retries: false,
                namesDevice: endpoint.namesDevice,
                dispatchGuard: endpoint.dispatchGuard
            )
            return try await APIClient.shared.request(checked, expectedSessionGeneration: seen.session)
        }
    }

    private struct Reviewed: Encodable {
        let original: any Encodable & Sendable
        enum CodingKeys: String, CodingKey {
            case checked = "calendar_checked"
        }

        func encode(to encoder: any Encoder) throws {
            try original.encode(to: encoder)
            var flags = encoder.container(keyedBy: CodingKeys.self)
            try flags.encode(true, forKey: .checked)
        }
    }
}

extension View {
    func calendarReview(_ review: CrewDayCalendarReview, enabled: Bool = true) -> some View {
        modifier(CrewDayCalendarPresenter(review: review, enabled: enabled))
    }
}

private struct CrewDayCalendarPresenter: ViewModifier {
    let review: CrewDayCalendarReview
    let enabled: Bool
    @Environment(\.scenePhase) private var scenePhase
    @State private var id = UUID()

    func body(content: Content) -> some View {
        let pending = Binding<CrewDayCalendarReview.Question?>(
            get: { enabled ? review.question : nil },
            set: { if $0 == nil, enabled { review.answer(false) } }
        )
        content
            .onAppear { if enabled { review.appear(id) } }
            .onChange(of: enabled) { _, now in
                if now { review.appear(id) } else { review.leave(id) }
            }
            .onDisappear { review.leave(id) }
            // The calendars can change while Pantopus is away. An old tick never stands for them: the step is asked anew.
            .onChange(of: scenePhase) { _, phase in if phase == .background { review.answer(false) } }
            .sheet(item: pending) { question in
                CrewDayCalendarQuestion(question: question, review: review).id(question.id)
            }
    }
}

private struct CrewDayCalendarQuestion: View {
    let question: CrewDayCalendarReview.Question
    let review: CrewDayCalendarReview
    @State private var agreed = false

    private func cancel() {
        review.answer(false)
    }

    var body: some View {
        CrewDaySheet(title: "Check your calendar", holdsWork: agreed, onClose: cancel) {
            CrewDayWords(text: question.error)
            CrewDayChoice(title: question.tickText, isBox: true, isSentence: true, isOn: agreed) { agreed.toggle() }
                .accessibilityIdentifier("crewDay.calendar.checked")
        } dock: {
            PrimaryButton(title: "Continue", isEnabled: agreed) {
                if agreed, review.question?.id == question.id { review.answer(true) }
            }
        }
    }
}
