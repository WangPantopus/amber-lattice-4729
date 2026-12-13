//
//  MailCampaignDTOs.swift
//  Pantopus
//
//  A business's mail campaigns (Wave E): drafts, the k-anonymous reach
//  estimate, funding, the campaign's numbers and the staff coupon scanner.
//  Routes: `backend/routes/mailCampaigns.js`, `backend/routes/mailCampaignMoney.js`,
//  `backend/routes/businessCoupons.js`. Shapes follow
//  `frontend/packages/api/src/endpoints/mailCampaigns.ts`, `mailCampaignMoney.ts`
//  and `mailCoupons.ts`. Reach, budgets, refunds and counts are the server's;
//  the app never works them out.
//

import Foundation

// MARK: - Reach

/// `POST …/mail-campaigns/estimate-reach` body.
public struct MailReachRequest: Encodable, Sendable {
    public let audienceMode: String
    public let businessLocationId: String?
    public let radiusMiles: Double?
    public let zipcodes: [String]?
    public let audienceSegment: String?
    public let budgetTotalCents: Int?

    private enum CodingKeys: String, CodingKey {
        case zipcodes
        case audienceMode = "audience_mode"
        case businessLocationId = "business_location_id"
        case radiusMiles = "radius_miles"
        case audienceSegment = "audience_segment"
        case budgetTotalCents = "budget_total_cents"
    }

    public init(
        audienceMode: String,
        businessLocationId: String? = nil,
        radiusMiles: Double? = nil,
        zipcodes: [String]? = nil,
        audienceSegment: String? = nil,
        budgetTotalCents: Int? = nil
    ) {
        self.audienceMode = audienceMode
        self.businessLocationId = businessLocationId
        self.radiusMiles = radiusMiles
        self.zipcodes = zipcodes
        self.audienceSegment = audienceSegment
        self.budgetTotalCents = budgetTotalCents
    }
}

/// `{ estimate }`: a neighborhood audience (with or without a number) or a free note's own customers.
public struct MailReachResponse: Decodable, Sendable, Hashable {
    public let estimate: MailReachEstimateDTO
}

public struct MailReachEstimateDTO: Decodable, Sendable, Hashable {
    public let audienceMode: String
    /// Under the 25-home floor: no number is given at all.
    public let belowFloor: Bool
    public let canLaunch: Bool
    public let floor: Int?
    /// Verified homes, rounded to the nearest ten.
    public let reach: Int?
    /// "~680 verified homes".
    public let reachText: String?
    public let message: String?
    public let estimatedReads: Reads?
    public let usps: Paper?
    public let pantopus: Digital?
    // A free note's audience.
    public let recipientsText: String?
    public let sendsLeft: Int?
    public let sendsPerWindow: Int?
    public let windowDays: Int?

    public struct Reads: Decodable, Sendable, Hashable {
        public let low: Int
        public let high: Int
    }

    public struct Paper: Decodable, Sendable, Hashable {
        public let perHomeCents: Int
        public let totalText: String

        private enum CodingKeys: String, CodingKey {
            case perHomeCents = "per_home_cents"
            case totalText = "total_text"
        }
    }

    public struct Digital: Decodable, Sendable, Hashable {
        public let pricePerReadCents: Int
        public let maxBudgetText: String
        public let budgetCents: Int
        public let budgetReads: Int
        public let savingsPct: Int

        private enum CodingKeys: String, CodingKey {
            case pricePerReadCents = "price_per_read_cents"
            case maxBudgetText = "max_budget_text"
            case budgetCents = "budget_cents"
            case budgetReads = "budget_reads"
            case savingsPct = "savings_pct"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            pricePerReadCents = try (c.decodeIfPresent(Int.self, forKey: .pricePerReadCents)) ?? 20
            maxBudgetText = try (c.decodeIfPresent(String.self, forKey: .maxBudgetText)) ?? ""
            budgetCents = try (c.decodeIfPresent(Int.self, forKey: .budgetCents)) ?? 0
            budgetReads = try (c.decodeIfPresent(Int.self, forKey: .budgetReads)) ?? 0
            savingsPct = try Int((c.decodeIfPresent(Double.self, forKey: .savingsPct)) ?? 0)
        }
    }

