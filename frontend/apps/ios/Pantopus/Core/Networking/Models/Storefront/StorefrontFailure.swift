//
//  StorefrontFailure.swift
//  Pantopus
//
//  What a storefront, import or till call says when it refuses (Wave D, wire contract §2):
//  `{ error, code, field?, details? }`. `APIClient` keeps no code on a 403 or a 404, and half of this registry is
//  403s, so these calls go through `StorefrontAPI.send`, which reads the body of every refusal.
//

import Foundation

/// The registry's codes the app acts on; any other is shown by its sentence.
public enum StorefrontRefusalCode: String, Sendable, Hashable {
    case validation = "VALIDATION"
    case ownBusiness = "OWN_BUSINESS"
    case unpublished = "UNPUBLISHED_BUSINESS"
    case blocked = "BLOCKED"
    case pickupGuestRefused = "PAY_AT_PICKUP_GUEST_REFUSED"
    case pickupNeedsVerification = "PAY_AT_PICKUP_VERIFICATION_REQUIRED"
    case pickupRestricted = "PAY_AT_PICKUP_RESTRICTED"
    case pickupOverCap = "PAY_AT_PICKUP_CAP_EXCEEDED"
    case pickupLimitReached = "PAY_AT_PICKUP_LIMIT_REACHED"
    case notFound = "NOT_FOUND"
    case outOfStock = "OUT_OF_STOCK"
    case priceChanged = "PRICE_CHANGED"
    case storePaused = "STORE_PAUSED"
    case storeClosed = "STORE_CLOSED"
    case cannotReceive = "BUSINESS_CANNOT_RECEIVE"
    case requestReused = "ORDER_REQUEST_REUSED"
    case alreadyClosed = "ORDER_ALREADY_CLOSED"
    case couponInvalid = "COUPON_INVALID"
    case robotsDisallowed = "ROBOTS_DISALLOWED"
    case importEmpty = "IMPORT_EMPTY"
    case aiQuotaExceeded = "AI_QUOTA_EXCEEDED"
    case importNotReady = "IMPORT_NOT_READY"
    case importExpired = "IMPORT_EXPIRED"
    case posNotConfigured = "POS_NOT_CONFIGURED"
    case posUnavailable = "POS_UPSTREAM_UNAVAILABLE"
    case posNotConnected = "POS_NOT_CONNECTED"
    case posNeedsReconnect = "POS_NEEDS_REAUTH"
    case posLocationRequired = "POS_LOCATION_REQUIRED"
    case posSyncing = "POS_SYNC_IN_PROGRESS"
    case posPlacesSet = "POS_PLACES_SET"
    case paymentNotAuthorized = "PAYMENT_NOT_AUTHORIZED"
    case captureFailed = "PAYMENT_CAPTURE_FAILED"
    case noShowTooEarly = "NO_SHOW_TOO_EARLY"
    case slotUnavailable = "SLOT_UNAVAILABLE"
    case slotFull = "SLOT_FULL"
    /// A batch in the bag is picked up in its own window: a time in it has to be chosen.
    case pickupTimeNeeded = "PICKUP_TIME_NEEDED"
    /// Two things in the bag are never picked up at one time.
    case noSharedPickupTime = "NO_SHARED_PICKUP_TIME"
    /// The shop doesn't bring orders out to the car (any more).
    case carSideOff = "CAR_SIDE_OFF"
    /// A bag to be brought: nobody said where to, or when, yet.
    case addressNeeded = "ADDRESS_NEEDED"
    case deliveryTimeNeeded = "TIME_NEEDED"
    /// It can't be brought; `details.reason` says why.
    case deliveryUnavailable = "DELIVERY_UNAVAILABLE"
    /// It can't be shipped; `details.reason` says why.
    case shippingUnavailable = "SHIPPING_UNAVAILABLE"
    case rewardUnavailable = "LOYALTY_REWARD_UNAVAILABLE"
    case giftCardInvalid = "GIFT_CARD_INVALID"
    case giftCardBalanceChanged = "GIFT_CARD_BALANCE_CHANGED"
    case smsUnsupported = "SMS_UNSUPPORTED"
    case wrongPickupCode = "WRONG_CODE"
    case codeWrong = "CODE_WRONG"
    case codeExpired = "CODE_EXPIRED"
    case codeStopped = "CODE_STOPPED"
    case phoneInUse = "PHONE_IN_USE"
    case phoneVerifyUnavailable = "PHONE_VERIFY_UNAVAILABLE"
    case rateLimited = "RATE_LIMITED"
}

