//
//  DispatchEndpoints.swift
//  Pantopus
//
//  "What do you need?" (Track A, Real-World Dispatch Stage 2): `/api/dispatch/*`, spec §5 (frozen wire contract)
//  plus the Wave 2 contract addendum. Route `backend/routes/dispatch.js`. Every route answers 404 while
//  `real_world_dispatch` is off for the person, and every answer is `Cache-Control: private, no-store`, so nothing is
//  kept in the URL cache either.
//

import Foundation

public enum DispatchEndpoints {
    /// `POST /api/dispatch/draft` — words (and photos) into a draft the person checks before anything is sent. The
    /// same `client_request_id` is the same draft. Route `backend/routes/dispatch.js` (spec §5.1).
    public static func draft(_ body: DispatchDraftBody) -> Endpoint {
        // The model may enrich the draft; the server answers within its own budget, with a classifier fallback.
        Endpoint(method: .post, path: "/api/dispatch/draft", body: body, timeout: 30)
    }

    /// `POST /api/dispatch/:id/route` — sends the draft privately to the businesses the person approved. Nothing is
    /// sent before this. Route `backend/routes/dispatch.js` (spec §5.1).
    public static func route(id: String, body: DispatchRouteBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/dispatch/\(id)/route", body: body, timeout: 30)
    }

