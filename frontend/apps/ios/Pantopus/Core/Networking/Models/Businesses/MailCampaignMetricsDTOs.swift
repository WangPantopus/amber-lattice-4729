//
//  MailCampaignMetricsDTOs.swift
//  Pantopus
//
//  A mail campaign's numbers and the staff coupon scanner (Wave E).
//  Routes: `backend/routes/mailCampaignMoney.js`, `backend/routes/businessCoupons.js`.
//

import Foundation

// MARK: - Metrics

/// `GET …/metrics`: aggregate only. The bill and the coupons used are exact; what homes did is withheld under
/// `k_anonymity_min` homes, or when another number shown would give such a group away.
public struct MailCampaignMetricsDTO: Decodable, Sendable, Hashable {
    public let campaign: Campaign
    public let kAnonymityMin: Int
    public let funnel: [Step]
    public let redeemed: Redeemed?
    public let sales: Sales?
    /// Nil until the campaign is funded.
    public let budget: Budget?
    public let paperComparison: Paper?
    /// The line under the numbers; nil from an older server.
    public let privacyNote: String?
    /// The whole results page, written by the server; nil for a draft, a campaign that isn't paid for yet, or an older
    /// server.
    public let page: CampaignResultsPageDTO?

    public struct Campaign: Decodable, Sendable, Hashable {
        public let id: String
        public let name: String
        public let status: String
        public let format: String?
        public let startsAt: String?
        public let endsAt: String?
        public let canPause: Bool
        public let canResume: Bool
        public let canEnd: Bool

        /// A free note to the business's own customers: no budget, no coupon.
        public var isNote: Bool {
            format == "customer_note"
        }

        private enum CodingKeys: String, CodingKey {
            case id, name, status, format
            case startsAt = "starts_at"
            case endsAt = "ends_at"
            case canPause = "can_pause"
            case canResume = "can_resume"
            case canEnd = "can_end"
        }
    }

    public struct Cell: Decodable, Sendable, Hashable {
        public let count: Int?
        public let suppressed: Bool
    }

    public struct Step: Decodable, Sendable, Hashable, Identifiable {
        /// `delivered`, `opened`, `verified_read`, `clipped` or `redeemed`.
        public let key: String
        public let label: String
        public let count: Int?
        public let suppressed: Bool
        /// Percent of delivered, one decimal; nil for `delivered` and whenever a count is withheld.
        public let rateOfDelivered: Double?

        public var id: String {
            key
        }

        private enum CodingKeys: String, CodingKey {
            case key, label, count, suppressed
            case rateOfDelivered = "rate_of_delivered"
        }
    }

    public struct Redeemed: Decodable, Sendable, Hashable {
        public let online: Cell
        public let inStore: Cell

        private enum CodingKeys: String, CodingKey {
            case online
            case inStore = "in_store"
        }
    }

    public struct Sales: Decodable, Sendable, Hashable {
        public let attributedText: String?
        /// Attributed sales divided by spend, one decimal.
        public let roas: Double?
        public let costPerCustomerCents: Int?
        /// True for mail with no coupon (a postcard, a note): it has no sales to show.
        public let suppressed: Bool
        /// Uses with no amount, money booked and not collected, refunds: ready to show; nil when there is nothing to add.
        public let note: String?

        private enum CodingKeys: String, CodingKey {
            case roas, suppressed, note
            case attributedText = "attributed_text"
            case costPerCustomerCents = "cost_per_customer_cents"
        }
    }

    public struct Budget: Decodable, Sendable, Hashable {
        public let fundedCents: Int
        public let fundedText: String
        public let pricePerReadCents: Int
        public let totalReads: Int
        public let billedReads: Int
        public let releasedReads: Int
        public let spentCents: Int
        public let spentText: String
        public let remainingText: String
        public let refundableCents: Int
        /// What reached the card.
        public let refundedCents: Int?
        public let refundPendingCents: Int?
        /// Kept from a campaign ended unused within the hour.
        public let cancellationFeeCents: Int?
        /// Said in place of the line about the refund when the bank sent it back.
        public let refundNote: String?

        private enum CodingKeys: String, CodingKey {
            case fundedCents = "funded_cents"
            case fundedText = "funded_text"
            case pricePerReadCents = "price_per_read_cents"
            case totalReads = "total_reads"
            case billedReads = "billed_reads"
            case releasedReads = "released_reads"
            case spentCents = "spent_cents"
            case spentText = "spent_text"
            case remainingText = "remaining_text"
            case refundableCents = "refundable_cents"
            case refundedCents = "refunded_cents"
            case refundPendingCents = "refund_pending_cents"
            case cancellationFeeCents = "cancellation_fee_cents"
            case refundNote = "refund_note"
        }
    }

    public struct Paper: Decodable, Sendable, Hashable {
        public let paperCostText: String?
        public let savedText: String?
        public let suppressed: Bool

