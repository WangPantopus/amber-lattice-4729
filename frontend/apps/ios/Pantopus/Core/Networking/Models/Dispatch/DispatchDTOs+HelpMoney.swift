//
//  DispatchDTOs+HelpMoney.swift
//  Pantopus
//
//  Sub-Wave 2B on a dispatch (addendum `ta-core` 2B.3–2B.7): the card hold on the one `dispatch` rail, the person
//  helping, Crew Days, and the route keys for asking people. Every field is read as optional.
//

import Foundation

// MARK: - Money (the one `dispatch` rail)

/// What the existing Stripe payment sheet needs (`PaymentSheetDTO`).
public struct DispatchPaymentSheetDTO: Decodable, Sendable, Hashable {
    public let paymentId: String?
    public let clientSecret: String
    public let paymentIntentId: String?
    public let amountText: String?
    public let customerId: String?
    public let ephemeralKey: String?
    public let publishableKey: String?

    private enum CodingKeys: String, CodingKey {
        case paymentId = "payment_id"
        case clientSecret = "client_secret"
        case paymentIntentId = "payment_intent_id"
        case amountText = "amount_text"
        case customerId = "customer_id"
        case ephemeralKey = "ephemeral_key"
        case publishableKey = "publishable_key"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let secret = c.lenient(String.self, forKey: .clientSecret), !secret.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .clientSecret, in: c, debugDescription: "No client secret")
        }
        clientSecret = secret
        paymentId = c.lenient(String.self, forKey: .paymentId)
        paymentIntentId = c.lenient(String.self, forKey: .paymentIntentId)
        amountText = c.lenient(String.self, forKey: .amountText)
        customerId = c.lenient(String.self, forKey: .customerId)
        ephemeralKey = c.lenient(String.self, forKey: .ephemeralKey)
        publishableKey = c.lenient(String.self, forKey: .publishableKey)
    }

    /// The params `CheckoutCoordinator.present` takes.
    var sheetParams: PaymentIntentSheetParams {
        PaymentIntentSheetParams(
            clientSecret: clientSecret,
            paymentIntentId: paymentIntentId,
            customer: customerId,
            ephemeralKey: ephemeralKey,
            publishableKey: publishableKey,
            isSetupIntent: false
        )
    }
}

/// Where a dispatch payment stands (`DispatchPaymentDTO`).
public struct DispatchPaymentDTO: Decodable, Sendable, Hashable {
    public let role: String?
    public let state: String?
    public let amountText: String?
    public let payeeGetsText: String?
    /// What became of a refund that this person's bank sent back; shown under the amount.
    public let refundNote: String?

    private enum CodingKeys: String, CodingKey {
        case role, state
        case refundNote = "refund_note"
        case amountText = "amount_text"
        case payeeGetsText = "payee_gets_text"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        role = c.lenient(String.self, forKey: .role)
        state = c.lenient(String.self, forKey: .state)
        amountText = c.lenient(String.self, forKey: .amountText)
        payeeGetsText = c.lenient(String.self, forKey: .payeeGetsText)
        refundNote = c.lenient(String.self, forKey: .refundNote)
    }

    /// The person's words for the hold or payment.
    var sentence: String? {
        guard let amount = amountText else { return refundNote }
        if let refundNote { return "Paid \(amount). \(refundNote)" }
        switch state {
        case "authorized": return "\(amount) held on your card until it's done."
        case "captured": return "Paid \(amount)."
        case "released": return "The \(amount) hold was released."
        case "refund_pending": return "The refund of \(amount) was asked for and isn't confirmed yet."
        case "refunded": return "\(amount) refunded."
        case "frozen": return "\(amount) is on hold while Pantopus looks into it."
        case "pending": return "Waiting for your card for \(amount)."
        default: return nil
        }
    }
}

// MARK: - People and Crew Days on a dispatch

/// A Crew Day as the requester or a draft reads it: the crew's window, never which homes or how many.
public struct DispatchCrewDayDTO: Decodable, Sendable, Hashable {
    public let groupId: String
    public let business: DispatchBusinessDTO?
    public let window: DispatchWindowDTO?
    /// "A crew is already coming near you on Sat Dec 26."
    public let text: String?
    /// The crew's own invite cards: how many of its invites are in this day.
    public let homeCount: Int?
    /// A moved day: the home's spot is let go if it isn't approved by then.
    public let approveBy: String?