/// `details` of a refusal: each code sends only its own keys.
public struct StorefrontRefusalDetails: Decodable, Sendable, Hashable {
    /// The lines that can't be had (`OUT_OF_STOCK`).
    public let items: [Item]
    /// When a paused shop takes orders again.
    public let resumeAt: String?
    /// "$50.00", the most an order paid at the counter may be.
    public let capText: String?
    public let currentStatus: String?
    /// The order that was made under the same request (`ORDER_REQUEST_REUSED`).
    public let orderId: String?
    /// When the next import read with AI is possible.
    public let resetsAt: String?
    /// The other ways to import, best first.
    public let suggestedLanes: [String]
    public let availableAt: String?
    /// How long until the same thing can be asked again.
    public let retryAfterSeconds: Int?
    /// What can be verified to pay at pickup, best first: `phone`, `home`. Empty from a server that doesn't say.
    public let verifyWith: [String]
    /// The line of the bag whose options aren't what they were.
    public let chooseAgain: Line?
    /// How many of a register's items are set to other places than `place` (`POS_PLACES_SET`).
    public let count: Int?
    public let place: String?
    /// Which of them is sold out, where that is why: its name and its id.
    public let optionSoldOut: String?
    public let soldOutOptionId: String?
    /// How a reminder to order again stands now (`REMINDER_CHANGED`): the whole answer is the details.
    public let reminderNow: OrderReminderAnswer?
    /// Why a bag can't be brought (`DELIVERY_UNAVAILABLE`).
    public let reason: String?

    public struct Line: Decodable, Sendable, Hashable {
        public let catalogItemId: String
        public let modifierOptionIds: [String]

        private enum CodingKeys: String, CodingKey {
            case catalogItemId = "catalog_item_id"
            case modifierOptionIds = "modifier_option_ids"
        }
    }

    public struct Item: Decodable, Sendable, Hashable {
        public let catalogItemId: String
        public let name: String?
        public let available: Int?
        /// "Orders for Country loaf closed Fri, Jan 1, 12:00 PM.": it isn't sold out, its batch is over.
        public let closed: String?
        /// Where one size is short and not the whole item: the first one, and each of them.
        public let optionId: String?
        public let options: [Short]?

        public struct Short: Decodable, Sendable, Hashable {
            public let optionId: String?
            public let available: Int?

            private enum CodingKeys: String, CodingKey {
                case available
                case optionId = "option_id"
            }
        }

        private enum CodingKeys: String, CodingKey {
            case name, available, closed, options
            case catalogItemId = "catalog_item_id"
            case optionId = "option_id"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case items, count, place
        case resumeAt = "resume_at"
        case capText = "cap_text"
        case currentStatus = "current_status"
        case orderId = "order_id"
        case resetsAt = "resets_at"
        case suggestedLanes = "suggested_lanes"
        case availableAt = "available_at"
        case retryAfterSeconds = "retry_after_seconds"
        case verifyWith = "verify_with"
        case chooseAgain = "choose_again"
        case optionSoldOut = "option_sold_out"
        case soldOutOptionId = "sold_out_option_id"
        case reason
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        items = c.lossyList(Item.self, forKey: .items)
        resumeAt = c.lenient(String.self, forKey: .resumeAt)
        capText = c.lenient(String.self, forKey: .capText)
        currentStatus = c.lenient(String.self, forKey: .currentStatus)
        orderId = c.lenient(String.self, forKey: .orderId)
        resetsAt = c.lenient(String.self, forKey: .resetsAt)
        suggestedLanes = c.lenient([String].self, forKey: .suggestedLanes) ?? []
        availableAt = c.lenient(String.self, forKey: .availableAt)
        retryAfterSeconds = c.lenient(Int.self, forKey: .retryAfterSeconds)
        verifyWith = c.lenient([String].self, forKey: .verifyWith) ?? []
        chooseAgain = c.lenient(Line.self, forKey: .chooseAgain)
        count = c.lenient(Int.self, forKey: .count)
        place = c.lenient(String.self, forKey: .place)
        optionSoldOut = c.lenient(String.self, forKey: .optionSoldOut)
        soldOutOptionId = c.lenient(String.self, forKey: .soldOutOptionId)
        reminderNow = try? OrderReminderAnswer(from: decoder)
        reason = c.lenient(String.self, forKey: .reason)
    }
}

/// Why a call didn't do what was asked.
public enum StorefrontFailure: Error, Sendable {
    /// The server refused it, and said why.
    case refused(Refusal)
    /// No answer, or one that says nothing: it may have happened all the same.
    case unanswered(message: String)

    /// "Maya took this back. Refund anyway?"
    public struct Confirm: Decodable, Sendable, Hashable {
        public let title: String
        public let line: String?
        public let yes: String
        public let no: String
    }

