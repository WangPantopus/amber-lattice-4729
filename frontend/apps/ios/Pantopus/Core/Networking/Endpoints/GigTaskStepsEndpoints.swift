//
//  GigTaskStepsEndpoints.swift
//  Pantopus
//
//  Steps on a task that has started: a problem with work marked done, and ending it by agreement.
//  Routes in backend/routes/gigs.js.
//

import Foundation

enum GigTaskStepsEndpoints {
    /// `POST /api/gigs/:gigId/problem`. Nothing is confirmed or charged by itself from then on.
    static func reportProblem(gigId: String, message: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/gigs/\(gigId)/problem", body: GigReportProblemBody(message: message))
    }

    /// `POST /api/gigs/:gigId/ending`. The other side answers within a day, or support decides.
    static func suggestEnding(gigId: String, reason: String, note: String?) -> Endpoint {
        Endpoint(method: .post, path: "/api/gigs/\(gigId)/ending", body: GigSuggestEndingBody(reason: reason, note: note))
    }

    /// `POST /api/gigs/:gigId/ending/answer`: agree, decline or withdraw.
    static func answerEnding(gigId: String, answer: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/gigs/\(gigId)/ending/answer", body: GigAnswerEndingBody(answer: answer))
    }
}
