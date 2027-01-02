//
//  GigTaskStepsEndpoints.swift
//  Pantopus
//
//  Steps on a task that somebody has taken: a new time before the start, a problem with work marked done, and ending it by
//  agreement.
//  Routes in backend/routes/gigs.js.
//

import Foundation

enum GigTaskStepsEndpoints {
    /// `POST /api/gigs/:gigId/booking-seen`: "I booked Alex for you" stood on the poster's screen. Twice changes nothing.
    static func bookingSeen(gigId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/gigs/\(gigId)/booking-seen")
    }

    /// `POST /api/gigs/:gigId/new-time`. The old time stands until the helper says yes.
    static func suggestNewTime(gigId: String, start: String, note: String?) -> Endpoint {
        Endpoint(method: .post, path: "/api/gigs/\(gigId)/new-time", body: GigSuggestNewTimeBody(start: start, note: note))
    }

    /// `POST /api/gigs/:gigId/new-time/:id/answer`: yes, no or withdraw.
    static func answerNewTime(gigId: String, id: String, answer: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/gigs/\(gigId)/new-time/\(id)/answer", body: GigAnswerEndingBody(answer: answer))
    }

    /// `POST /api/gigs/:gigId/problem`. Nothing is confirmed or charged by itself from then on.
    static func reportProblem(gigId: String, message: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/gigs/\(gigId)/problem", body: GigReportProblemBody(message: message))
    }

    /// `POST /api/gigs/:gigId/problem/case`. A support case, for either side. The same `requestId` again is the same case.
    static func openCase(gigId: String, message: String, leg: String?, requestId: String) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/gigs/\(gigId)/problem/case",
            body: GigOpenCaseBody(message: message, leg: leg, requestId: requestId)
        )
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
