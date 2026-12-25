//
//  CallsEndpoints.swift
//  Pantopus
//
//  Voice calls between two people. Route `backend/routes/calls.js`.
//

import Foundation

public enum CallsEndpoints {
    private struct StartBody: Encodable {
        let userId: String
        let endpointId: String

        enum CodingKeys: String, CodingKey {
            case userId = "user_id"
            case endpointId = "endpoint_id"
        }
    }

    private struct EndpointBody: Encodable {
        let endpointId: String
        var failed: Bool?

        enum CodingKeys: String, CodingKey {
            case failed
            case endpointId = "endpoint_id"
        }
    }

    /// `GET /api/calls/availability?user_id=`: whether a one-to-one chat offers the phone button. Route `backend/routes/calls.js:62`.
    public static func availability(userId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/calls/availability", query: ["user_id": userId])
    }

    /// `POST /api/calls`: call someone. Route `backend/routes/calls.js:78`.
    public static func start(userId: String, endpointId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/calls", body: StartBody(userId: userId, endpointId: endpointId))
    }

    /// `GET /api/calls/:id`: how a call stands. Route `backend/routes/calls.js:82`.
    public static func call(id: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/calls/\(id)", timeout: 8)
    }

    /// `POST /api/calls/:id/answer`. Route `backend/routes/calls.js:84`.
    public static func answer(id: String, endpointId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/calls/\(id)/answer", body: EndpointBody(endpointId: endpointId), timeout: 10)
    }

    /// `POST /api/calls/:id/end`: cancel, decline or hang up. `failed`: the two devices never connected. Route
    /// `backend/routes/calls.js:88`.
    public static func end(id: String, endpointId: String, failed: Bool) -> Endpoint {
        Endpoint(method: .post, path: "/api/calls/\(id)/end", body: EndpointBody(endpointId: endpointId, failed: failed), timeout: 8)
    }

    /// `PUT /api/calls/device`: this iPhone can take calls, at its PushKit token. Route `backend/routes/calls.js:67`.
    public static func registerDevice(token: String) -> Endpoint {
        Endpoint(method: .put, path: "/api/calls/device", body: ["platform": "ios", "token": token])
    }
}
