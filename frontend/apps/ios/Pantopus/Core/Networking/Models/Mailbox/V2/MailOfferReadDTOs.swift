//
//  MailOfferReadDTOs.swift
//  Pantopus
//
//  Local Offers (Wave E): the timed read, clipping, the in-store QR and taking a piece off the shelf.
//  Routes: `backend/routes/mailOfferCoupons.js`, `backend/routes/mailOffers.js`.
//

import Foundation

// MARK: - The timed read

/// `POST …/read/start` body.
public struct OfferReadStartRequest: Encodable, Sendable {
    public let deviceId: String?
    public let platform: String

    private enum CodingKeys: String, CodingKey {
        case platform
        case deviceId = "device_id"
    }

    public init(deviceId: String?, platform: String = "ios") {
        self.deviceId = deviceId
        self.platform = platform
    }
}

/// `POST …/read/start` answer: the session, its nonce (kept in memory only) and the offer.
public struct OfferReadStartResponse: Decodable, Sendable, Hashable {
    public let sessionId: String
    public let sessionNonce: String
    /// The first heartbeat goes no sooner than this (4000).
    public let heartbeatAfterMs: Int
    /// A read counts from this much foreground time (8000).
    public let verifiedAfterMs: Int
    /// True only where paid reads are on for the reader and the home hasn't had this campaign's read.
    public let earnEligible: Bool
    public let earnRewardCents: Int
    public let offer: LocalOfferDTO

    private enum CodingKeys: String, CodingKey {
        case offer
        case sessionId = "session_id"
        case sessionNonce = "session_nonce"
        case heartbeatAfterMs = "heartbeat_after_ms"
        case verifiedAfterMs = "verified_after_ms"
        case earnEligible = "earn_eligible"
        case earnRewardCents = "earn_reward_cents"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        sessionId = try c.decode(String.self, forKey: .sessionId)
        sessionNonce = try c.decode(String.self, forKey: .sessionNonce)
        heartbeatAfterMs = try (c.decodeIfPresent(Int.self, forKey: .heartbeatAfterMs)) ?? 4000
        verifiedAfterMs = try (c.decodeIfPresent(Int.self, forKey: .verifiedAfterMs)) ?? 8000
        earnEligible = try (c.decodeIfPresent(Bool.self, forKey: .earnEligible)) ?? false
        earnRewardCents = try (c.decodeIfPresent(Int.self, forKey: .earnRewardCents)) ?? 0
        offer = try c.decode(LocalOfferDTO.self, forKey: .offer)
    }
}

/// `POST …/read/heartbeat` and `…/read/close` body (`active_time_ms` on close only).
public struct OfferReadBeatRequest: Encodable, Sendable {
    public let sessionId: String
    public let sessionNonce: String
    public let activeTimeMs: Int?

    private enum CodingKeys: String, CodingKey {
        case sessionId = "session_id"
        case sessionNonce = "session_nonce"
        case activeTimeMs = "active_time_ms"
    }

    public init(sessionId: String, sessionNonce: String, activeTimeMs: Int? = nil) {
        self.sessionId = sessionId
        self.sessionNonce = sessionNonce
        self.activeTimeMs = activeTimeMs
    }
}

/// `POST …/read/heartbeat` answer.
public struct OfferReadHeartbeatResponse: Decodable, Sendable, Hashable {
    public let counted: Bool
    public let retryAfterMs: Int?

    private enum CodingKeys: String, CodingKey {
        case counted
        case retryAfterMs = "retry_after_ms"
    }
}

/// `POST …/read/close` answer: the server's verdict.
public struct OfferReadCloseResponse: Decodable, Sendable, Hashable {
    public let verified: Bool
    public let reason: String?
    /// The home's pending reward, where paid reads are on.
    public let earn: Earn?

    public struct Earn: Decodable, Sendable, Hashable {
        public let status: String
        public let amountCents: Int

