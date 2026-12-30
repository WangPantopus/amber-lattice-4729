//
//  MailCampaignComposerDTOs.swift
//  Pantopus
//
//  Reopening a mail campaign's composer (Wave E): `composer` on every campaign is what the composer was told, every
//  key present, and `GET …/mail-campaigns/order-targets` lists the checkouts a coupon can open.
//  Routes: `backend/routes/mailCampaigns.js`, `backend/routes/upload.js`.
//

import Foundation

/// `composer` on a campaign: the body a save would send, null where nothing was chosen.
public struct MailCampaignComposerDTO: Decodable, Sendable, Hashable {
    /// What the business wanted from it (`MailComposerHelpDTO.Goal.key`).
    public let goal: String?
    /// The item it is there to sell; nil for none, and from an older server.
    public let sellItemId: String?
    public let pausesWhenSoldOut: Bool
    /// The headline that item brought.
    public let itemHeadline: String?
    public let format: String
    public let audienceMode: String
    public let audienceSegment: String?
    public let businessLocationId: String?
    public let radiusMiles: Double?
    public let zipcodes: [String]
    public let budgetTotalCents: Int
    /// The chosen delivery morning (YYYY-MM-DD in the location's time zone); nil for the next round.
    public let deliverOn: String?
    /// One of the two is set: days after delivery, or a custom last day (YYYY-MM-DD).
    public let expiresInDays: Int?
    public let expiresOn: String?
    public let creative: Creative
    /// Nil unless the format is `coupon`.
    public let offer: Offer?

    public struct Creative: Decodable, Sendable, Hashable {
        public let headline: String?
        public let subline: String?
        public let body: String?
        public let heroImageUrl: String?
        public let cta: MailCampaignInput.Creative.CallToAction?
        /// The business's own fine print; nil while the server writes it.
        public let finePrint: String?

        private enum CodingKeys: String, CodingKey {
            case headline, subline, body, cta
            case heroImageUrl = "hero_image_url"
            case finePrint = "fine_print"
        }
    }

    public struct Offer: Decodable, Sendable, Hashable {
        public let discountType: String
        /// A percentage (1 to 100), or cents for `fixed`; nil for `free_item` and `bogo`.
        public let discountValue: Int?
        public let itemLabel: String?
        public let minPurchaseCents: Int?
        public let redemptionMode: String?
        public let codePrefix: String?
        public let orderTarget: Target?

        public struct Target: Decodable, Sendable, Hashable {
            public let type: String
            public let id: String?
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
    }

    private enum CodingKeys: String, CodingKey {
        case goal, format, zipcodes, creative, offer
        case sellItemId = "sell_item_id"
        case pausesWhenSoldOut = "pause_when_sold_out"
        case itemHeadline = "item_headline"
        case audienceMode = "audience_mode"
        case audienceSegment = "audience_segment"
        case businessLocationId = "business_location_id"
        case radiusMiles = "radius_miles"
        case budgetTotalCents = "budget_total_cents"
        case deliverOn = "deliver_on"
        case expiresInDays = "expires_in_days"
        case expiresOn = "expires_on"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        goal = try c.decodeIfPresent(String.self, forKey: .goal)
        sellItemId = try c.decodeIfPresent(String.self, forKey: .sellItemId)
        pausesWhenSoldOut = try (c.decodeIfPresent(Bool.self, forKey: .pausesWhenSoldOut)) ?? false
        itemHeadline = try c.decodeIfPresent(String.self, forKey: .itemHeadline)
        format = try c.decode(String.self, forKey: .format)
        audienceMode = try (c.decodeIfPresent(String.self, forKey: .audienceMode)) ?? "radius"
        audienceSegment = try c.decodeIfPresent(String.self, forKey: .audienceSegment)
        businessLocationId = try c.decodeIfPresent(String.self, forKey: .businessLocationId)
        radiusMiles = try c.decodeIfPresent(Double.self, forKey: .radiusMiles)
        zipcodes = try (c.decodeIfPresent([String].self, forKey: .zipcodes)) ?? []
        budgetTotalCents = try (c.decodeIfPresent(Int.self, forKey: .budgetTotalCents)) ?? 0
        deliverOn = try c.decodeIfPresent(String.self, forKey: .deliverOn)
        expiresInDays = try c.decodeIfPresent(Int.self, forKey: .expiresInDays)
        expiresOn = try c.decodeIfPresent(String.self, forKey: .expiresOn)
        creative = try c.decode(Creative.self, forKey: .creative)
        offer = try c.decodeIfPresent(Offer.self, forKey: .offer)
    }
}

/// One checkout the composer can choose, the counter first.
public struct MailOrderTargetOptionDTO: Decodable, Sendable, Hashable, Identifiable {
    /// `business_page` (the counter, no id), `catalog_item` or `event_type`.
    public let type: String
    public let targetId: String?
    /// "Counter checkout", or the service's name.
    public let label: String?
    public let detail: String?
    public let priceCents: Int?
    /// False for a counter that can't take payments yet; it can still be chosen.
    public let available: Bool

    public var id: String {
        "\(type):\(targetId ?? "")"
    }

    private enum CodingKeys: String, CodingKey {
        case type, label, detail, available
        case targetId = "id"
        case priceCents = "price_cents"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        type = try c.decode(String.self, forKey: .type)
        targetId = try c.decodeIfPresent(String.self, forKey: .targetId)
        label = try c.decodeIfPresent(String.self, forKey: .label)
        detail = try c.decodeIfPresent(String.self, forKey: .detail)
        priceCents = try c.decodeIfPresent(Int.self, forKey: .priceCents)
        available = try (c.decodeIfPresent(Bool.self, forKey: .available)) ?? true
    }
}

/// `GET …/mail-campaigns/order-targets` → `{ targets }`.
public struct MailOrderTargetsResponse: Decodable, Sendable, Hashable {
    public let targets: [MailOrderTargetOptionDTO]
}

/// `POST /api/upload/mail-campaign-media/:businessId` answer: `url` goes in a draft's `creative.hero_image_url`.
public struct MailCampaignPhotoDTO: Decodable, Sendable, Hashable {
    public let url: String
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