    public struct Refusal: Sendable, Hashable {
        public let status: Int
        public let code: String?
        /// The server's sentence, when a person can read it.
        public let message: String?
        public let field: String?
        public let details: StorefrontRefusalDetails?
        /// A question to ask before trying again another way.
        public var confirm: Confirm?
        /// "Ben refunded $2.00 a moment ago.": a refund nobody here had seen stopped this one, and nothing went back.
        public var refundedSince: String?

        public var known: StorefrontRefusalCode? {
            code.flatMap(StorefrontRefusalCode.init(rawValue:))
        }
    }

    public var refusal: Refusal? {
        if case let .refused(refusal) = self { return refusal }
        return nil
    }

    public var code: StorefrontRefusalCode? {
        refusal?.known
    }

    /// The server read it and said no; after anything else, a fault of its own included, it may have gone through all the same.
    var isPlainNo: Bool {
        refusal.map { (400..<500).contains($0.status) && $0.status != 408 } ?? false
    }

    /// The server's sentence, or `fallback` when it gave none a person can read.
    public func message(or fallback: String) -> String {
        switch self {
        case let .refused(refusal): refusal.message ?? fallback
        case let .unanswered(message): message
        }
    }
}

/// Sends a Wave D request and keeps what a refusal says.
enum StorefrontAPI {
    private struct Body: Decodable {
        let error: String?
        /// The sentence, where `error` is a code (scheduling).
        let message: String?
        let code: String?
        let field: String?
        let details: StorefrontRefusalDetails?
        let confirm: StorefrontFailure.Confirm?
        let refundedSince: Since?

        struct Since: Decodable {
            let line: String?
        }

        private enum CodingKeys: String, CodingKey {
            case error, message, code, field, details, confirm
            case refundedSince = "refunded_since"
        }

        init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            error = c.lenient(String.self, forKey: .error)
            message = c.lenient(String.self, forKey: .message)
            code = c.lenient(String.self, forKey: .code)
            field = c.lenient(String.self, forKey: .field)
            details = c.lenient(StorefrontRefusalDetails.self, forKey: .details)
            confirm = c.lenient(StorefrontFailure.Confirm.self, forKey: .confirm)
            refundedSince = c.lenient(Since.self, forKey: .refundedSince)
        }
    }

    /// Throws a `StorefrontFailure`, or `CancellationError` when the caller was cancelled.
    static func send<Response: Decodable>(
        _ endpoint: Endpoint,
        as _: Response.Type = Response.self,
        api: APIClient = .shared
    ) async throws -> Response {
        let answer: APIClient.DataResponse
        do {
            answer = try await api.requestDataResponse(endpoint, includingForbidden: true, includingNotFound: true)
        } catch let error as APIError {
            throw failure(from: error)
        }
        let status = answer.response.statusCode
        guard (200..<300).contains(status) else { throw StorefrontFailure.refused(refusal(status: status, body: answer.data)) }
        return try decode(answer.data)
    }

    static func decode<Response: Decodable>(_ data: Data) throws -> Response {
        do {
            return try JSONDecoder().decode(Response.self, from: data)
        } catch {
            throw StorefrontFailure.unanswered(message: "Something went wrong loading this. Please try again.")
        }
    }

    static func failure(from error: APIError) -> StorefrontFailure {
        switch error {
        case let .clientError(status, message):
            .refused(refusal(status: status, body: Data((message ?? "").utf8)))
        case let .server(status, body):
            // A 503 with a code is an answer (a till that isn't set up, a check that couldn't be made).
            answered(refusal(status: status, body: Data(body.utf8))) ?? unanswered(error)
        default:
            unanswered(error)
        }
    }

    private static func answered(_ refusal: StorefrontFailure.Refusal) -> StorefrontFailure? {
        refusal.code == nil ? nil : .refused(refusal)
    }

    private static func unanswered(_ error: APIError) -> StorefrontFailure {
        .unanswered(message: error.errorDescription ?? "Please try again.")
    }

    static func refusal(status: Int, body: Data) -> StorefrontFailure.Refusal {
        let read = try? JSONDecoder().decode(Body.self, from: body)
        // "Not found" and codes are for the app, not for people.
        let readable = [read?.error, read?.message]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .first { $0.contains(" ") && $0 != "Not found" && !APIError.isMachineCode($0) }
        return .init(
            status: status,
            code: read?.code,
            message: readable,
            field: read?.field,
            details: read?.details,
            confirm: read?.confirm,
            refundedSince: read?.refundedSince?.line
        )
    }
}