        private enum CodingKeys: String, CodingKey {
            case status
            case amountCents = "amount_cents"
        }
    }
}

// MARK: - Clip, QR, dismiss

/// `POST …/release`: the hold to call off, as it was on screen.
public struct OfferReleaseRequest: Encodable, Sendable {
    public let expectedReservationVersion: String?

    private enum CodingKeys: String, CodingKey {
        case expectedReservationVersion = "expected_reservation_version"
    }

    public init(expectedReservationVersion: String?) {
        self.expectedReservationVersion = expectedReservationVersion
    }
}

/// `POST …/clip` body.
public struct OfferClipRequest: Encodable, Sendable {
    public let saveToVault: Bool

    private enum CodingKeys: String, CodingKey {
        case saveToVault = "save_to_vault"
    }

    public init(saveToVault: Bool) {
        self.saveToVault = saveToVault
    }
}

/// `POST …/clip` answer.
public struct OfferClipResponse: Decodable, Sendable, Hashable {
    public let offer: LocalOfferDTO
    public let redemption: LocalOfferRedemptionDTO
    public let vaultMailId: String?

    private enum CodingKeys: String, CodingKey {
        case offer, redemption
        case vaultMailId = "vault_mail_id"
    }
}

/// `GET …/qr` answer: the rotating in-store QR and the code a cashier can type.
public struct OfferQRResponse: Decodable, Sendable, Hashable {
    /// `ptp:cpn:v1:<redemption id>:<expiry>:<signature>`: drawn as the QR.
    public let qrPayload: String
    public let expiresAt: String?
    /// Ask again after this many seconds while the screen stays open (240).
    public let refreshAfterSeconds: Int
    /// "BO-7K9M-2P4X".
    public let manualCode: String
    public let redemptionId: String

    private enum CodingKeys: String, CodingKey {
        case qrPayload = "qr_payload"
        case expiresAt = "expires_at"
        case refreshAfterSeconds = "refresh_after_seconds"
        case manualCode = "manual_code"
        case redemptionId = "redemption_id"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        qrPayload = try c.decode(String.self, forKey: .qrPayload)
        expiresAt = try c.decodeIfPresent(String.self, forKey: .expiresAt)
        refreshAfterSeconds = try (c.decodeIfPresent(Int.self, forKey: .refreshAfterSeconds)) ?? 240
        manualCode = try c.decode(String.self, forKey: .manualCode)
        redemptionId = try c.decode(String.self, forKey: .redemptionId)
    }
}

/// `POST /api/mailbox/v2/offers/seen` body.
public struct OffersSeenRequest: Encodable, Sendable {
    public let deliveryIds: [String]

    private enum CodingKeys: String, CodingKey {
        case deliveryIds = "delivery_ids"
    }

    public init(deliveryIds: [String]) {
        self.deliveryIds = deliveryIds
    }
}

/// `POST …/tap` body: `directions`, `profile`, `website` or `order`.
public struct OfferTapRequest: Encodable, Sendable {
    public let what: String

    public init(what: String) {
        self.what = what
    }
}

/// `POST …/share` answer: how many heard, and the line to show.
public struct OfferShareResponse: Decodable, Sendable, Hashable {
    public let sharedWith: Int
    public let text: String

    private enum CodingKeys: String, CodingKey {
        case text
        case sharedWith = "shared_with"
    }
}

/// `POST …/dismiss` body.
public struct OfferDismissRequest: Encodable, Sendable {
    public let stopBusiness: Bool

    private enum CodingKeys: String, CodingKey {
        case stopBusiness = "stop_business"
    }

    public init(stopBusiness: Bool) {
        self.stopBusiness = stopBusiness
    }
}

/// `POST …/dismiss` answer.
public struct OfferDismissResponse: Decodable, Sendable, Hashable {
    public let dismissed: Bool
}

/// `POST …/release` answer; only that it answered matters here.
public struct OfferReleaseResponse: Decodable, Sendable, Hashable {
    public let released: Bool
}
