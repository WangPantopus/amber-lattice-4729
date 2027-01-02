//
//  ServiceBookingDTOs.swift
//  Pantopus
//
//  Booking a business's service online (business Wave C, behind
//  `public_scheduling`): what its public page says about one, the owner's
//  switch for it, and the money on a booking. Every amount and line of words
//  is the server's.
//

import Foundation

/// `booking` on a catalog item: on the public page, where a time is picked and what is paid. Its other shape, on the
/// owner's own list, has none of these.
public struct CatalogItemBookingDTO: Decodable, Sendable, Hashable {
    public let pageSlug: String?
    public let eventTypeSlug: String?
    /// "$60.00 deposit now, $160.00 after", or "Pay after the visit".
    public let payText: String?
    /// What booking charges now; nil for nothing.
    public let payNowCents: Int?

    private enum CodingKeys: String, CodingKey {
        case pageSlug = "page_slug"
        case eventTypeSlug = "event_type_slug"
        case payText = "pay_text"
        case payNowCents = "pay_now_cents"
    }

    /// Something is paid when booking.
    public var takesMoney: Bool {
        payNowCents != nil
    }

    public init(from decoder: any Decoder) throws {
        // Never the reason a whole page can't be read.
        let c = try? decoder.container(keyedBy: CodingKeys.self)
        pageSlug = c?.lenient(String.self, forKey: .pageSlug)
        eventTypeSlug = c?.lenient(String.self, forKey: .eventTypeSlug)
        payText = c?.lenient(String.self, forKey: .payText)
        payNowCents = c?.lenient(Int.self, forKey: .payNowCents)
    }
}

// MARK: - The owner's switch

/// `GET` and `POST /api/businesses/:id/catalog/items/:itemId/booking` → `{ booking }`.
public struct ServiceBookingResponse: Decodable, Sendable, Hashable {
    public let booking: ServiceBookingDTO
    /// After a change, a sentence to show once.
    public let note: String?
}

public struct ServiceBookingDTO: Decodable, Sendable, Hashable {
    /// One way the customer can pay, one place it can be done, or one rule for when they cancel.
    public struct PayChoice: Decodable, Sendable, Hashable, Identifiable {
        public let key: String
        public let label: String
        public let detail: String?
        public let available: Bool
        public let whyNot: String?
        public let minCents: Int?
        public let maxCents: Int?
        /// A way to pay that takes money when they book: what comes back if they cancel is chosen with it.
        public let asksCancel: Bool

        private enum CodingKeys: String, CodingKey {
            case key, label, detail, available
            case asksCancel = "asks_cancel"
            case whyNot = "why_not"
            case minCents = "min_cents"
            case maxCents = "max_cents"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            key = try c.decode(String.self, forKey: .key)
            label = try c.decode(String.self, forKey: .label)
            detail = c.lenient(String.self, forKey: .detail)
            available = c.lenient(Bool.self, forKey: .available) ?? true
            whyNot = c.lenient(String.self, forKey: .whyNot)
            minCents = c.lenient(Int.self, forKey: .minCents)
            maxCents = c.lenient(Int.self, forKey: .maxCents)
            asksCancel = c.lenient(Bool.self, forKey: .asksCancel) ?? false
        }

        public var id: String {
            key
        }
    }

    /// Why it can't be switched on now.
    public struct Blocked: Decodable, Sendable, Hashable {
        /// `PAGE_PAUSED` and `PAGE_OFF`: it is on, and customers can't book.
        public let code: String?
        public let text: String
        /// `hours` · `location` · `payouts` · `service`: what mends it.
        public let fix: String?
    }

