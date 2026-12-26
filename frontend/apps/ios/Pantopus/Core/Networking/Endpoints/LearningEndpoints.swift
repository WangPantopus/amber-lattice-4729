//
//  LearningEndpoints.swift
//  Pantopus
//
//  Learning without more authority (`docs/product/deal-agent/10-learning-contract.md`), behind `deal_learning`. With the switch
//  off each of these answers 404 (`LEARNING_OFF`); forgetting always works. Routes `backend/routes/dealLearning.js` and
//  `backend/routes/ai.js`.
//

import Foundation

public enum LearningEndpoints {
    private struct SourceBody: Encodable {
        let on: Bool
    }

    private struct ThingBody: Encodable {
        let id: String
    }

    private struct SuggestionBody: Encodable {
        let id: String
        let seen: String
        let answer: LearningSuggestion.Answer
    }

    private struct AgainBody: Encodable {
        let type: String
        let id: String
        let answer: LearningAgain.Answer
        let reasons: [String]
    }

    private struct ValueBody: Encodable {
        let value: String
    }

    private static let base = "/api/ai/learning"

    /// Days are said by the clock at home; the phone's own is for someone whose home isn't known.
    private static var zone: [String: String] {
        ["device_time_zone": TimeZone.current.identifier]
    }

    /// `GET /api/ai/learning` — what may be read, a suggestion, what is remembered and what was declined.
    public static func page() -> Endpoint {
        Endpoint(method: .get, path: base, query: zone)
    }

    /// `PUT /api/ai/learning/sources/:id` — one source on or off; answers the page, with what that changed.
    public static func turn(source id: String, on: Bool) -> Endpoint {
        Endpoint(method: .put, path: "\(base)/sources/\(id)", body: SourceBody(on: on))
    }

    /// `POST /api/ai/learning/ask-again` — something declined may be suggested again.
    public static func askAgain(about id: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/ask-again", body: ThingBody(id: id))
    }

    /// `POST /api/ai/learning/suggestion` — Remember, Just this time or No thanks, to exactly what was read (`seen`).
    public static func answer(_ suggestion: LearningSuggestion, _ answer: LearningSuggestion.Answer) -> Endpoint {
        Endpoint(
            method: .post,
            path: "\(base)/suggestion",
            body: SuggestionBody(id: suggestion.id, seen: suggestion.seen, answer: answer)
        )
    }

    /// `POST /api/ai/learning/again` — an answer about one finished thing, with its reasons. Answers the question as it stands.
    public static func again(_ question: LearningAgain, answer: LearningAgain.Answer, reasons: [String]) -> Endpoint {
        Endpoint(
            method: .post,
            path: "\(base)/again",
            body: AgainBody(type: question.type, id: question.id, answer: answer, reasons: reasons)
        )
    }

    /// `DELETE /api/ai/learning/again` — takes that answer back (`204`).
    public static func takeBack(_ question: LearningAgain) -> Endpoint {
        Endpoint(method: .delete, path: "\(base)/again", query: ["type": question.type, "id": question.id])
    }

    /// `GET /api/ai/learning/preferences/:id` — one remembered preference.
    public static func preference(id: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base)/preferences/\(id)", query: zone)
    }

    /// `PATCH /api/ai/learning/preferences/:id` — another answer to the same question; answers the page with what it touched.
    public static func change(preference id: String, value: String) -> Endpoint {
        Endpoint(method: .patch, path: "\(base)/preferences/\(id)", body: ValueBody(value: value))
    }

    /// `POST /api/ai/learning/preferences/:id/keep` — "Keep using it", whatever its source says.
    public static func keep(preference id: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/preferences/\(id)/keep")
    }

    /// `DELETE /api/ai/memory/:id?touched=true` — forgets it, and answers what that changed.
    public static func forget(memoryId id: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/ai/memory/\(id)", query: ["touched": "true"])
    }

    /// `DELETE /api/ai/memory?touched=true` — everything, the same way.
    public static func forgetEverything() -> Endpoint {
        Endpoint(method: .delete, path: "/api/ai/memory", query: ["touched": "true"])
    }

    /// `GET /api/ai/memory?opens=preference` — the list, with preferences as what they are instead of as plain facts.
    public static func memory() -> Endpoint {
        Endpoint(method: .get, path: "/api/ai/memory", query: ["opens": "preference"])
    }
}
