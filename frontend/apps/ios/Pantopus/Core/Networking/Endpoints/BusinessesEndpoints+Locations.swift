//
//  BusinessesEndpoints+Locations.swift
//  Pantopus
//
//  A business's locations and their special (holiday) days. Weekly hours are in `BusinessesEndpoints`.
//

import Foundation

public extension BusinessesEndpoints {
    /// `POST /api/businesses/:businessId/locations` (`locations.manage`) — the address check runs on the server: 409
    /// `ADDRESS_CONFLICT`, 422 with a sentence. Route `backend/routes/businesses.js:1889`.
    static func addLocation(businessId: String, body: SaveBusinessLocationRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/locations", body: body)
    }

    /// `PATCH /api/businesses/:businessId/locations/:locationId` (`locations.edit`).
    /// Route `backend/routes/businesses.js:2111`.
    static func saveLocation(businessId: String, locationId: String, body: SaveBusinessLocationRequest) -> Endpoint {
        Endpoint(method: .patch, path: "/api/businesses/\(businessId)/locations/\(locationId)", body: body)
    }

    /// `DELETE /api/businesses/:businessId/locations/:locationId` (`locations.manage`) — the next one becomes the main
    /// one when the main one goes. Route `backend/routes/businesses.js:2282`.
    static func deleteLocation(businessId: String, locationId: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/businesses/\(businessId)/locations/\(locationId)")
    }

    /// `GET …/locations/:locationId/special-hours` (`hours.view`). Route `backend/routes/businesses.js:2541`.
    static func specialHours(businessId: String, locationId: String) -> Endpoint {
        Endpoint(method: .get, path: specialHoursPath(businessId, locationId))
    }

    /// `POST …/special-hours` (`hours.edit`) — one day, or each day to `end_date`; 409 `SPECIAL_HOURS_EXIST` names the
    /// days that already have hours. Route `backend/routes/businesses.js:2508`.
    static func addSpecialHours(businessId: String, locationId: String, body: SaveSpecialHoursRequest) -> Endpoint {
        Endpoint(method: .post, path: specialHoursPath(businessId, locationId), body: body)
    }

    /// `PATCH …/special-hours/:specialHoursId` (`hours.edit`). Route `backend/routes/businesses.js:2642`.
    static func saveSpecialHours(
        businessId: String,
        locationId: String,
        id: String,
        body: SaveSpecialHoursRequest
    ) -> Endpoint {
        Endpoint(method: .patch, path: "\(specialHoursPath(businessId, locationId))/\(id)", body: body)
    }

    /// `DELETE …/special-hours/:specialHoursId` (`hours.edit`). Route `backend/routes/businesses.js:2565`.
    static func deleteSpecialHours(businessId: String, locationId: String, id: String) -> Endpoint {
        Endpoint(method: .delete, path: "\(specialHoursPath(businessId, locationId))/\(id)")
    }

    private static func specialHoursPath(_ businessId: String, _ locationId: String) -> String {
        "/api/businesses/\(businessId)/locations/\(locationId)/special-hours"
    }
}