    public let on: Bool
    public let canChange: Bool
    public let blocked: Blocked?
    public let pay: String?
    public let payChoices: [PayChoice]
    public let depositCents: Int?
    public let requiresApproval: Bool
    public let hoursText: String?
    /// `business` · `customer`: where it is done; nil for a phone or video call.
    public let place: String?
    public let placeChoices: [PayChoice]
    /// What a customer who cancels gets back; none from a server that doesn't say.
    public let cancel: String?
    public let cancelChoices: [PayChoice]
    /// What it needs of the business's rooms and equipment; nil from a server that doesn't know them.
    public var needs: ServiceNeedsDTO?
    /// What else customers can do with it; nil where there is nothing to choose, and from a server that doesn't say.
    public let ways: ServiceWaysSheetDTO?
    /// Several people share one start; nil from a server that doesn't say.
    public var isClass: Bool?

    private enum CodingKeys: String, CodingKey {
        case on, blocked, pay, cancel, needs, ways
        case cancelChoices = "cancel_choices"
        case place = "where"
        case placeChoices = "where_choices"
        case isClass = "is_class"
        case canChange = "can_change"
        case payChoices = "pay_choices"
        case depositCents = "deposit_cents"
        case requiresApproval = "requires_approval"
        case hoursText = "hours_text"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        on = c.lenient(Bool.self, forKey: .on) ?? false
        canChange = c.lenient(Bool.self, forKey: .canChange) ?? false
        blocked = c.lenient(Blocked.self, forKey: .blocked)
        pay = c.lenient(String.self, forKey: .pay)
        payChoices = c.lossyList(PayChoice.self, forKey: .payChoices)
        depositCents = c.lenient(Int.self, forKey: .depositCents)
        requiresApproval = c.lenient(Bool.self, forKey: .requiresApproval) ?? false
        hoursText = c.lenient(String.self, forKey: .hoursText)
        place = c.lenient(String.self, forKey: .place)
        placeChoices = c.lossyList(PayChoice.self, forKey: .placeChoices)
        cancel = c.lenient(String.self, forKey: .cancel)
        cancelChoices = c.lossyList(PayChoice.self, forKey: .cancelChoices)
        needs = c.lenient(ServiceNeedsDTO.self, forKey: .needs)
        ways = c.lenient(ServiceWaysSheetDTO.self, forKey: .ways)
        isClass = c.lenient(Bool.self, forKey: .isClass)
    }
}

/// `POST …/booking` body. A field left out keeps its value.
public struct ServiceBookingRequest: Encodable, Sendable, Hashable {
    public let on: Bool
    public let pay: String?
    public let depositCents: Int?
    public let requiresApproval: Bool?
    public var place: String?
    public var cancel: String?
    /// The whole choice, only when it was changed.
    public var needs: [ServiceNeedDTO]?

    private enum CodingKeys: String, CodingKey {
        case on, pay, cancel, needs
        case place = "where"
        case depositCents = "deposit_cents"
        case requiresApproval = "requires_approval"
    }
}

// MARK: - The money on a booking

/// `money` on a booking, worded for whoever reads it; nil when no money is involved.
public struct BookingMoneyDTO: Decodable, Sendable, Hashable {
    /// "$60.00 deposit paid · $160.00 to pay after"
    public let text: String?
    /// What is left, as it reads and in cents.
    public let balanceText: String?
    public let balanceCents: Int?
    /// `none` · `not_billed` · `billed` · `paid`.
    public let balanceState: String?
    public let balanceInvoiceId: String?
    /// The customer's: where a payment link is paid, in the browser.
    public let payUrl: String?
    /// What was paid to book, and what came back of it.
    public let paidCents: Int?
    public let paidText: String?
    public let refundedCents: Int?
    /// "$60.00": what the customer who reads this can pay now to keep the time; nil when they can't.
    public let payNowText: String?

    private enum CodingKeys: String, CodingKey {
        case text
        case payNowText = "pay_now_text"
        case paidCents = "paid_cents"
        case paidText = "paid_text"
        case refundedCents = "refunded_cents"
        case payUrl = "pay_url"
        case balanceText = "balance_text"
        case balanceCents = "balance_cents"
        case balanceState = "balance_state"
        case balanceInvoiceId = "balance_invoice_id"
    }

