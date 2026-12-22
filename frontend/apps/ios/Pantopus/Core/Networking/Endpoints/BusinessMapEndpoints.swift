//
//  BusinessMapEndpoints.swift
//  Pantopus
//
//  The business map (build contract `docs/product/business-discovery-map/CONTRACT.md` §5 to §8), on
//  `backend/routes/businessDiscovery.js` and `backend/routes/businessClaim.js`, mounted at `/api/businesses`. While the
//  switch `business_map` is off for the caller the listing routes answer 404 and `listings=1` is ignored.
//

import Foundation

public enum BusinessMapEndpoints {
    /// The chips that are filters, not groups (contract §3).
    public struct Filters: Equatable, Sendable {
        public var groups: [String] = []
        public var openNow = false
        public var onPantopus = false
        public var verified = false

        public init() {}

        public var isEmpty: Bool {
            groups.isEmpty && !openNow && !onPantopus && !verified
        }

        fileprivate func apply(to query: inout [String: String]) {
            if !groups.isEmpty { query["groups"] = groups.joined(separator: ",") }
            if openNow { query["open_now"] = "true" }
            if onPantopus { query["on_pantopus"] = "true" }
            if verified { query["verified"] = "true" }
        }
    }

    /// `GET /api/businesses/map?south=&west=&north=&east=&listings=1&zoom=` — the Pantopus businesses in view
    /// (`markers`, as today) and, for the box and zoom, the listings as pins, count cells, or "zoom in"
    /// (`listings_mode`). `zoom` is Leaflet's scale. Route `backend/routes/businessDiscovery.js` (`/map`).
    public static func map(
        south: Double,
        west: Double,
        north: Double,
        east: Double,
        zoom: Double,
        filters: Filters = Filters()
    ) -> Endpoint {
        var query = [
            "south": String(format: "%.5f", south),
            "west": String(format: "%.5f", west),
            "north": String(format: "%.5f", north),
            "east": String(format: "%.5f", east),
            "zoom": String(format: "%.2f", zoom),
            "listings": "1"
        ]
        filters.apply(to: &query)
        // Signed in when it can be, so the server can read the switch for the caller (it is public today).
        return Endpoint(method: .get, path: "/api/businesses/map", query: query)
    }

    /// Where a listing is, sent with its id: the server looks a storefront it reads as it answers (an `osm:` id) up by
    /// place, and finds it at once with this.
    public struct ListingPoint: Equatable, Sendable {
        public let lat: Double
        public let lng: Double

        public init(lat: Double, lng: Double) {
            self.lat = lat
            self.lng = lng
        }

        fileprivate var query: [String: String] {
            ["lat": String(format: "%.5f", lat), "lng": String(format: "%.5f", lng)]
        }
    }

    /// `GET /api/businesses/listings/:id?lat=&lng=` — one listing's card (signed in; 404 while the switch is off, for an
    /// unknown id and for any row the map never answers). Route `backend/routes/businessDiscovery.js` (`/listings/:id`).
    public static func listing(id: String, at point: ListingPoint? = nil) -> Endpoint {
        Endpoint(method: .get, path: "/api/businesses/listings/\(pathSafe(id))", query: point?.query ?? [:])
    }

    /// `GET /api/businesses/suggest?q=&lat=&lng=` — fast instant typeahead across Pantopus businesses,
    /// catalog listings, OSM fallback, categories, and optional addresses.
    /// Route `backend/routes/businessDiscovery.js` (`/suggest`).
    public static func suggest(
        q: String,
        lat: Double? = nil,
        lng: Double? = nil,
        south: Double? = nil,
        west: Double? = nil,
        north: Double? = nil,
        east: Double? = nil,
        filters: Filters = Filters(),
        includeAddresses: Bool = false,
        limit: Int = 10
    ) -> Endpoint {
        var query: [String: String] = [
            "q": q,
            "limit": String(limit)
        ]
        if let lat, let lng {
            query["lat"] = String(format: "%.5f", lat)
            query["lng"] = String(format: "%.5f", lng)
        }
        if let south, let west, let north, let east {
            query["south"] = String(format: "%.5f", south)
            query["west"] = String(format: "%.5f", west)
            query["north"] = String(format: "%.5f", north)
            query["east"] = String(format: "%.5f", east)
        }
        if includeAddresses { query["include_addresses"] = "1" }
        filters.apply(to: &query)
        return Endpoint(method: .get, path: "/api/businesses/suggest", query: query)
    }

    /// `GET /api/businesses/search?listings=1&south=&west=&north=&east=` — the list: Pantopus businesses in `results`,
    /// then the listings the box holds, nearest first, or those matching `q` (a name or a kind). Route
    /// `backend/routes/businessDiscovery.js` (`/search`).
    public static func search(
        q: String? = nil,
        south: Double,
        west: Double,
        north: Double,
        east: Double,
        filters: Filters = Filters(),
        page: Int = 1
    ) -> Endpoint {
        var query = [
            "listings": "1",
            "south": String(format: "%.5f", south),
            "west": String(format: "%.5f", west),
            "north": String(format: "%.5f", north),
            "east": String(format: "%.5f", east),
            // No centre: the server measures from the box's middle and searches as far as its corners.
            "page": String(page),
            "listings_page": String(page),
            "page_size": "20"
        ]
        if let q, !q.isEmpty { query["q"] = q }
        filters.apply(to: &query)
        return Endpoint(method: .get, path: "/api/businesses/search", query: query)
    }

    /// `POST /api/businesses/listings/:id/reports?lat=&lng=` with `{ kind, note }` — 201, or 200 when this person's open
    /// report of that kind already exists. Route `backend/routes/businessDiscovery.js` (`/listings/:id/reports`).
    public static func report(id: String, kind: String, note: String?, at point: ListingPoint? = nil) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/businesses/listings/\(pathSafe(id))/reports",
            query: point?.query ?? [:],
            body: BusinessListingReportBody(kind: kind, note: note)
        )
    }

    /// `POST /api/businesses/listings/submissions` — neighbor suggestion for a missing commercial storefront (Step 6a).
    public static func submitMissingBusiness(_ body: BusinessListingSubmissionBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/listings/submissions", body: body)
    }

    /// `GET /api/businesses/find?candidate=cat:<id>` — Find's own answer holding exactly that candidate (or none), for
    /// a claim opened from the map's card. Route `backend/routes/businessClaim.js` (`/find`).
    public static func findCandidate(_ candidateId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/businesses/find", query: ["candidate": candidateId])
    }

    /// `GET /api/businesses/owner-prompt` — Wave 4 sole-proprietor prompt eligibility (Step 6b).
    public static func ownerPrompt() -> Endpoint {
        Endpoint(method: .get, path: "/api/businesses/owner-prompt")
    }

    private static func pathSafe(_ id: String) -> String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_.:"))
        return id.addingPercentEncoding(withAllowedCharacters: allowed) ?? id
    }
}

/// `GET /api/businesses/owner-prompt` response (Wave 4 sole-proprietor prompts, Step 6b).
public struct BusinessOwnerPromptResponse: Decodable, Sendable, Hashable {
    public let hasBusiness: Bool
    public let receivedPersonPayments: Int
    public let completedGigsAsWorker: Int
    public let showGigPrompt: Bool
    public let showWalletPrompt: Bool

    private enum CodingKeys: String, CodingKey {
        case hasBusiness = "has_business"
        case receivedPersonPayments = "received_person_payments"
        case completedGigsAsWorker = "completed_gigs_as_worker"
        case showGigPrompt = "show_gig_prompt"
        case showWalletPrompt = "show_wallet_prompt"
    }
}
