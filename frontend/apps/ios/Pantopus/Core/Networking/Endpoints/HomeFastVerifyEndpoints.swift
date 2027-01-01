//
//  HomeFastVerifyEndpoints.swift
//  Pantopus
//
//  Faster home verification (FASTVERIFY). Every route answers 404
//  `FAST_CHECK_OFF` while its switch is off; callers then keep today's screens.
//

import Foundation

public enum HomeFastVerifyEndpoints {
    /// `GET /api/homes/:id/verify-options` — route `backend/routes/homeFastCheck.js:20`
    /// (FASTVERIFY phase 1). The person's level at this Home and the ways they may verify. `v=2` says this app knows
    /// the newer screens (VERIFY2); the answer carries `version: 2` only while the server wants them shown.
    public static func verifyOptions(homeId: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/homes/\(homeId)/verify-options",
            query: ["v": "2"],
            cachePolicy: .reloadIgnoringLocalAndRemoteCacheData
        )
    }

    /// `POST /api/homes/:id/fast-check/phone/start` (FASTVERIFY phase 3): texts a code to the number. Answers
    /// `{ sent, resend_after_s }`; `PHONE_INVALID` 400, `PHONE_IN_USE` 409, `FAST_CHECK_LIMIT` 429,
    /// `PHONE_CHECK_UNAVAILABLE` 503.
    public static func phoneStart(homeId: String, request: PhoneCheckStartRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/homes/\(homeId)/fast-check/phone/start", body: request)
    }

    /// `POST /api/homes/:id/fast-check/phone/verify` (FASTVERIFY phase 3): the texted code, then the records
    /// question. Answers `{ result: verified|no_match|wrong_code, level, tries_left }`.
    public static func phoneVerify(homeId: String, request: PhoneCheckVerifyRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/homes/\(homeId)/fast-check/phone/verify", body: request)
    }

    /// `POST /api/homes/:id/fast-check/location/challenge` (FASTVERIFY phase 5): a signed, two-minute value for
    /// one reading. Answers `{ challenge, expires_at }`.
    public static func locationChallenge(homeId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/homes/\(homeId)/fast-check/location/challenge")
    }

    /// `POST /api/homes/:id/fast-check/location` (FASTVERIFY phase 5): one reading with its device proof. Answers
    /// `{ result: verified|confirmed|no_match|too_rough|not_counted, level, recheck_due_at }`.
    static func location(homeId: String, request: LocationCheckRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/homes/\(homeId)/fast-check/location", body: request)
    }

    /// `POST /api/homes/:id/fast-check/id/start` (VERIFY2, `backend/routes/homeFastCheck.js`): Stripe's page for a
    /// photo of the ID and a selfie. Answers `{ verification_url }`; `ID_CHECK_PROCESSING` 409, `ID_CHECK_UNAVAILABLE` 503.
    static func idStart(homeId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/homes/\(homeId)/fast-check/id/start", body: IDCheckStartRequest(platform: "ios"))
    }

    /// `GET /api/homes/:id/fast-check/id` (VERIFY2, `backend/routes/homeFastCheck.js`): where the ID check stands, read
    /// from Stripe again.
    static func idStatus(homeId: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/homes/\(homeId)/fast-check/id",
            cachePolicy: .reloadIgnoringLocalAndRemoteCacheData
        )
    }

    /// `GET /api/homes/:id/ownership-claims/:claimId/owner-notice` (VERIFY2, `backend/routes/homeOwnership.js`): for the
    /// other people at the home while an owner's 7 days run. Anyone else gets 404.
    static func ownerNotice(homeId: String, claimId: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/homes/\(homeId)/ownership-claims/\(claimId)/owner-notice",
            cachePolicy: .reloadIgnoringLocalAndRemoteCacheData
        )
    }

    /// `POST /api/homes/:id/ownership-claims/:claimId/objection` (VERIFY2, `backend/routes/homeOwnership.js`): "This isn't
    /// right". It stops the wait and a person looks.
    static func ownerObjection(homeId: String, claimId: String, request: OwnerObjectionRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/homes/\(homeId)/ownership-claims/\(claimId)/objection", body: request)
    }

    /// `POST /api/homes/:id/sale-answer` (VERIFY2, `backend/routes/homeFastCheck.js`): "Do you still live here?" after a
    /// recorded sale.
    static func saleAnswer(homeId: String, answer: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/homes/\(homeId)/sale-answer", body: SaleAnswerRequest(answer: answer))
    }

    /// `POST /api/public/postcard-report` — "This wasn't me" for a scanned card (FASTVERIFY phase 2). Needs no
    /// account; the server answers `{ recorded: true }` whatever it found.
    public static func postcardReport(homeId: String, code: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/public/postcard-report", body: PostcardReportRequest(homeId: homeId, code: code))
    }
}
