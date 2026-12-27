import Foundation

enum GigStopEndpoints {
    /// Reads the current local task/payment terms without starting a provider action. `reason`: one that changes the late fee has terms of
    /// its own. Route `backend/routes/gigs.js:1121`.
    static func preview(gig: String, action: GigStopAction, reason: GigStopReason? = nil) -> Endpoint {
        var query = ["action": action.rawValue]
        query["reason"] = reason?.rawValue
        return Endpoint(
            method: .get,
            path: "/api/gigs/\(gig)/stop-preview",
            query: query,
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    static func status(gig: String, request: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/gigs/\(gig)/stop-requests/\(request)", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    static func submit(gig: String, command: GigStopCommand) -> Endpoint {
        Endpoint(method: .post, path: "/api/gigs/\(gig)/stop-requests", body: command)
    }
}