    private enum CodingKeys: String, CodingKey {
        case floor, reach, message, usps, pantopus
        case audienceMode = "audience_mode"
        case belowFloor = "below_floor"
        case canLaunch = "can_launch"
        case reachText = "reach_text"
        case estimatedReads = "estimated_reads"
        case recipientsText = "recipients_text"
        case sendsLeft = "sends_left"
        case sendsPerWindow = "sends_per_window"
        case windowDays = "window_days"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        audienceMode = try (c.decodeIfPresent(String.self, forKey: .audienceMode)) ?? "radius"
        belowFloor = try (c.decodeIfPresent(Bool.self, forKey: .belowFloor)) ?? false
        canLaunch = try (c.decodeIfPresent(Bool.self, forKey: .canLaunch)) ?? false
        floor = try c.decodeIfPresent(Int.self, forKey: .floor)
        reach = try c.decodeIfPresent(Int.self, forKey: .reach)
        reachText = try c.decodeIfPresent(String.self, forKey: .reachText)
        message = try c.decodeIfPresent(String.self, forKey: .message)
        estimatedReads = try c.decodeIfPresent(Reads.self, forKey: .estimatedReads)
        usps = try c.decodeIfPresent(Paper.self, forKey: .usps)
        pantopus = try c.decodeIfPresent(Digital.self, forKey: .pantopus)
        recipientsText = try c.decodeIfPresent(String.self, forKey: .recipientsText)
        sendsLeft = try c.decodeIfPresent(Int.self, forKey: .sendsLeft)
        sendsPerWindow = try c.decodeIfPresent(Int.self, forKey: .sendsPerWindow)
        windowDays = try c.decodeIfPresent(Int.self, forKey: .windowDays)
    }
}

// MARK: - Drafts

/// `POST` / `PATCH …/mail-campaigns` body. Left-out fields keep what the draft has.
public struct MailCampaignInput: Encodable, Sendable {
    public var name: String?
    /// `coupon`, `postcard` or `customer_note`.
    public var format: String
    /// `radius`, `zipcodes`, or `own_customers` (with `customer_note`, and only with it).
    public var audienceMode: String
    public var businessLocationId: String?
    public var radiusMiles: Double?
    public var zipcodes: [String]?
    public var audienceSegment: String?
    /// $25 to $5,000 in cents; 0 for a customer note.
    public var budgetTotalCents: Int?
    /// YYYY-MM-DD, the delivery morning; left out, the next morning round.
    public var deliverOn: String?
    public var expiresInDays: Int?
    public var creative: Creative
    public var offer: Offer?

    public struct Creative: Encodable, Sendable {
        public var headline: String
        public var subline: String?
        public var body: String?
        /// Left out, the server writes plain fine print from the offer and its dates.
        public var finePrint: String?

        private enum CodingKeys: String, CodingKey {
            case headline, subline, body
            case finePrint = "fine_print"
        }

        public init(headline: String, subline: String? = nil, body: String? = nil, finePrint: String? = nil) {
            self.headline = headline
            self.subline = subline
            self.body = body
            self.finePrint = finePrint
        }
    }

    public struct Offer: Encodable, Sendable {
        /// `percentage`, `fixed`, `free_item` or `bogo`.
        public var discountType: String
        /// A percentage (1 to 100) for `percentage`; cents for `fixed`.
        public var discountValue: Int?
        public var itemLabel: String?
        public var minPurchaseCents: Int?
        /// `both`, `online` or `instore`.
        public var redemptionMode: String
        public var codePrefix: String?
        public var orderTarget: OrderTarget?

        public struct OrderTarget: Encodable, Sendable {
            public var type: String
            public var id: String?

            public init(type: String, id: String? = nil) {
                self.type = type
                self.id = id
            }
        }

        private enum CodingKeys: String, CodingKey {
            case discountType = "discount_type"
            case discountValue = "discount_value"
            case itemLabel = "item_label"
            case minPurchaseCents = "min_purchase_cents"
            case redemptionMode = "redemption_mode"
            case codePrefix = "code_prefix"
            case orderTarget = "order_target"
        }

        public init(
            discountType: String,
            discountValue: Int? = nil,
            itemLabel: String? = nil,
            minPurchaseCents: Int? = nil,
            redemptionMode: String = "both",
            codePrefix: String? = nil,
            orderTarget: OrderTarget? = nil
        ) {
            self.discountType = discountType
            self.discountValue = discountValue
            self.itemLabel = itemLabel
            self.minPurchaseCents = minPurchaseCents
            self.redemptionMode = redemptionMode
            self.codePrefix = codePrefix
            self.orderTarget = orderTarget
        }
    }

    private enum CodingKeys: String, CodingKey {
        case name, format, zipcodes, creative, offer
        case audienceMode = "audience_mode"
        case businessLocationId = "business_location_id"
        case radiusMiles = "radius_miles"
        case audienceSegment = "audience_segment"
        case budgetTotalCents = "budget_total_cents"
        case deliverOn = "deliver_on"
        case expiresInDays = "expires_in_days"
    }

