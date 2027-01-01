//
//  TogetherEndpoints.swift
//  Pantopus
//
//  The requests of "Pulse, reinvented" phase 3 ("together and back outside", CONTRACT 8), sent only while
//  `pulse_reinvented` is on for the person. Today's screens never send them; a person whose switch is off gets
//  `403 PULSE_REINVENTED_OFF`, and the app reads the switch again.
//

import Foundation

enum TogetherEndpoints {
    private static func path(_ momentId: String) -> String {
        "/api/reinvented/moments/\(momentId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? momentId)"
    }

    private static func encoded(_ id: String) -> String {
        id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
    }

    // MARK: - Replies people can see (CONTRACT 8a)

    /// `GET /api/reinvented/moments/:id/replies?cursor=`: the replies this reader may see, oldest first, 30 a page.
    /// Route `backend/routes/reinvented.js:449`.
    static func replies(momentId: String, cursor: String?) -> Endpoint {
        Endpoint(
            method: .get,
            path: "\(path(momentId))/replies",
            query: cursor.map { ["cursor": $0] } ?? [:],
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `POST /api/reinvented/moments/:id/replies` `{ text, acting_as_business_id? }` (1 to 500 characters). Route
    /// `backend/routes/reinvented.js:459`. `clientRequestId`: one id per tap of Send (a UUID), sent as
    /// `client_request_id`, so a send repeated after a lost answer isn't stored twice; nil leaves the key out.
    static func addReply(
        momentId: String,
        text: String,
        clientRequestId: String? = nil,
        actingAsBusinessId: String? = nil
    ) -> Endpoint {
        let body = TogetherTapBody(
            body: MomentReplyBody(text: text, actingAsBusinessId: actingAsBusinessId),
            clientRequestId: clientRequestId
        )
        return Endpoint(method: .post, path: "\(path(momentId))/replies", body: body)
    }

    /// `DELETE /api/reinvented/moments/:id/replies/:reply`: its writer, or the Moment's author. Route
    /// `backend/routes/reinvented.js:468`.
    static func removeReply(momentId: String, replyId: String) -> Endpoint {
        Endpoint(method: .delete, path: "\(path(momentId))/replies/\(encoded(replyId))")
    }

    /// `POST /api/reinvented/moments/:id/replies/:reply/report` `{ reason }`: Pulse's reply report. Route
    /// `backend/routes/reinvented.js:478`.
    static func reportReply(momentId: String, replyId: String, reason: String) -> Endpoint {
        Endpoint(method: .post, path: "\(path(momentId))/replies/\(encoded(replyId))/report", body: MomentReplyReportBody(reason: reason))
    }

    /// `POST /api/reinvented/moments/:id/replies-shown` `{ shown }`: the author shows the replies to everyone who sees
    /// the Moment, or hides them (they stay stored). Answers `{ moment }`. Route `backend/routes/reinvented.js:488`.
    static func repliesShown(momentId: String, shown: Bool) -> Endpoint {
        Endpoint(method: .post, path: "\(path(momentId))/replies-shown", body: MomentRepliesShownBody(shown: shown))
    }

    // MARK: - Pins on the photo (CONTRACT 8b)

    /// `GET /api/reinvented/moments/:id/pins`: every pin this reader may see on the picture. Route
    /// `backend/routes/reinvented.js:509`.
    static func pins(momentId: String) -> Endpoint {
        Endpoint(method: .get, path: "\(path(momentId))/pins", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /api/reinvented/moments/:id/pins` `{ kind: "reaction", x, y, signal }`: a reaction on a spot of the
    /// picture (shares of it, 0 to 1). Removing and reporting a pin are its reply's. Route
    /// `backend/routes/reinvented.js:518`. `clientRequestId`: one id per tap, as a reply's.
    static func dropReaction(momentId: String, x: Double, y: Double, signal: String, clientRequestId: String? = nil) -> Endpoint {
        let spot = (x: (x * 10000).rounded() / 10000, y: (y * 10000).rounded() / 10000)
        let body = TogetherTapBody(body: MomentPinReactionBody(x: spot.x, y: spot.y, signal: signal), clientRequestId: clientRequestId)
        return Endpoint(method: .post, path: "\(path(momentId))/pins", body: body)
    }
}

/// A reply's or a pin's body with the id of the tap that sent it (`client_request_id`, a UUID): the body's own keys as
/// they are, and the id beside them when there is one.
private struct TogetherTapBody<Body: Encodable & Sendable>: Encodable {
    let body: Body
    let clientRequestId: String?

    private enum CodingKeys: String, CodingKey {
        case clientRequestId = "client_request_id"
    }

    func encode(to encoder: any Encoder) throws {
        try body.encode(to: encoder)
        guard let clientRequestId else { return }
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(clientRequestId, forKey: .clientRequestId)
    }
}