    private enum CodingKeys: String, CodingKey {
        case business, window, text
        case groupId = "group_id"
        case homeCount = "home_count"
        case approveBy = "approve_by"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let id = c.lenient(String.self, forKey: .groupId), !id.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .groupId, in: c, debugDescription: "No crew day")
        }
        groupId = id
        business = c.lenient(DispatchBusinessDTO.self, forKey: .business)
        window = c.lenient(DispatchWindowDTO.self, forKey: .window)
        text = c.lenient(String.self, forKey: .text)
        homeCount = c.lenient(Int.self, forKey: .homeCount)
        approveBy = c.lenient(String.self, forKey: .approveBy)
    }
}

/// The 2B keys of a `DispatchDTO`, read from the same object.
public struct DispatchHelpExtras: Decodable, Sendable, Hashable {
    /// The person helping, once someone accepted (first name and last initial).
    public let fulfillerPerson: DispatchBusinessDTO?
    public let payment: DispatchPaymentDTO?
    /// Every hold (an item's rent fee and deposit).
    public let payments: [DispatchPaymentDTO]
    public let crewDay: DispatchCrewDayDTO?
    /// The terms the requester approves (a moved Crew Day's new ones while `changed`).
    public let termsDigest: String?

    private enum CodingKeys: String, CodingKey {
        case payment, payments
        case fulfillerPerson = "fulfiller_person"
        case crewDay = "crew_day"
        case termsDigest = "terms_digest"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        fulfillerPerson = c.lenient(DispatchBusinessDTO.self, forKey: .fulfillerPerson)
        // An array (2B.9): the price first; an older single object still reads.
        var payments = c.lossyList(DispatchPaymentDTO.self, forKey: .payment)
        // An item names them `payments`, one per hold (2C.14).
        if payments.isEmpty { payments = c.lossyList(DispatchPaymentDTO.self, forKey: .payments) }
        self.payments = payments
        payment = payments.first { $0.role == "price" } ?? payments.first ?? c.lenient(DispatchPaymentDTO.self, forKey: .payment)
        crewDay = c.lenient(DispatchCrewDayDTO.self, forKey: .crewDay)
        termsDigest = c.lenient(String.self, forKey: .termsDigest)
    }

    var isEmpty: Bool {
        fulfillerPerson == nil && payment == nil && crewDay == nil && termsDigest == nil
    }
}

/// The 2B keys of an invite card: the person pools' offer and a crew's day.
public struct DispatchInviteHelpExtras: Decodable, Sendable, Hashable {
    /// `favor` or `paid`.
    public let pool: String?
    public let offerText: String?
    /// The offer less the fee, for paid help.
    public let whatYouGetText: String?
    public let crewDay: DispatchCrewDayDTO?

    private enum CodingKeys: String, CodingKey {
        case pool
        case offerText = "offer_text"
        case whatYouGetText = "what_you_get_text"
        case crewDay = "crew_day"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        pool = c.lenient(String.self, forKey: .pool)
        offerText = c.lenient(String.self, forKey: .offerText)
        whatYouGetText = c.lenient(String.self, forKey: .whatYouGetText)
        crewDay = c.lenient(DispatchCrewDayDTO.self, forKey: .crewDay)
    }
}

/// The 2B keys of a draft answer: what paid help usually costs here, and a Crew Day to join.
public struct DispatchDraftHelpExtras: Decodable, Sendable, Hashable {
    public let priceHintText: String?
    public let crewDay: DispatchCrewDayDTO?

    private enum CodingKeys: String, CodingKey {
        case priceHint = "price_hint"
        case crewDay = "crew_day"
    }

    private enum HintKeys: String, CodingKey {
        case text
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let hint = try? c.nestedContainer(keyedBy: HintKeys.self, forKey: .priceHint)
        priceHintText = hint?.lenient(String.self, forKey: .text)
        crewDay = c.lenient(DispatchCrewDayDTO.self, forKey: .crewDay)
    }
}

