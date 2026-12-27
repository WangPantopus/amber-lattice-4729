//
//  IdeasEndpoints.swift
//  Pantopus
//

import Foundation

public enum IdeasEndpoints {
    /// `POST /api/ideas` — one idea, or why there is none. A POST, so that a place is never in an address, and not one the
    /// app sends again by itself. Route `backend/routes/ideas.js`.
    public static func idea(_ request: IdeaRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/ideas", body: request)
    }
}