    public init(
        name: String? = nil,
        format: String,
        audienceMode: String,
        businessLocationId: String? = nil,
        radiusMiles: Double? = nil,
        zipcodes: [String]? = nil,
        audienceSegment: String? = nil,
        budgetTotalCents: Int? = nil,
        deliverOn: String? = nil,
        expiresInDays: Int? = nil,
        creative: Creative,
        offer: Offer? = nil
    ) {
        self.name = name
        self.format = format
        self.audienceMode = audienceMode
        self.businessLocationId = businessLocationId
        self.radiusMiles = radiusMiles
        self.zipcodes = zipcodes
        self.audienceSegment = audienceSegment
        self.budgetTotalCents = budgetTotalCents
        self.deliverOn = deliverOn
        self.expiresInDays = expiresInDays
        self.creative = creative
        self.offer = offer
    }
}

/// A campaign as the draft routes answer it.
public struct MailCampaignDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    /// `draft`, `funding_pending`, `funded`, `scheduled`, `dispatching`, `active`, `paused`, `budget_exhausted`,
    /// `settling`, `completed`, `cancelled` or `disputed`.
    public let status: String
    public let editable: Bool
    public let format: String
    public let audienceMode: String
    public let radiusMiles: Double?
    public let zipcodes: [String]
    public let deliverAt: String?
    public let expiresAt: String?
    public let budgetTotalCents: Int
    public let pricePerReadCents: Int
    public let maxReads: Int
    /// Rounded to the nearest ten; nil while the area is under the 25-home floor.
    public let reachEstimate: Int?
    public let canLaunch: Bool
    public let creative: Creative
    public let deliveredCount: Int

    public struct Creative: Decodable, Sendable, Hashable {
        public let headline: String?
        public let subline: String?
        public let body: String?
        public let finePrint: String?
        public let offer: Offer?

        public struct Offer: Decodable, Sendable, Hashable {
            public let discountType: String?
            public let minPurchaseCents: Int?
            public let redemptionMode: String?
            /// "25% OFF".
            public let pill: String?

            private enum CodingKeys: String, CodingKey {
                case pill
                case discountType = "discount_type"
                case minPurchaseCents = "min_purchase_cents"
                case redemptionMode = "redemption_mode"
            }
        }

        private enum CodingKeys: String, CodingKey {
            case headline, subline, body, offer
            case finePrint = "fine_print"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, status, editable, format, zipcodes, creative
        case audienceMode = "audience_mode"
        case radiusMiles = "radius_miles"
        case deliverAt = "deliver_at"
        case expiresAt = "expires_at"
        case budgetTotalCents = "budget_total_cents"
        case pricePerReadCents = "price_per_read_cents"
        case maxReads = "max_reads"
        case reachEstimate = "reach_estimate"
        case canLaunch = "can_launch"
        case deliveredCount = "delivered_count"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try (c.decodeIfPresent(String.self, forKey: .name)) ?? "Campaign"
        status = try (c.decodeIfPresent(String.self, forKey: .status)) ?? "draft"
        editable = try (c.decodeIfPresent(Bool.self, forKey: .editable)) ?? false
        format = try (c.decodeIfPresent(String.self, forKey: .format)) ?? "coupon"
        audienceMode = try (c.decodeIfPresent(String.self, forKey: .audienceMode)) ?? "radius"
        radiusMiles = try c.decodeIfPresent(Double.self, forKey: .radiusMiles)
        zipcodes = try (c.decodeIfPresent([String].self, forKey: .zipcodes)) ?? []
        deliverAt = try c.decodeIfPresent(String.self, forKey: .deliverAt)
        expiresAt = try c.decodeIfPresent(String.self, forKey: .expiresAt)
        budgetTotalCents = try (c.decodeIfPresent(Int.self, forKey: .budgetTotalCents)) ?? 0
        pricePerReadCents = try (c.decodeIfPresent(Int.self, forKey: .pricePerReadCents)) ?? 20
        maxReads = try (c.decodeIfPresent(Int.self, forKey: .maxReads)) ?? 0
        reachEstimate = try c.decodeIfPresent(Int.self, forKey: .reachEstimate)
        canLaunch = try (c.decodeIfPresent(Bool.self, forKey: .canLaunch)) ?? false
        creative = try c.decode(Creative.self, forKey: .creative)
        deliveredCount = try (c.decodeIfPresent(Int.self, forKey: .deliveredCount)) ?? 0
    }
}

