//
//  ReinventedEndpoints.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 1 (CONTRACT 6): the routes only the new Pulse tab reads, under `/api/reinvented/`, and
//  only while `pulse_reinvented` is on for the person. Today's screens never send them.
//

import Foundation
import os

public enum ReinventedEndpoints {
    /// `GET /api/reinvented/list` (CONTRACT 6a): the Moments and posts by reach, chip and cursor, with the bands; by the
    /// map's box and with the posts without a place (CONTRACT 11) when asked. A box is asked for with `order=place`: in the
    /// whole list's order, by distance from the reader's place and then newest, with its bands (founder, 2026-12-21), not by
    /// distance from the middle of the map. An older server ignores that, and answers in its own order without bands.
    /// Route `backend/routes/reinvented.js:50` (list).
    static func list(
        reach: String,
        miles: Int?,
        chip: String,
        at point: (latitude: Double, longitude: Double)?,
        cursor: String?,
        circle: String? = nil,
        filters: [String: String]? = nil,
        box: ReinventedMapBox? = nil,
        noPlace: Bool = false,
        first: String? = nil
    ) -> Endpoint {
        var query = ["reach": reach, "limit": "20"]
        // The filters (CONTRACT 10a: kinds, when, from, state, since) instead of the chip; with none on, today's chip.
        if let filters { query.merge(filters) { _, new in new } } else { query["chip"] = chip }
        if let box {
            // What the map shows (CONTRACT 11a): the box is the reach, so no miles or circle go with it.
            query["order"] = "place"
            query["south"] = String(format: "%.5f", box.south)
            query["west"] = String(format: "%.5f", box.west)
            query["north"] = String(format: "%.5f", box.north)
            query["east"] = String(format: "%.5f", box.east)
        } else {
            // One of the person's circles inside Close circle (CONTRACT 8d): only its people who are in.
            if let circle { query["circle"] = circle }
            if let miles { query["miles"] = String(miles) }
        }
        if let point {
            query["latitude"] = String(format: "%.5f", point.latitude)
            query["longitude"] = String(format: "%.5f", point.longitude)
        }
        // Posts and Moments without a place, after the placed ones (CONTRACT 11b).
        if noPlace { query["no_place"] = "1" }
        // The reader's own new post or Moment, at the top wherever it is (founder, 2026-12-21).
        if let first { query["first"] = first }
        if let cursor { query["cursor"] = cursor }
        return Endpoint(method: .get, path: "/api/reinvented/list", query: query, cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `GET /api/reinvented/map` (CONTRACT 6b): rings, marks, tickets and kept Moments for a box and a time (`live`,
    /// `today`, `week`, `all`, `tonight`, `weekend`), with the filters (CONTRACT 10a: kinds, from, state, since) when any
    /// is on. Route `backend/routes/reinvented.js:71` (map).
    static func map(
        south: Double,
        west: Double,
        north: Double,
        east: Double,
        time: String,
        filters: [String: String]? = nil
    ) -> Endpoint {
        var query = [
            "south": String(format: "%.5f", south),
            "west": String(format: "%.5f", west),
            "north": String(format: "%.5f", north),
            "east": String(format: "%.5f", east),
            "time": time,
            // This build never frames its own pins, so it takes them far out too (the server holds them back from one
            // that does: `backend/routes/reinvented.js`, `framesItsOwnPins`).
            "far": "1"
        ]
        if let filters { query.merge(filters) { old, _ in old } }
        return Endpoint(method: .get, path: "/api/reinvented/map", query: query, cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `GET /api/reinvented/nearest` (2026-11-29): where the nearest things this reader's map would show are, within 25
    /// miles of their place, else 100; read once when Around me's first view is empty, with the map's time and filters.
    /// Route `backend/routes/reinvented.js:152` (nearest).
    static func nearest(
        at point: (latitude: Double, longitude: Double)?,
        time: String,
        filters: [String: String]?,
        widenTime: Bool = true
    ) -> Endpoint {
        var query = ["time": time]
        if widenTime, time == "live", filters == nil {
            query["widen_time"] = "1"
        }
        if let point {
            query["latitude"] = String(format: "%.5f", point.latitude)
            query["longitude"] = String(format: "%.5f", point.longitude)
        }
        if let filters { query.merge(filters) { old, _ in old } }
        return Endpoint(method: .get, path: "/api/reinvented/nearest", query: query, cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `GET /api/reinvented/kept/:id` (CONTRACT 11d): one kept Moment by its id, live or ended, as the map's `kept`
    /// carries it. For a Moment held only by its id that has ended: its own read (`GET /api/moments/:id`) answers 410
    /// once it ends, kept or not. Route `backend/routes/reinvented.js:602`.
    static func kept(id: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/reinvented/kept/\(id)")
    }

    /// `GET /api/reinvented/strip` (CONTRACT 6c): Alive right now. Route `backend/routes/reinvented.js:91` (strip).
    static func strip(at point: (latitude: Double, longitude: Double)?) -> Endpoint {
        var query: [String: String] = [:]
        if let point {
            query["latitude"] = String(format: "%.5f", point.latitude)
            query["longitude"] = String(format: "%.5f", point.longitude)
        }
        return Endpoint(method: .get, path: "/api/reinvented/strip", query: query, cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `GET /api/reinvented/explore` (CONTRACT 6f): "Today, elsewhere", then newest with variety. The point is the
    /// reader's own, to leave their town out. Route `backend/routes/reinvented.js:110` (explore).
    static func explore(at point: (latitude: Double, longitude: Double)?, cursor: String?) -> Endpoint {
        var query: [String: String] = [:]
        if let point {
            query["latitude"] = String(format: "%.5f", point.latitude)
            query["longitude"] = String(format: "%.5f", point.longitude)
        }
        if let cursor { query["cursor"] = cursor }
        return Endpoint(method: .get, path: "/api/reinvented/explore", query: query, cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `GET /api/reinvented/atlas` (CONTRACT 6e): My Atlas by date, newest first, 30 a page. Route
    /// `backend/routes/reinvented.js` (atlas).
    static func atlas(cursor: String?) -> Endpoint {
        var query = ["limit": "30"]
        if let cursor { query["cursor"] = cursor }
        return Endpoint(method: .get, path: "/api/reinvented/atlas", query: query, cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `GET /api/reinvented/atlas` with a box (CONTRACT 6e): every kept Moment in it, for the map.
    static func atlasBox(south: Double, west: Double, north: Double, east: Double) -> Endpoint {
        let query = [
            "south": String(format: "%.5f", south), "west": String(format: "%.5f", west),
            "north": String(format: "%.5f", north), "east": String(format: "%.5f", east)
        ]
        return Endpoint(method: .get, path: "/api/reinvented/atlas", query: query, cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `DELETE /api/reinvented/atlas/:id` (CONTRACT 6e): Delete for good. `204`; `409 MOMENT_HELD` while under review.
    static func deleteForGood(id: String) -> Endpoint {
        let id = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        return Endpoint(method: .delete, path: "/api/reinvented/atlas/\(id)")
    }
}

/// The proof that this reader opened a place relic where it was left: `POST /api/reinvented/seals/:id/open` answers
/// `open: { token, expires_at }` (route `backend/routes/reinvented.js`, seals/:id/open; `backend/services/pulse/sealOpen.js`).
/// Sent back as `X-Relic-Open` on requests to the new Pulse's and Moments' routes until it runs out (about half an
/// hour), it lets the reader answer what the relic holds and read its replies; the server stores nothing. One at a
/// time: the relic opened last. It is signed for one reader, so it proves nothing for another account.
enum RelicOpenProof {
    private static let held = OSAllocatedUnfairLock<(token: String, until: Date)?>(initialState: nil)

    static func keep(token: String, expiresAt: String) {
        guard let until = MomentTime.parse(expiresAt), until > Date() else { return clear() }
        held.withLock { $0 = (token, until) }
    }

    static func clear() {
        held.withLock { $0 = nil }
    }

    /// The header for a request to `path`, while a proof is held and good.
    static func headers(for path: String) -> [String: String] {
        guard path.hasPrefix("/api/reinvented") || path.hasPrefix("/api/moments") else { return [:] }
        return held.withLock { state in
            guard let kept = state else { return [:] }
            guard kept.until > Date() else {
                state = nil
                return [:]
            }
            return ["X-Relic-Open": kept.token]
        }
    }
}
