//
//  LiveCardEndpoints.swift
//  Pantopus
//
//  The live cards this phone shows (`backend/routes/notifications.js`, `backend/services/liveCards.js`). The phone is
//  known by its `X-Device-Id` header, which `APIClient` puts on every request.
//

import Foundation

public enum LiveCardEndpoints {
    /// `PUT /api/notifications/live-cards` — route `backend/routes/notifications.js:488`. This phone shows a card: the
    /// server keeps it in step from now on. Answers where things stand now.
    public static func follow(kind: LiveCardKind, subjectId: String, token: String) -> Endpoint {
        Endpoint(
            method: .put,
            path: "/api/notifications/live-cards",
            body: LiveCardBody(kind: kind, subjectId: subjectId, token: token, platform: "ios")
        )
    }

    /// `DELETE /api/notifications/live-cards` — route `backend/routes/notifications.js:503`. The card was swiped away.
    public static func forget(kind: LiveCardKind, subjectId: String) -> Endpoint {
        Endpoint(
            method: .delete,
            path: "/api/notifications/live-cards",
            body: LiveCardBody(kind: kind, subjectId: subjectId)
        )
    }
}