    public init(from decoder: any Decoder) throws {
        let c = try? decoder.container(keyedBy: CodingKeys.self)
        text = c?.lenient(String.self, forKey: .text)
        balanceText = c?.lenient(String.self, forKey: .balanceText)
        balanceCents = c?.lenient(Int.self, forKey: .balanceCents)
        balanceState = c?.lenient(String.self, forKey: .balanceState)
        balanceInvoiceId = c?.lenient(String.self, forKey: .balanceInvoiceId)
        payUrl = c?.lenient(String.self, forKey: .payUrl)
        paidCents = c?.lenient(Int.self, forKey: .paidCents)
        paidText = c?.lenient(String.self, forKey: .paidText)
        refundedCents = c?.lenient(Int.self, forKey: .refundedCents)
        payNowText = c?.lenient(String.self, forKey: .payNowText)
    }

    /// The bill for what's left, while it waits to be paid.
    public var billToPay: String? {
        balanceState == "billed" ? balanceInvoiceId : nil
    }

    /// Where the bill is paid: the invoice, or a payment link. Both open in the app. Nil when nothing waits.
    public var payPlace: URL? {
        if let bill = billToPay { return URL(string: "pantopus://invoices/\(bill)") }
        return payUrl.flatMap(URL.init(string:)).flatMap { ["http", "https"].contains($0.scheme?.lowercased() ?? "") ? $0 : nil }
    }
}

/// `actions` on the business's booking: a button shows only when true.
public struct BookingHostActionsDTO: Decodable, Sendable, Hashable {
    public let complete: Bool
    public let collectBalance: Bool
    /// The guest has no account to bill: they are sent a payment link instead.
    public let payLink: Bool
    public let approve: Bool
    public let decline: Bool
    public let cancel: Bool
    public let reschedule: Bool
    public let reassign: Bool
    public let noShow: Bool

    private enum CodingKeys: String, CodingKey {
        case approve, decline, cancel, reschedule, reassign
        case noShow = "no_show"
        case complete
        case collectBalance = "collect_balance"
        case payLink = "pay_link"
    }

    public init(from decoder: any Decoder) throws {
        let c = try? decoder.container(keyedBy: CodingKeys.self)
        complete = c?.lenient(Bool.self, forKey: .complete) ?? false
        collectBalance = c?.lenient(Bool.self, forKey: .collectBalance) ?? false
        payLink = c?.lenient(Bool.self, forKey: .payLink) ?? false
        approve = c?.lenient(Bool.self, forKey: .approve) ?? false
        decline = c?.lenient(Bool.self, forKey: .decline) ?? false
        cancel = c?.lenient(Bool.self, forKey: .cancel) ?? false
        reschedule = c?.lenient(Bool.self, forKey: .reschedule) ?? false
        reassign = c?.lenient(Bool.self, forKey: .reassign) ?? false
        noShow = c?.lenient(Bool.self, forKey: .noShow) ?? false
    }
}

/// The business a customer's own booking is with.
public struct BookingBusinessDTO: Decodable, Sendable, Hashable {
    public let id: String?
    public let name: String?

    private enum CodingKeys: String, CodingKey {
        case id, name
    }

    public init(from decoder: any Decoder) throws {
        let c = try? decoder.container(keyedBy: CodingKeys.self)
        id = c?.lenient(String.self, forKey: .id)
        name = c?.lenient(String.self, forKey: .name)
    }
}

/// What the payment link form opens with, for a guest with no account.
public struct BookingPayLinkDTO: Decodable, Sendable, Hashable {
    public let bookingId: String?
    public let amountCents: Int?
    /// "Deep clean, Dec 14": the payer reads it.
    public let label: String?
    /// A walk-in, whom no link can be sent to: the code is shown at the shop.
    public let atShop: Bool

    private enum CodingKeys: String, CodingKey {
        case bookingId = "booking_id"
        case amountCents = "amount_cents"
        case atShop = "at_shop"
        case label
    }