    /// `GET /api/dispatch/mine?status=active|closed&cursor=` — the person's requests; declined invites never appear.
    /// Route `backend/routes/dispatch.js` (spec §5.1).
    public static func mine(status: String = "active", cursor: String? = nil) -> Endpoint {
        var query = ["status": status]
        if let cursor { query["cursor"] = cursor }
        return Endpoint(method: .get, path: "/api/dispatch/mine", query: query, cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `GET /api/dispatch/:id?business_id=` — one dispatch for the caller's role: the requester, or the business invited,
    /// released or doing it (one screen for a business's invite and its job). While `drafting` it answers the whole draft
    /// again. Route `backend/routes/dispatch.js` (spec §5.1, addendum `ta-core` D.4, D.14).
    public static func dispatch(id: String, businessId: String? = nil) -> Endpoint {
        var query: [String: String] = [:]
        if let businessId { query["business_id"] = businessId }
        return Endpoint(method: .get, path: "/api/dispatch/\(id)", query: query, cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /api/dispatch/:id/approve` — picks one quote at the terms shown (409 `TERMS_CHANGED` when they moved;
    /// 503 `ACCESS_KEY_MISSING` when an access note can't be sealed now). Answers `{ dispatch, pay }`. Route
    /// `backend/routes/dispatch.js` (spec §5.1, D2-INV-5, addendum `ta-core` D.5).
    public static func approve(id: String, body: DispatchApproveBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/dispatch/\(id)/approve", body: body, timeout: 40)
    }

    /// `POST /api/dispatch/:id/access` — sets or replaces how to get in while scheduled. Route
    /// `backend/routes/dispatch.js` (addendum `ta-core` D.6).
    public static func access(id: String, body: DispatchAccessBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/dispatch/\(id)/access", body: body, timeout: 30)
    }

    /// `POST /api/dispatch/:id/confirm` — "Confirm complete": the job is recorded on the home. Moves no money in 2A.
    /// Route `backend/routes/dispatch.js` (spec §5.1, addendum `ta-core` D.8).
    public static func confirm(id: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/dispatch/\(id)/confirm", body: DispatchActBody(), timeout: 30)
    }

    /// `GET /api/dispatch/:id/home-save` — what "Save to my home" would keep of a finished job, and how many can read it.
    /// Route `backend/routes/dispatch.js`.
    static func homeSave(id: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/dispatch/\(id)/home-save", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /api/dispatch/:id/home-save` — saves what was read, once. Route `backend/routes/dispatch.js`.
    static func saveToHome(id: String, body: FinishedJobSaveBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/dispatch/\(id)/home-save", body: body, timeout: 30)
    }

    /// `POST /api/dispatch/:id/attention` — "Something's wrong": the Pantopus team is told and what can be held is
    /// held. Route `backend/routes/dispatch.js` (spec §5.1, addendum `ta-core` D.9, N).
    public static func attention(id: String, businessId: String?) -> Endpoint {
        Endpoint(method: .post, path: "/api/dispatch/\(id)/attention", body: DispatchActBody(businessId: businessId), timeout: 30)
    }

    /// `POST /api/dispatch/:id/cancel` — calls it off (409 `DEPOSIT_PAID` for a requester whose deposit is paid).
    /// Route `backend/routes/dispatch.js` (spec §5.1, addendum `ta-core` D.10).
    public static func cancel(id: String, businessId: String?, reason: DispatchCancelReason? = nil) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/dispatch/\(id)/cancel",
            body: DispatchActBody(businessId: businessId, reason: reason?.rawValue),
            timeout: 40
        )
    }

    // MARK: - A business's private invites and jobs

    /// `GET /api/dispatch/invites/mine?business_id=` — the business's open invites (`sent`, `quoted`; `quotes.manage`).
    /// Route `backend/routes/dispatch.js` (spec §5.2, addendum `ta-core` D.11).
    public static func invites(businessId: String?, cursor: String? = nil) -> Endpoint {
        var query: [String: String] = [:]
        if let businessId { query["business_id"] = businessId }
        if let cursor { query["cursor"] = cursor }
        return Endpoint(method: .get, path: "/api/dispatch/invites/mine", query: query, cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `GET /api/dispatch/jobs/mine?business_id=&status=active` — the jobs this business was chosen for. Route
    /// `backend/routes/dispatch.js` (addendum `ta-core` D.13).
    public static func jobs(businessId: String?, status: String = "active", cursor: String? = nil) -> Endpoint {
        var query = ["status": status]
        if let businessId { query["business_id"] = businessId }
        if let cursor { query["cursor"] = cursor }
        return Endpoint(method: .get, path: "/api/dispatch/jobs/mine", query: query, cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /api/dispatch/invites/:inviteId/preview` — what the invited business would get for a price, priced by Wave
    /// C's rule for the real requester, who is not named. Nothing is written. Route `backend/routes/dispatch.js:221`
    /// (addendum `ta-core` 2A.Q).
    public static func invitePreview(inviteId: String, body: DispatchInvitePreviewBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/dispatch/invites/\(inviteId)/preview", body: body)
    }

    /// `POST /api/dispatch/invites/:inviteId/respond` — decline (one tap, private) or quote (a real Wave C quote to the
    /// requester). Route `backend/routes/dispatch.js` (spec §5.2, addendum `ta-core` D.12).
    public static func respond(inviteId: String, body: DispatchRespondBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/dispatch/invites/\(inviteId)/respond", body: body, timeout: 40)
    }

    /// `POST /api/dispatch/:id/status` — the business doing the job: "On my way", then "Done" with proof. Route
    /// `backend/routes/dispatch.js` (spec §5.2, addendum `ta-core` D.7).
    public static func status(id: String, body: DispatchStatusBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/dispatch/\(id)/status", body: body, timeout: 30)
    }
}

/// How a dispatch call went wrong, in words the person can act on (addendum `ta-core` E).
enum DispatchFailure {
    /// The server's machine code (`TERMS_CHANGED`, …), when the body kept one.
    static func code(_ error: any Error) -> String? {
        MoneyErrorBody.from(error)?.code
    }

    /// 404: off for this person, gone, or not theirs.
    static func isOff(_ error: any Error) -> Bool {
        if case .notFound? = error as? APIError { return true }
        return false
    }

    /// 403 for someone with no verified home yet: the server's sentence asks them to verify it (its machine code doesn't
    /// reach the app, and the other refusals are about age or what they may do).
    static func needsHome(_ error: any Error) -> Bool {
        guard case let .forbidden(message)? = error as? APIError, let message else { return false }
        return message.localizedCaseInsensitiveContains("verify your home")
    }

    /// 409 `TERMS_CHANGED`: the business changed its quote since it was shown.
    static func termsChanged(_ error: any Error) -> Bool {
        code(error) == "TERMS_CHANGED"
    }

    /// 503 `ACCESS_KEY_MISSING`: an access note can't be sealed right now; without one the approval goes through.
    static func accessUnavailable(_ error: any Error) -> Bool {
        code(error) == "ACCESS_KEY_MISSING"
    }

    /// The dispatch as it now is, riding on a `409` when it moved on under the caller.
    static func dispatch(in error: any Error) -> DispatchDTO? {
        guard let raw = MoneyErrorBody.rawBody(of: error), let data = raw.data(using: .utf8) else { return nil }
        return (try? JSONDecoder().decode(DispatchEnvelope.self, from: data))?.dispatch
    }

    /// `room_id` on a refusal (`DEPOSIT_PAID`): the conversation with the business.
    static func roomId(in error: any Error) -> String? {
        guard let raw = MoneyErrorBody.rawBody(of: error), let data = raw.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return (json["room_id"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    }

    static func message(_ error: any Error, fallback: String) -> String {
        MoneyErrorBody.message(for: error, fallback: fallback)
    }
}
