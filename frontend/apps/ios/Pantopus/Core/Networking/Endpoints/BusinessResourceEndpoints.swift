//
//  BusinessResourceEndpoints.swift
//  Pantopus
//
//  A business's rooms and equipment, and what a service needs of them — routes
//  in `backend/routes/scheduling.js`. Shapes in `BusinessResourceDTOs.swift`.
//

import Foundation

public enum BusinessResourceEndpoints {
    private static let base = "/api/scheduling/business-resources"

    /// `GET …/business-resources`: anyone on the business's team.
    public static func list(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: base, query: SchedulingOwner.business(id: businessId).queryItems)
    }

    /// `POST …/business-resources`, or `PUT …/:id` for one that exists (`catalog.edit`).
    public static func save(businessId: String, id: String?, body: BusinessResourceRequest) -> Endpoint {
        Endpoint(
            method: id == nil ? .post : .put,
            path: id.map { "\(base)/\(Endpoint.pathSegment($0))" } ?? base,
            body: OwnerScopedBody(owner: .business(id: businessId), payload: body)
        )
    }

    /// `DELETE …/business-resources/:id` (`catalog.edit`). Safe to repeat.
    public static func remove(businessId: String, id: String) -> Endpoint {
        Endpoint(
            method: .delete,
            path: "\(base)/\(Endpoint.pathSegment(id))",
            query: SchedulingOwner.business(id: businessId).queryItems
        )
    }

    /// `PUT /api/scheduling/event-types/:id/needs` (`catalog.edit`).
    public static func setNeeds(businessId: String, eventTypeId: String, needs: [ServiceNeedDTO]) -> Endpoint {
        Endpoint(
            method: .put,
            path: "/api/scheduling/event-types/\(Endpoint.pathSegment(eventTypeId))/needs",
            body: OwnerScopedBody(owner: .business(id: businessId), payload: ServiceNeedsRequest(needs: needs))
        )
    }
}
