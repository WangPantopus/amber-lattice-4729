//
//  ProfilePageEndpoints.swift
//  Pantopus
//
//  The profile with sources (`~/pantopus-profile-sources/SPEC.md` §3, CONTRACT.md v1): the server composes a
//  person's page for the viewer and the app draws its blocks. Behind the backend's `PROFILE_SOURCES` and the app's
//  `profile_sources` launch key. Routes in `backend/routes/profilePage.js`.
//

import Foundation

public enum ProfilePageEndpoints {
    /// `GET /api/profile-page/id/:id` (an account id) or `GET /api/profile-page/:username` — the page as this viewer
    /// sees it. `previewAs` (`link`, `member`, `connection`) is the owner's Preview as. 404 `PROFILE_SOURCES_OFF` while
    /// the server's switch is off.
    public static func page(identifier: String, previewAs: String? = nil) -> Endpoint {
        Endpoint(
            method: .get,
            path: base(identifier),
            query: previewAs.map { ["as": $0] } ?? [:],
            cachePolicy: .reloadIgnoringLocalCacheData,
            // Never wait on a slow page (SPEC 4.13): past this, the profile draws today's screen instead.
            timeout: 6
        )
    }

    /// `GET …/month/:month` (`YYYY-MM`) — one month of the rings, opened (board 13).
    public static func month(identifier: String, month: String, previewAs: String? = nil) -> Endpoint {
        Endpoint(
            method: .get,
            path: "\(base(identifier))/month/\(Endpoint.pathSegment(month))",
            query: previewAs.map { ["as": $0] } ?? [:],
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `GET …/piece/:pieceId` — one piece, opened.
    /// `GET …/circle` — the whole work circle this viewer may see (P2.6).
    public static func circle(identifier: String, previewAs: String? = nil) -> Endpoint {
        Endpoint(
            method: .get,
            path: "\(base(identifier))/circle",
            query: previewAs.map { ["as": $0] } ?? [:],
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `GET …/circle/:userId` — the pieces the two share that this viewer may open.
    public static func circlePieces(identifier: String, userId: String, previewAs: String? = nil) -> Endpoint {
        Endpoint(
            method: .get,
            path: "\(base(identifier))/circle/\(Endpoint.pathSegment(userId))",
            query: previewAs.map { ["as": $0] } ?? [:],
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    public static func piece(identifier: String, pieceId: String, previewAs: String? = nil) -> Endpoint {
        Endpoint(
            method: .get,
            path: "\(base(identifier))/piece/\(Endpoint.pathSegment(pieceId))",
            query: previewAs.map { ["as": $0] } ?? [:],
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// An account id reads `/id/:id`; anything else is a username.
    private static func base(_ identifier: String) -> String {
        if UserSocialEndpoints.isUUID(identifier) {
            return "/api/profile-page/id/\(Endpoint.pathSegment(identifier))"
        }
        return "/api/profile-page/\(Endpoint.pathSegment(UserSocialEndpoints.normalizeHandle(identifier)))"
    }

    /// `GET /api/profile-page/me/share` — the owner's parts, and what a visitor would see.
    public static var share: Endpoint {
        Endpoint(method: .get, path: "/api/profile-page/me/share", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `PUT /api/profile-page/me/share` — saves the parts of the main link (each one of the part's `choices`:
    /// `connections`, a distance from `nearby` to `world`, or `anyone`; `members` reads as `world`) and whether search
    /// engines may list the page. Answers like `share`. Route backend/routes/profilePage.js, `putShare` in
    /// backend/services/profilePage/index.js; the rules are `applyShareChange` in backend/services/profilePage/parts.js.
    public static func saveShare(parts: [String: String]?, searchEngines: Bool?) -> Endpoint {
        Endpoint(
            method: .put,
            path: "/api/profile-page/me/share",
            body: ProfileShareSaveBody(parts: parts, searchEngines: searchEngines)
        )
    }

    /// `PUT /api/profile-page/me/share` with `links_enabled` alone: links for one purpose on or off for this person.
    public static func setLinksEnabled(_ on: Bool) -> Endpoint {
        Endpoint(method: .put, path: "/api/profile-page/me/share", body: ProfileLinksEnabledBody(linksEnabled: on))
    }

    /// `PUT /api/profile-page/me/cover` — another part of the picture at the top of your page (a new picture goes with
    /// `MultipartUploader.uploadProfileCover`). 404 `COVER_NOT_FOUND` when there is none. Route
    /// backend/routes/profilePage.js; the rules are in backend/services/profilePage/cover.js.
    public static func moveCover(_ frame: ProfileCoverFrameDTO) -> Endpoint {
        Endpoint(method: .put, path: "/api/profile-page/me/cover", body: ProfileCoverMoveBody(frame: frame))
    }

    /// `DELETE /api/profile-page/me/cover` — no picture at the top: the sky again.
    public static func removeCover() -> Endpoint {
        Endpoint(method: .delete, path: "/api/profile-page/me/cover")
    }

    /// `POST /api/profile-page/me/links` — a link for one purpose (409 `PROFILE_LINKS_LIMIT` past ten live ones).
    public static func createLink(_ body: ProfileShareLinkBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/profile-page/me/links", body: body)
    }

    /// `PATCH /api/profile-page/me/links/:id` — its name, parts, end date or switch.
    public static func updateLink(id: String, _ body: ProfileShareLinkBody) -> Endpoint {
        Endpoint(method: .patch, path: "/api/profile-page/me/links/\(Endpoint.pathSegment(id))", body: body)
    }

    /// `DELETE /api/profile-page/me/links/:id`.
    public static func deleteLink(id: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/profile-page/me/links/\(Endpoint.pathSegment(id))")
    }

    // MARK: - The owner's pieces (CONTRACT P2.3, P2.4; route backend/routes/profilePage.js)

    /// `GET /api/profile-page/me/pieces` — every piece of the owner's (drafts and hidden ones too), the jobs and
    /// plans not yet made into a piece, and "<n> of your <m> pieces".
    public static func myPieces() -> Endpoint {
        Endpoint(method: .get, path: "/api/profile-page/me/pieces", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /api/profile-page/me/pieces` — makes a piece; 201 with the piece as the owner sees it.
    public static func createPiece(_ body: ProfilePieceBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/profile-page/me/pieces", body: body)
    }

    /// `POST /api/profile-page/me/pieces/preview` — "How this piece will show", worked out by the server; nothing saved.
    public static func previewPiece(_ body: ProfilePieceBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/profile-page/me/pieces/preview", body: body, reportsServerErrors: false)
    }

    /// `PATCH /api/profile-page/me/pieces/:id` — the fields sent replace theirs (attachments and links as whole lists).
    public static func updatePiece(id: String, _ body: ProfilePieceBody) -> Endpoint {
        Endpoint(method: .patch, path: "/api/profile-page/me/pieces/\(Endpoint.pathSegment(id))", body: body)
    }

    /// `DELETE /api/profile-page/me/pieces/:id` — removes the piece and the files only it held.
    public static func deletePiece(id: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/profile-page/me/pieces/\(Endpoint.pathSegment(id))")
    }

    /// `POST /api/profile-page/me/pieces/:id/links/:linkId/proof` — the short line to put on the page.
    public static func linkProof(pieceId: String, linkId: String) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/profile-page/me/pieces/\(Endpoint.pathSegment(pieceId))/links/\(Endpoint.pathSegment(linkId))/proof"
        )
    }

    /// `POST /api/profile-page/me/pieces/:id/links/:linkId/check` — reads the page; the card, Seen, when the line is there.
    public static func linkCheck(pieceId: String, linkId: String) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/profile-page/me/pieces/\(Endpoint.pathSegment(pieceId))/links/\(Endpoint.pathSegment(linkId))/check"
        )
    }

    /// `POST /api/profile-page/me/pieces/:id/links/:linkId/sign-in` — the link's site to sign in to, and come back from.
    public static func linkSignIn(pieceId: String, linkId: String) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/profile-page/me/pieces/\(Endpoint.pathSegment(pieceId))/links/\(Endpoint.pathSegment(linkId))/sign-in",
            body: ProfileLinkSignInStartBody()
        )
    }

    /// `POST …/sign-in/finish` — hands in the one-time ticket the site's return carried; the card, Seen, or why not.
    public static func finishLinkSignIn(pieceId: String, linkId: String, ticket: String) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/profile-page/me/pieces/\(Endpoint.pathSegment(pieceId))/links/\(Endpoint.pathSegment(linkId))/sign-in/finish",
            body: ProfileLinkSignInFinishBody(ticket: ticket)
        )
    }

    // MARK: - Credits, asks and ties (CONTRACT P2.5, p2.7; 404 PROFILE_TIES_OFF while the server's switch is off)

    /// `POST /api/profile-page/me/pieces/:id/credits` — names a person (who is asked to sign) or a typed name.
    public static func addCredit(pieceId: String, _ body: ProfileCreditBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/profile-page/me/pieces/\(Endpoint.pathSegment(pieceId))/credits", body: body)
    }

    /// `DELETE /api/profile-page/me/pieces/:id/credits/:creditId` — the owner takes a credit off.
    public static func removeCredit(pieceId: String, creditId: String) -> Endpoint {
        Endpoint(
            method: .delete,
            path: "/api/profile-page/me/pieces/\(Endpoint.pathSegment(pieceId))/credits/\(Endpoint.pathSegment(creditId))"
        )
    }

    /// `GET /api/profile-page/me/asks` — "Asked of you".
    public static func asks() -> Endpoint {
        Endpoint(method: .get, path: "/api/profile-page/me/asks", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /api/profile-page/me/asks/:id/sign` — with the signer's two choices.
    public static func signAsk(id: String, _ choices: ProfileTieChoicesBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/profile-page/me/asks/\(Endpoint.pathSegment(id))/sign", body: choices)
    }

    /// `POST /api/profile-page/me/asks/:id/decline` — "Not me".
    public static func declineAsk(id: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/profile-page/me/asks/\(Endpoint.pathSegment(id))/decline")
    }

    /// `PATCH /api/profile-page/me/ties/:id` — the signer changes their two choices.
    public static func updateTie(id: String, _ choices: ProfileTieChoicesBody) -> Endpoint {
        Endpoint(method: .patch, path: "/api/profile-page/me/ties/\(Endpoint.pathSegment(id))", body: choices)
    }

    /// `DELETE /api/profile-page/me/ties/:id` — the signer takes their name off.
    public static func removeTie(id: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/profile-page/me/ties/\(Endpoint.pathSegment(id))")
    }

    /// `POST /api/profile-page/me/roles` — a role or school; a business on Pantopus is asked to confirm it.
    public static func createRole(_ body: ProfileRoleBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/profile-page/me/roles", body: body)
    }

    /// `PATCH /api/profile-page/me/roles/:id` — its title, kind and months (the place can't change).
    public static func updateRole(id: String, _ body: ProfileRoleBody) -> Endpoint {
        Endpoint(method: .patch, path: "/api/profile-page/me/roles/\(Endpoint.pathSegment(id))", body: body)
    }

    /// `DELETE /api/profile-page/me/roles/:id`.
    public static func deleteRole(id: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/profile-page/me/roles/\(Endpoint.pathSegment(id))")
    }

    /// `PUT /api/profile-page/me/share` with `ties_enabled` — "Let people name me on their work".
    public static func setTiesEnabled(_ on: Bool) -> Endpoint {
        Endpoint(method: .put, path: "/api/profile-page/me/share", body: ProfileTiesEnabledBody(tiesEnabled: on))
    }

    // MARK: - Known for (CONTRACT P3.2; route backend/routes/profilePage.js:101-107, :133, :173-179)

    /// `GET …/known-for` (by id or username) — every shown line, the "on top" ones first, for anyone the part reaches.
    public static func knownFor(identifier: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base(identifier))/known-for", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `GET /api/profile-page/:username/known-for/write` — why this viewer may write a line, and how many are left.
    /// 404 `KNOWN_FOR_CANNOT_WRITE` "You can't write a line here." for anyone else. By username only.
    public static func knownForSheet(username: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/profile-page/\(Endpoint.pathSegment(UserSocialEndpoints.normalizeHandle(username)))/known-for/write",
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `POST /api/profile-page/:username/known-for` — writes (and signs) a line; 201 with it as the writer sees it.
    public static func writeKnownFor(username: String, _ body: ProfileKnownForWriteBody) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/profile-page/\(Endpoint.pathSegment(UserSocialEndpoints.normalizeHandle(username)))/known-for",
            body: body
        )
    }

    /// `DELETE /api/profile-page/me/lines-written/:id` — the writer takes their line back; it leaves everywhere at once.
    public static func takeBackLine(id: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/profile-page/me/lines-written/\(Endpoint.pathSegment(id))")
    }

    /// `GET /api/profile-page/me/known-for` — every line the person has (waiting, shown, hidden) and which are on top.
    public static func myKnownFor() -> Endpoint {
        Endpoint(method: .get, path: "/api/profile-page/me/known-for", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /api/profile-page/me/known-for/:id/show` or `/hide`.
    public static func setLineShown(id: String, shown: Bool) -> Endpoint {
        Endpoint(method: .post, path: "/api/profile-page/me/known-for/\(Endpoint.pathSegment(id))/\(shown ? "show" : "hide")")
    }

    /// `PUT /api/profile-page/me/known-for/on-top` — up to two shown lines on top of the first tab.
    public static func setLinesOnTop(_ ids: [String]) -> Endpoint {
        Endpoint(method: .put, path: "/api/profile-page/me/known-for/on-top", body: ProfileKnownForOnTopBody(ids: ids))
    }

    /// `PUT /api/profile-page/me/share` with `known_for_enabled` — "Let people write lines about me".
    public static func setKnownForEnabled(_ on: Bool) -> Endpoint {
        Endpoint(method: .put, path: "/api/profile-page/me/share", body: ProfileKnownForEnabledBody(knownForEnabled: on))
    }

    // MARK: - Doors and cards (CONTRACT P3.3; route backend/routes/profilePage.js:109-113, :180-185)

    /// `GET /api/profile-page/me/doors` — the person's own doors, in order.
    public static func myDoors() -> Endpoint {
        Endpoint(method: .get, path: "/api/profile-page/me/doors", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `PUT /api/profile-page/me/doors` — the whole list, in order (at most five).
    public static func saveDoors(_ doors: [ProfileDoorSettingDTO]) -> Endpoint {
        Endpoint(method: .put, path: "/api/profile-page/me/doors", body: ProfileDoorsBody(doors: doors))
    }

    /// `GET /api/profile-page/:username/card` — the Leave your card sheet, read when it opens. By username only.
    public static func cardSheet(username: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/profile-page/\(Endpoint.pathSegment(UserSocialEndpoints.normalizeHandle(username)))/card",
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `POST /api/profile-page/:username/card` — leaves a card, with up to 120 characters or none.
    public static func leaveCard(username: String, text: String?) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/profile-page/\(Endpoint.pathSegment(UserSocialEndpoints.normalizeHandle(username)))/card",
            body: ProfileLeaveCardBody(text: text)
        )
    }

    /// `GET /api/profile-page/me/cards` — "Cards left for you", each visitor as their page shows them to the person.
    public static func myCards() -> Endpoint {
        Endpoint(method: .get, path: "/api/profile-page/me/cards", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /api/profile-page/me/cards/:id/write-back` — marks the card answered (once); its link opens the conversation.
    public static func writeBack(cardId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/profile-page/me/cards/\(Endpoint.pathSegment(cardId))/write-back")
    }

    /// `DELETE /api/profile-page/me/cards/:id`.
    public static func removeCard(id: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/profile-page/me/cards/\(Endpoint.pathSegment(id))")
    }

    /// `PUT /api/profile-page/me/share` with `cards_enabled` — "Let people leave me a card".
    public static func setCardsEnabled(_ on: Bool) -> Endpoint {
        Endpoint(method: .put, path: "/api/profile-page/me/share", body: ProfileCardsEnabledBody(cardsEnabled: on))
    }

    // MARK: - Handshakes (CONTRACT P4.2, P4.5; route backend/routes/profilePage.js, `/me/handshakes`)

    /// `POST /api/profile-page/me/handshakes` — starts showing a code (from someone's page, only they can read it).
    public static func startHandshake(withUserId: String?) -> Endpoint {
        Endpoint(method: .post, path: "/api/profile-page/me/handshakes", body: ProfileHandshakeStartBody(withUserId: withUserId))
    }

    /// `GET /api/profile-page/me/handshakes/:id` — the offer from the caller's side; read every 2 seconds while open.
    public static func handshake(id: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/profile-page/me/handshakes/\(Endpoint.pathSegment(id))",
            cachePolicy: .reloadIgnoringLocalCacheData,
            reportsServerErrors: false
        )
    }

    /// `POST /api/profile-page/me/handshakes/read` — the code read off the other phone, exactly as scanned.
    public static func readHandshake(code: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/profile-page/me/handshakes/read", body: ProfileHandshakeReadBody(code: code))
    }

    /// `POST /api/profile-page/me/handshakes/:id/yes` — the reader's "We met", then the shower's "Yes".
    public static func sayYes(handshakeId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/profile-page/me/handshakes/\(Endpoint.pathSegment(handshakeId))/yes")
    }

    /// `DELETE /api/profile-page/me/handshakes/:id` — stops one in progress, undoes one within 24 hours, else removes it.
    /// `unfinished`: sent when the sheet is closed or cleaned up, where the phone's last read may be seconds old: the
    /// server then leaves a handshake that was made meanwhile alone (the plain call would undo it).
    public static func deleteHandshake(id: String, unfinished: Bool = false) -> Endpoint {
        Endpoint(
            method: .delete,
            path: "/api/profile-page/me/handshakes/\(Endpoint.pathSegment(id))",
            query: unfinished ? ["unfinished": "1"] : [:]
        )
    }

    /// `GET /api/profile-page/me/handshakes` — the caller's own, by name, and an unfinished one to come back to.
    public static func myHandshakes() -> Endpoint {
        Endpoint(method: .get, path: "/api/profile-page/me/handshakes", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `PUT /api/profile-page/me/share` with `handshakes_enabled` — "Let people shake hands with me".
    public static func setHandshakesEnabled(_ on: Bool) -> Endpoint {
        Endpoint(method: .put, path: "/api/profile-page/me/share", body: ProfileHandshakesEnabledBody(handshakesEnabled: on))
    }

    // MARK: - Ask the record (CONTRACT P5.3; route backend/routes/profilePage.js, `/:username/ask` and `/id/:id/ask`)

    /// `GET …/ask` — the box: the intro, the placeholder, suggested questions and the questions left today. 404
    /// `ASK_CANNOT` "You can't ask about this record." for anyone who may not ask (the person themself, a block either
    /// way, their switch off). Server backend/services/profilePage/ask.js `askBox`.
    public static func askBox(identifier: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base(identifier))/ask", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST …/ask` `{ question, include_said }` — one answer from the lines this viewer's page shows; 409
    /// `ASK_DAY_LIMIT` past twenty a day, 503 `ASK_UNAVAILABLE` when Pantopus AI can't answer (not counted). Never
    /// retried by the client (a POST). Server backend/services/profilePage/ask.js `ask`.
    public static func ask(identifier: String, question: String, includeSaid: Bool) -> Endpoint {
        Endpoint(
            method: .post,
            path: "\(base(identifier))/ask",
            body: ProfileAskBody(question: question, includeSaid: includeSaid),
            timeout: 30,
            // 503 ASK_UNAVAILABLE is a state the screen answers ("Try again"), not a fault to report.
            reportsServerErrors: false
        )
    }

    /// `PUT /api/profile-page/me/share` with `ask_enabled` — "Let people ask about my record".
    public static func setAskEnabled(_ on: Bool) -> Endpoint {
        Endpoint(method: .put, path: "/api/profile-page/me/share", body: ProfileAskEnabledBody(askEnabled: on))
    }

    // MARK: - The shelf (CONTRACT P3.1; route backend/routes/profilePage.js:68-69)

    /// `GET /api/profile-page/me/shelf`.
    public static func myShelf() -> Endpoint {
        Endpoint(method: .get, path: "/api/profile-page/me/shelf", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `PUT /api/profile-page/me/shelf` — the whole shelf in order: a picture left out is taken off.
    public static func saveShelf(_ objects: [ProfileShelfBody.Object]) -> Endpoint {
        Endpoint(method: .put, path: "/api/profile-page/me/shelf", body: ProfileShelfBody(objects: objects))
    }

    /// `GET /api/profile-page/marks?ids=a,b,c` — the ring on each avatar (board 6): since when each person has
    /// anything on record, and whether anything is seen. People the viewer may not see are left out.
    public static func marks(ids: [String]) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/profile-page/marks",
            query: ["ids": ids.joined(separator: ",")],
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }
}

/// The body of `PUT /api/profile-page/me/share`: keys left out keep their setting.
public struct ProfileShareSaveBody: Encodable, Sendable {
    public let parts: [String: String]?
    public let searchEngines: Bool?

    enum CodingKeys: String, CodingKey {
        case parts
        case searchEngines = "search_engines"
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(parts, forKey: .parts)
        try c.encodeIfPresent(searchEngines, forKey: .searchEngines)
    }
}

/// `{ "ask_enabled": true | false }`.
public struct ProfileAskEnabledBody: Encodable, Sendable {
    public let askEnabled: Bool

    enum CodingKeys: String, CodingKey {
        case askEnabled = "ask_enabled"
    }
}

/// `{ "links_enabled": true | false }`.
public struct ProfileLinksEnabledBody: Encodable, Sendable {
    public let linksEnabled: Bool

    enum CodingKeys: String, CodingKey {
        case linksEnabled = "links_enabled"
    }
}

/// The parts this app draws, named on every `/api/profile-page/…` request (`APIClient` sets it; CONTRACT "The parts
/// header"). `credits` and `roles`: "Asked of you" signs both kinds of ask; `known_for`: "Lines for you"; `doors`:
/// "Cards left for you". For anything waiting for the person in a part not named here, the server sends a `notice`
/// row that opens it on pantopus.com. `handshake`: the handshake sheet, "Met in person" and your own handshakes.
/// `distances` (P5.1, board 15): Who sees what's tracks, so the share read sends each part's `choices` and its stored
/// distance, and Preview as lists the distances. `ask` (P5.3, board 16): Ask the record. `wall`: "On Maria's wall" at
/// the front of the first tab.
public enum ProfilePageParts {
    public static let header = "X-Pantopus-Profile-Parts"
    public static let drawn = "pieces, credits, roles, circle, shelf, known_for, doors, handshake, distances, ask, wall"

    /// The header for a profile-page request, none for any other.
    public static func headers(for path: String) -> [String: String] {
        path.hasPrefix("/api/profile-page/") ? [header: drawn] : [:]
    }
}