/// `GET …/mail-campaigns` → `{ campaigns, total }`, newest first.
public struct MailCampaignListResponse: Decodable, Sendable, Hashable {
    public let campaigns: [MailCampaignDTO]
}

/// `POST` / `PATCH …/mail-campaigns` → `{ campaign }`; `send-note` adds `recipients` and `sends_left`.
public struct MailCampaignResponse: Decodable, Sendable, Hashable {
    public let campaign: MailCampaignDTO
    public let recipients: Int?
    public let sendsLeft: Int?

    private enum CodingKeys: String, CodingKey {
        case campaign, recipients
        case sendsLeft = "sends_left"
    }
}

// MARK: - Funding and lifecycle

/// `POST …/fund` body. The same id returns the same sheet.
public struct MailCampaignFundRequest: Encodable, Sendable {
    public let clientRequestId: String

    private enum CodingKeys: String, CodingKey {
        case clientRequestId = "client_request_id"
    }

    public init(clientRequestId: String) {
        self.clientRequestId = clientRequestId
    }
}

/// `POST …/fund` answer: the Stripe payment sheet for the prepaid budget.
public struct MailCampaignFundingSheetDTO: Decodable, Sendable, Hashable {
    public let clientSecret: String?
    public let paymentIntentId: String?
    public let amountText: String?
    public let reads: Int?
    public let customerId: String?
    public let ephemeralKey: String?
    public let publishableKey: String?

    private enum CodingKeys: String, CodingKey {
        case reads
        case clientSecret = "client_secret"
        case paymentIntentId = "payment_intent_id"
        case amountText = "amount_text"
        case customerId = "customer_id"
        case ephemeralKey = "ephemeral_key"
        case publishableKey = "publishable_key"
    }

    public var sheetParams: PaymentIntentSheetParams {
        PaymentIntentSheetParams(
            clientSecret: clientSecret,
            paymentIntentId: paymentIntentId,
            customer: customerId,
            ephemeralKey: ephemeralKey,
            publishableKey: publishableKey
        )
    }
}

/// `POST …/confirm-funding` answer.
public struct MailCampaignFundingResultDTO: Decodable, Sendable, Hashable {
    /// `funded`, `processing` (a bank debit that hasn't cleared) or `unpaid`.
    public let funding: String
    /// The content check: `passed`, `pending`, `rejected` (refunded in full) or nil.
    public let review: String?
    public let refunded: Bool?
}

/// `POST …/pause | resume | end` answer.
public struct MailCampaignLifecycleDTO: Decodable, Sendable, Hashable {
    /// After `end`: what goes back to the card, and when.
    public let refund: Refund?

    public struct Refund: Decodable, Sendable, Hashable {
        public let estimatedText: String
        public let after: String?

        private enum CodingKeys: String, CodingKey {
            case after
            case estimatedText = "estimated_text"
        }
    }
}

// MARK: - Metrics

/// `GET …/metrics`: aggregate only; a cell under `k_anonymity_min` homes is withheld.
public struct MailCampaignMetricsDTO: Decodable, Sendable, Hashable {
    public let campaign: Campaign
    public let kAnonymityMin: Int
    public let funnel: [Step]
    public let redeemed: Redeemed?
    public let sales: Sales?
    /// Nil until the campaign is funded.
    public let budget: Budget?
    public let paperComparison: Paper?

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
        public let suppressed: Bool

        private enum CodingKeys: String, CodingKey {
            case roas, suppressed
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
        case campaign, funnel, redeemed, sales, budget
        case kAnonymityMin = "k_anonymity_min"
        case paperComparison = "paper_comparison"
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

    public struct Offer: Decodable, Sendable, Hashable {
        public let name: String
        public let discountLabel: String?
        public let minPurchaseCents: Int?
        public let minPurchaseText: String?
        public let expiresAt: String?

        private enum CodingKeys: String, CodingKey {
            case name
            case discountLabel = "discount_label"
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

        private enum CodingKeys: String, CodingKey {
            case ok, text
            case discountText = "discount_text"
            case netText = "net_text"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case state, offer, discount
        case redemptionId = "redemption_id"
        case stateText = "state_text"
        case redeemedAt = "redeemed_at"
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

    private enum CodingKeys: String, CodingKey {
        case error, code
        case redeemedAt = "redeemed_at"
    }

    /// The body of a refused call, when it has one.
    public static func from(_ error: any Error) -> CouponErrorBody? {
        guard case let .clientError(_, message) = error as? APIError, let data = message?.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(CouponErrorBody.self, from: data)
    }
}
