//
//  DispatchEndpoints+Help.swift
//  Pantopus
//
//  Sub-Wave 2B (addendum `ta-core` 2B): "Ways I Can Help", asking people, the card hold on the `dispatch` rail, and
//  Crew Days. Route `backend/routes/dispatch.js`; every route answers 404 while `real_world_dispatch` is off for the
//  person, and the paid-help ones `422 NOT_AVAILABLE` while paid help is off.
//

import Foundation

public extension DispatchEndpoints {
    /// `GET /api/dispatch/helper-preferences` — the person's own "Ways I Can Help" (verified resident). Route
    /// `backend/routes/dispatch.js` (spec §5.3, addendum `ta-core` 2B.2).
    static func helperPreferences() -> Endpoint {
        Endpoint(method: .get, path: "/api/dispatch/helper-preferences", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `PUT /api/dispatch/helper-preferences` — any subset of the settings. Route `backend/routes/dispatch.js`
    /// (spec §5.3, addendum `ta-core` 2B.2).
    static func updateHelperPreferences(_ body: HelperPreferencesUpdate) -> Endpoint {
        Endpoint(method: .put, path: "/api/dispatch/helper-preferences", body: body, timeout: 30)
    }

    /// `POST /api/dispatch/:id/route` with 2B's keys: ask people privately (`favor`, `individual_paid`), or start or join
    /// a Crew Day. Paid help answers `pay` first: authorize the hold, then send the same body again. Route
    /// `backend/routes/dispatch.js` (addendum `ta-core` 2B.3, 2B.7).
    static func routePeople(id: String, body: DispatchPeopleRouteBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/dispatch/\(id)/route", body: body, timeout: 40)
    }

    /// `POST /api/dispatch/:id/pay` — the card hold this dispatch is waiting on from the caller, or none. Route
    /// `backend/routes/dispatch.js` (addendum `ta-core` 2B.6).
    static func pay(id: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/dispatch/\(id)/pay", body: DispatchActBody(), timeout: 40)
    }

    /// `POST /api/dispatch/:id/pay/confirm` — asks Stripe now (a late webhook) and moves the dispatch on. Route
    /// `backend/routes/dispatch.js` (addendum `ta-core` 2B.6).
    static func payConfirm(id: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/dispatch/\(id)/pay/confirm", body: DispatchActBody(), timeout: 40)
    }

    /// `POST /api/dispatch/:id/refund` — the helper (or a crew with `finance.manage`) gives the whole payment back before
    /// payout. Route `backend/routes/dispatch.js` (addendum `ta-core` 2B.9).
    static func refund(id: String, businessId: String?) -> Endpoint {
        Endpoint(method: .post, path: "/api/dispatch/\(id)/refund", body: DispatchActBody(businessId: businessId), timeout: 40)
    }

    /// `POST /api/dispatch/:id/approve { terms_digest }` — a moved Crew Day approved again (`changed → scheduled`).
    /// Route `backend/routes/dispatch.js` (addendum `ta-core` 2B.7).
    static func reapprove(id: String, body: DispatchReapproveBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/dispatch/\(id)/approve", body: body, timeout: 40)
    }

    /// `GET /api/dispatch/crew-days/:groupId?business_id=` — the crew's own day: its homes by area, never more. Route
    /// `backend/routes/dispatch.js` (addendum `ta-core` 2B.7).
    static func crewDay(groupId: String, businessId: String?) -> Endpoint {
        var query: [String: String] = [:]
        if let businessId { query["business_id"] = businessId }
        return Endpoint(method: .get, path: "/api/dispatch/crew-days/\(groupId)", query: query, cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /api/dispatch/crew-days/:groupId/reschedule` — the crew moves the day (weather); every home approves again.
    /// Route `backend/routes/dispatch.js` (addendum `ta-core` 2B.7).
    static func rescheduleCrewDay(groupId: String, body: CrewDayRescheduleBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/dispatch/crew-days/\(groupId)/reschedule", body: body, timeout: 40)
    }
}

extension DispatchFailure {
    /// 409 `PAYMENT_IN_PROGRESS` (addendum `ta-core` 2B.13): two payments for one request started at the same moment and
    /// the later one was let go; the same call again answers the one that stands.
    static func paymentInProgress(_ error: any Error) -> Bool {
        code(error) == "PAYMENT_IN_PROGRESS"
    }
}

extension APIClient {
    /// A dispatch call that can start a card payment (route, approve, pay): asked once more on `PAYMENT_IN_PROGRESS`.
    func dispatchPayCall<Response: Decodable>(_ endpoint: Endpoint) async throws -> Response {
        do {
            return try await request(endpoint)
        } catch let error where DispatchFailure.paymentInProgress(error) {
            return try await request(endpoint)
        }
    }
}