        private enum CodingKeys: String, CodingKey {
            case suppressed
            case paperCostText = "paper_cost_text"
            case savedText = "saved_text"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case campaign, funnel, redeemed, sales, budget, page
        case kAnonymityMin = "k_anonymity_min"
        case paperComparison = "paper_comparison"
        case privacyNote = "privacy_note"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        campaign = try c.decode(Campaign.self, forKey: .campaign)
        kAnonymityMin = try (c.decodeIfPresent(Int.self, forKey: .kAnonymityMin)) ?? 10
        funnel = try (c.decodeIfPresent([Step].self, forKey: .funnel)) ?? []
        redeemed = try c.decodeIfPresent(Redeemed.self, forKey: .redeemed)
        sales = try c.decodeIfPresent(Sales.self, forKey: .sales)
        budget = try c.decodeIfPresent(Budget.self, forKey: .budget)
        paperComparison = try c.decodeIfPresent(Paper.self, forKey: .paperComparison)
        privacyNote = try c.decodeIfPresent(String.self, forKey: .privacyNote)
        // One this app can't read leaves the numbers above, as before it had a page.
        page = try? c.decodeIfPresent(CampaignResultsPageDTO.self, forKey: .page)
    }
}

// MARK: - The staff scanner

/// `POST …/coupons/verify-qr` and `…/coupons/redeem` body: the scanned QR or the typed code, never both.
public struct CouponScanRequest: Encodable, Sendable {
    public let qrPayload: String?
    public let code: String?
    public let receiptSubtotalCents: Int?

    private enum CodingKeys: String, CodingKey {
        case code
        case qrPayload = "qr_payload"
        case receiptSubtotalCents = "receipt_subtotal_cents"
    }

    public init(qrPayload: String? = nil, code: String? = nil, receiptSubtotalCents: Int? = nil) {
        self.qrPayload = qrPayload
        self.code = code
        self.receiptSubtotalCents = receiptSubtotalCents
    }
}

/// `POST …/coupons/verify-qr` → `{ coupon }`. Nothing is written.
public struct CouponVerifyResponse: Decodable, Sendable, Hashable {
    public let coupon: ScannedCouponDTO
}

public struct ScannedCouponDTO: Decodable, Sendable, Hashable {
    public let redemptionId: String
    /// `valid`, `redeemed`, `expired`, `cancelled`, `in_checkout` or `online_only`.
    public let state: String
    /// "Valid · Single-use", "Already redeemed", "Expired", ...
    public let stateText: String
    public let offer: Offer
    public let redeemedAt: String?
    /// Present when a receipt subtotal was sent and the coupon is a percentage or an amount off.
    public let discount: Discount?
    /// Why it can't be used, for any state but `valid`; nil from an older server.
    public let refusal: CouponRefusalDTO?
    /// Up to three amounts to tap in place of typing: what this business usually sells for.
    public let usualAmountsCents: [Int]?

    public struct Offer: Decodable, Sendable, Hashable {
        public let name: String
        public let discountLabel: String?
        /// `percentage`, `fixed`, `free_item` or `bogo`.
        public let discountType: String?
        public let minPurchaseCents: Int?
        public let minPurchaseText: String?
        public let expiresAt: String?

        private enum CodingKeys: String, CodingKey {
            case name
            case discountLabel = "discount_label"
            case discountType = "discount_type"
            case minPurchaseCents = "min_purchase_cents"
            case minPurchaseText = "min_purchase_text"
            case expiresAt = "expires_at"
        }
    }

    public struct Discount: Decodable, Sendable, Hashable {
        public let ok: Bool
        public let discountText: String?
        public let netText: String?
        /// Why it can't be taken off this subtotal, when `ok` is false.
        public let text: String?
        public let refusal: CouponRefusalDTO?

        private enum CodingKeys: String, CodingKey {
            case ok, text, refusal
            case discountText = "discount_text"
            case netText = "net_text"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case state, offer, discount, refusal
        case usualAmountsCents = "usual_amounts_cents"
        case redemptionId = "redemption_id"
        case stateText = "state_text"
        case redeemedAt = "redeemed_at"
    }
}

/// Why the counter can't take a coupon, in the server's words, the same on every app.
public struct CouponRefusalDTO: Decodable, Sendable, Hashable {
    /// `min_purchase` goes back to the amount, `in_checkout` looks the same code up again, any other to a new scan.
    public let kind: String
    public let title: String
    public let body: String
    public let button: String

    public init(kind: String, title: String, body: String, button: String) {
        self.kind = kind
        self.title = title
        self.body = body
        self.button = button
    }
}

/// `POST …/coupons/redeem` answer: used up, once.
public struct CouponRedeemedDTO: Decodable, Sendable, Hashable {
    public let redeemed: Bool
    public let redeemedAt: String?
    public let discountText: String?
    /// "Redeemed · $6.12 off".
    public let headline: String

    private enum CodingKeys: String, CodingKey {
        case redeemed, headline
        case redeemedAt = "redeemed_at"
        case discountText = "discount_text"
    }
}

/// An error body from the coupon routes: `code`, and when it was used for `ALREADY_REDEEMED`.
public struct CouponErrorBody: Decodable, Sendable {
    public let error: String?
    public let code: String?
    public let redeemedAt: String?
    public let refusal: CouponRefusalDTO?

    private enum CodingKeys: String, CodingKey {
        case error, code, refusal
        case redeemedAt = "redeemed_at"
    }

    /// The body of a refused call, when it has one.
    public static func from(_ error: any Error) -> CouponErrorBody? {
        guard case let .clientError(_, message) = error as? APIError, let data = message?.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(CouponErrorBody.self, from: data)
    }
}
