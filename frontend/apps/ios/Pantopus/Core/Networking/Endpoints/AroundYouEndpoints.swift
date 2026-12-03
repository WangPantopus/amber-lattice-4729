//
//  AroundYouEndpoints.swift
//  Pantopus
//
//  Around you, Today's second half: one read per kind of place Today shows,
//  and the same three reads with `list` (and `before`) for a page of one of
//  its lists (a topic, "Talked about", the earlier stories under All).
//

import Foundation

public enum AroundYouEndpoints {
    /// `GET /api/homes/:id/around` — Around you for a Home (anyone who can
    /// read its Today, a claimant included). Route
    /// `backend/routes/placeIntelligence.js:118`.
    public static func home(id: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/homes/\(id)/around")
    }

    /// `GET /api/saved-places/:id/around` — Around you for a saved address.
    /// Route `backend/routes/savedPlaces.js:115`.
    public static func savedPlace(id: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/saved-places/\(id)/around")
    }

    /// `POST /api/saved-places/area/around` — Around you for the city around
    /// a point rounded to two decimal places (in the body, never the URL).
    /// Stores nothing. Route `backend/routes/savedPlaces.js:139`.
    public static func area(_ body: AreaTodayBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/saved-places/area/around", body: body)
    }

    /// `GET /api/homes/:id/around?list=&before=` — a page of one of a Home's Around you lists. Route
    /// `backend/routes/placeIntelligence.js:118`.
    public static func homeList(id: String, list: String, before: String?) -> Endpoint {
        Endpoint(method: .get, path: "/api/homes/\(id)/around", query: listQuery(list, before))
    }

    /// `GET /api/saved-places/:id/around?list=&before=` — a page of one of a saved address's lists. Route
    /// `backend/routes/savedPlaces.js:115`.
    public static func savedPlaceList(id: String, list: String, before: String?) -> Endpoint {
        Endpoint(method: .get, path: "/api/saved-places/\(id)/around", query: listQuery(list, before))
    }

    /// `POST /api/saved-places/area/around` with `list` (and `before`) in the body — a page of one of the lists
    /// for the city around a point. Stores nothing. Route `backend/routes/savedPlaces.js:139`.
    public static func areaList(_ body: AreaAroundListBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/saved-places/area/around", body: body)
    }

    /// `GET /api/around-you/stories/:key` — a story opened in the Story Reader: the story, its brief once written,
    /// its timeline and sources. `key` is the story's id, its post's id or its slug. `wait` holds the read up to 20 s
    /// while the brief is still being written. Route `backend/routes/aroundYou.js` (AYM contract §3.3).
    public static func story(key: String, wait: Bool = false) -> Endpoint {
        let encoded = key.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? key
        // The server holds a waiting read up to 20 s, the session's own limit: a waiting read gets 30.
        return Endpoint(
            method: .get,
            path: "/api/around-you/stories/\(encoded)",
            query: wait ? ["wait": "1"] : [:],
            timeout: wait ? 30 : nil
        )
    }

    /// `GET /api/around-you/stories/:postId` as a link's quick check: is this post an Around you story? One try within
    /// `seconds` (no retry), so an ordinary post's link is never held up; a 404 means it isn't. Route
    /// `backend/routes/aroundYou.js` (AYM contract §3.6).
    public static func storyCheck(postId: String, seconds: TimeInterval) -> Endpoint {
        let encoded = postId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? postId
        return Endpoint(method: .get, path: "/api/around-you/stories/\(encoded)", timeout: seconds, retries: false)
    }

    /// `GET /api/around-you/preferences` — the viewer's muted Around you topics. Route
    /// `backend/routes/aroundYou.js` (AYM contract §3.3).
    public static func preferences() -> Endpoint {
        Endpoint(method: .get, path: "/api/around-you/preferences")
    }

    /// `PUT /api/around-you/preferences` — mutes these topics (and unmutes the rest) in Around you and the Morning and
    /// Evening Briefings. Route `backend/routes/aroundYou.js` (AYM contract §3.3).
    public static func updatePreferences(mutedTopics: [String]) -> Endpoint {
        Endpoint(method: .put, path: "/api/around-you/preferences", body: AroundYouPreferencesBody(mutedTopics: mutedTopics))
    }

    /// `POST /api/around-you/sources/:storySourceId/feedback` — a story's source is not local, low quality or a broken
    /// link. Route `backend/routes/aroundYou.js` (AYM contract §3.3).
    public static func sourceFeedback(sourceId: String, reason: String) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/around-you/sources/\(sourceId)/feedback",
            body: AroundYouSourceFeedbackBody(reason: reason)
        )
    }

    private static func listQuery(_ list: String, _ before: String?) -> [String: String] {
        var query = ["list": list]
        if let before, !before.isEmpty { query["before"] = before }
        return query
    }
}