/// `POST /api/dispatch/:id/route` and `/pay`: the dispatch, and a card hold to authorize first when there is one.
public struct DispatchPayAnswer: Decodable, Sendable {
    public let dispatch: DispatchDTO?
    public let sheet: DispatchPaymentSheetDTO?

    private enum CodingKeys: String, CodingKey {
        case dispatch, pay
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        dispatch = c.lenient(DispatchDTO.self, forKey: .dispatch)
        sheet = c.lenient(DispatchPaymentSheetDTO.self, forKey: .pay)
    }
}

/// Asking people, or starting or joining a Crew Day (route's 2B keys beside the frozen ones).
public struct DispatchPeopleRouteBody: Encodable, Sendable, Hashable {
    public var routeMode: String?
    public var offerCents: Int?
    public var selectedBusinessIds: [String]?
    public var crewDay: Bool?
    public var crewDayGroupId: String?
    public var preferredWindow: DispatchWindowDTO?

    private enum CodingKeys: String, CodingKey {
        case routeMode = "route_mode"
        case offerCents = "offer_cents"
        case selectedBusinessIds = "selected_business_ids"
        case crewDay = "crew_day"
        case crewDayGroupId = "crew_day_group_id"
        case preferredWindow = "preferred_window"
    }
}

/// Re-approving a moved Crew Day: the new terms only.
public struct DispatchReapproveBody: Encodable, Sendable, Hashable {
    public let termsDigest: String
    public let clientRequestId: String

    private enum CodingKeys: String, CodingKey {
        case termsDigest = "terms_digest"
        case clientRequestId = "client_request_id"
    }
}

/// A crew's view of its day (`GET /api/dispatch/crew-days/:groupId`).
public struct CrewDayHomesDTO: Decodable, Sendable, Hashable {
    public struct Home: Decodable, Sendable, Hashable, Identifiable {
        public let dispatchId: String
        public let areaLabel: String?
        public let status: String?
        public let priceText: String?
        public let distanceText: String?

        public var id: String {
            dispatchId
        }

        private enum CodingKeys: String, CodingKey {
            case status
            case dispatchId = "dispatch_id"
            case areaLabel = "area_label"
            case priceText = "price_text"
            case distanceText = "distance_text"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            guard let id = c.lenient(String.self, forKey: .dispatchId), !id.isEmpty else {
                throw DecodingError.dataCorruptedError(forKey: .dispatchId, in: c, debugDescription: "No dispatch")
            }
            dispatchId = id
            areaLabel = c.lenient(String.self, forKey: .areaLabel)
            status = c.lenient(String.self, forKey: .status)
            priceText = c.lenient(String.self, forKey: .priceText)
            distanceText = c.lenient(String.self, forKey: .distanceText)
        }
    }

    public let groupId: String?
    public let window: DispatchWindowDTO?
    public let categoryLabel: String?
    public let homes: [Home]

    private enum CodingKeys: String, CodingKey {
        case crewDay = "crew_day"
    }

    private enum DayKeys: String, CodingKey {
        case window, homes
        case groupId = "group_id"
        case categoryLabel = "category_label"
    }

    public init(from decoder: any Decoder) throws {
        let outer = try decoder.container(keyedBy: CodingKeys.self)
        let c = try outer.nestedContainer(keyedBy: DayKeys.self, forKey: .crewDay)
        groupId = c.lenient(String.self, forKey: .groupId)
        window = c.lenient(DispatchWindowDTO.self, forKey: .window)
        categoryLabel = c.lenient(String.self, forKey: .categoryLabel)
        homes = c.lossyList(Home.self, forKey: .homes)
    }
}

/// A crew moves its day (weather): every home approves the new date again.
public struct CrewDayRescheduleBody: Encodable, Sendable, Hashable {
    public let businessId: String
    public let window: DispatchWindowDTO
    public var reason: String?

    private enum CodingKeys: String, CodingKey {
        case window, reason
        case businessId = "business_id"
    }
}

public extension DispatchDTO {
    /// A favor or paid help: people asked privately, never quotes.
    var asksPeople: Bool {
        routeMode == "favor" || routeMode == "individual_paid"
    }
}