    public init(from decoder: any Decoder) throws {
        let c = try? decoder.container(keyedBy: CodingKeys.self)
        atShop = c?.lenient(Bool.self, forKey: .atShop) ?? false
        bookingId = c?.lenient(String.self, forKey: .bookingId)
        amountCents = c?.lenient(Int.self, forKey: .amountCents)
        label = c?.lenient(String.self, forKey: .label)
    }
}

/// `POST /api/scheduling/bookings/:id/collect-balance` body.
public struct CollectBalanceRequest: Encodable, Sendable, Hashable {
    public let clientRequestId: String
    /// The sum the person was shown. When another one is left by now, nothing is sent: `BalanceChangedBody`.
    public let expectedBalanceCents: Int?

    private enum CodingKeys: String, CodingKey {
        case clientRequestId = "client_request_id"
        case expectedBalanceCents = "expected_balance_cents"
    }
}

/// 409 `BALANCE_CHANGED`: nothing was billed, and `money` is how the booking stands now.
public struct BalanceChangedBody: Decodable, Sendable, Hashable {
    public let error: String
    public let money: BookingMoneyDTO

    public static func money(from error: any Error) -> BookingMoneyDTO? {
        guard let data = MoneyErrorBody.rawBody(of: error)?.data(using: .utf8),
              let body = try? JSONDecoder().decode(Self.self, from: data), body.error == "BALANCE_CHANGED"
        else { return nil }
        return body.money
    }
}

/// `POST …/collect-balance` → `{ invoice_id, money }`.
public struct CollectBalanceResponse: Decodable, Sendable, Hashable {
    public let invoiceId: String?

    private enum CodingKeys: String, CodingKey {
        case invoiceId = "invoice_id"
    }
}

/// `POST /api/scheduling/my-bookings/:bookingId/manage` → `{ manageToken }`.
public struct MyBookingManageResponse: Decodable, Sendable, Hashable {
    public let manageToken: String
}

/// `POST /api/public/booking/:manageToken/pay` → `{ booking, paid, clientSecret }`.
public struct BookingPayResponse: Decodable, Sendable, Hashable {
    public struct Booking: Decodable, Sendable, Hashable {
        public let id: String
    }

    public let booking: Booking
    /// Already paid, or the card is held until the business says yes.
    public let paid: Bool?
    public let clientSecret: String?
}

/// What a cancelled booking gives its customer back.
public struct BookingCancellationDTO: Decodable, Sendable, Hashable {
    /// `succeeded` | `pending` (still on its way) | `not_required` | `needs_review` | `unavailable` (not known now).
    public let status: String?
    /// "Your booking is cancelled. We sent $60.00 back to your card…": written for the customer.
    public let message: String?
    /// Still on its way: cancelling again tries again.
    public let canRetry: Bool
    /// The same, written for the business that cancelled it ("Priya's $60.00 refund hasn't gone through yet. We'll keep
    /// trying, and you can try again here."): only in the answer to a business's cancel.
    public let businessMessage: String?
    /// What "Contact Pantopus support" in either sentence opens (a `mailto:`); nil when neither says it.
    public let supportUrl: URL?

    private enum CodingKeys: String, CodingKey {
        case status, message
        case canRetry = "can_retry"
        case businessMessage = "business_message"
        case supportUrl = "support_url"
    }

    public init(from decoder: any Decoder) throws {
        let c = try? decoder.container(keyedBy: CodingKeys.self)
        status = c?.lenient(String.self, forKey: .status)
        message = c?.lenient(String.self, forKey: .message)
        canRetry = c?.lenient(Bool.self, forKey: .canRetry) ?? false
        businessMessage = c?.lenient(String.self, forKey: .businessMessage)
        supportUrl = c?.lenient(String.self, forKey: .supportUrl).flatMap(URL.init(string:))
    }
}

/// `POST /api/public/booking/:manageToken/confirm-payment` → `{ booking, paid }`.
public struct BookingPaymentConfirmResponse: Decodable, Sendable, Hashable {
    public let booking: BookingPayResponse.Booking
    public let paid: Bool?
}
