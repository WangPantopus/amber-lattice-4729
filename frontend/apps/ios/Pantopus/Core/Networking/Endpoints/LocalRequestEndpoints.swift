//
//  LocalRequestEndpoints.swift
//  Pantopus
//
//  Local requests: a business chooses kinds of work and an area, and a few new public tasks a day are shown to it to
//  quote. Route file `backend/routes/localRequests.js`; shapes in `LocalRequestDTOs.swift`. Everything answers 404 while
//  the switch `business_task_leads` is off for the signed-in person, and 403 for a team member who may not send quotes.
//

import Foundation

public enum LocalRequestEndpoints {
    /// The switch's name (`FeatureFlag.name`).
    public static let flagName = "business_task_leads"

    private static func path(_ businessId: String, _ rest: String = "") -> String {
        "/api/businesses/\(businessId)/local-requests\(rest)"
    }

    /// `GET …/local-requests`: what the business chose, and what it can choose.
    public static func settings(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: path(businessId), cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `PUT …/local-requests`: the whole choice, on or off.
    public static func save(businessId: String, body: SaveLocalRequestSettings) -> Endpoint {
        Endpoint(method: .put, path: path(businessId), body: body)
    }

    /// `POST …/local-requests/pause`.
    public static func pause(businessId: String, body: PauseLocalRequests) -> Endpoint {
        Endpoint(method: .post, path: path(businessId, "/pause"), body: body)
    }

    /// `GET …/local-requests/open`: the tasks shown to the business that it can still answer, newest first.
    public static func open(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: path(businessId, "/open"), cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST …/local-requests/:gigId/quote/preview`: priced for whoever posted it, on the server.
    public static func quotePreview(businessId: String, taskId: String, body: BusinessQuotePreviewRequest) -> Endpoint {
        Endpoint(method: .post, path: path(businessId, "/\(taskId)/quote/preview"), body: body)
    }

    /// `POST …/local-requests/:gigId/quote`. One quote for a business and a task: sent again after a lost answer, it is
    /// the same one.
    public static func quote(businessId: String, taskId: String, body: LocalRequestQuote) -> Endpoint {
        Endpoint(method: .post, path: path(businessId, "/\(taskId)/quote"), body: body)
    }

    /// `POST …/local-requests/:gigId/pass`: off the business's list. Nobody is told.
    public static func pass(businessId: String, taskId: String, body: PassLocalRequest) -> Endpoint {
        Endpoint(method: .post, path: path(businessId, "/\(taskId)/pass"), body: body)
    }
}
