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
        /// What it costs if every home reads it; nil from a server from before the area's own budgets.
        public let maxBudgetCents: Int?
        /// The least a campaign to this area can be funded with.
        public let minBudgetCents: Int?
        /// The budgets to offer for this area, smallest first.
        public let budgetChoicesCents: [Int]?
        public let budgetCents: Int
        public let budgetReads: Int
        public let savingsPct: Int

        private enum CodingKeys: String, CodingKey {
            case pricePerReadCents = "price_per_read_cents"
            case maxBudgetText = "max_budget_text"
            case maxBudgetCents = "max_budget_cents"
            case minBudgetCents = "min_budget_cents"
            case budgetChoicesCents = "budget_choices_cents"
            case budgetCents = "budget_cents"
            case budgetReads = "budget_reads"
            case savingsPct = "savings_pct"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            pricePerReadCents = try (c.decodeIfPresent(Int.self, forKey: .pricePerReadCents)) ?? 20
            maxBudgetText = try (c.decodeIfPresent(String.self, forKey: .maxBudgetText)) ?? ""
            maxBudgetCents = try c.decodeIfPresent(Int.self, forKey: .maxBudgetCents)
            minBudgetCents = try c.decodeIfPresent(Int.self, forKey: .minBudgetCents)
            budgetChoicesCents = try c.decodeIfPresent([Int].self, forKey: .budgetChoicesCents)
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
    /// What the business wants from it (`MailComposerHelpDTO.Goal.key`).
    public var goal: String?
    /// Sends the goal even when there is none, so one taken back is forgotten. Only to a server that has goals.
    public var sendsGoal = false
    /// The item this mailer is there to sell, and whether it pauses once that is sold out.
    public var sellItemId: String?
    public var pausesWhenSoldOut = false
    /// The headline that item brought, so that it goes when the item does.
    public var itemHeadline: String?
    /// Sends them, null included. Only once the mailer has had an item: an older server doesn't know the words.
    public var sendsSellItem = false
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
    /// YYYY-MM-DD, instead of `expiresInDays`: a custom last day, at most 90 days after delivery.
    public var expiresOn: String?
    public var creative: Creative
    public var offer: Offer?

    public struct Creative: Encodable, Sendable {
        public var headline: String
        public var subline: String?
        public var body: String?
        /// Nil, the server writes plain fine print from the offer and its dates.
        public var finePrint: String?
        /// A photo uploaded with `MultipartUploader.uploadMailCampaignPhoto` for this business; nil for none.
        public var heroImageUrl: String?
        /// A postcard's call to action; nil for none.
        public var cta: CallToAction?

        public struct CallToAction: Codable, Sendable, Hashable {
            public var label: String
            public var url: String

            public init(label: String, url: String) {
                self.label = label
                self.url = url
            }
        }

        private enum CodingKeys: String, CodingKey {
            case headline, subline, body, cta
            case finePrint = "fine_print"
            case heroImageUrl = "hero_image_url"
        }

        public init(
            headline: String,
            subline: String? = nil,
            body: String? = nil,
            finePrint: String? = nil,
            heroImageUrl: String? = nil,
            cta: CallToAction? = nil
        ) {
            self.headline = headline
            self.subline = subline
            self.body = body
            self.finePrint = finePrint
            self.heroImageUrl = heroImageUrl
            self.cta = cta
        }

        /// Every key is sent, so a change that clears a field (the photo taken off, the fine print handed back to
        /// the server) reaches the draft.
        public func encode(to encoder: any Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(headline, forKey: .headline)
            try c.encode(subline, forKey: .subline)
            try c.encode(body, forKey: .body)
            try c.encode(finePrint, forKey: .finePrint)
            try c.encode(heroImageUrl, forKey: .heroImageUrl)
            try c.encode(cta, forKey: .cta)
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
        case name, goal, format, zipcodes, creative, offer
        case sellItemId = "sell_item_id"
        case pausesWhenSoldOut = "pause_when_sold_out"
        case itemHeadline = "item_headline"
        case audienceMode = "audience_mode"
        case businessLocationId = "business_location_id"
        case radiusMiles = "radius_miles"
        case audienceSegment = "audience_segment"
        case budgetTotalCents = "budget_total_cents"
        case deliverOn = "deliver_on"
        case expiresInDays = "expires_in_days"
        case expiresOn = "expires_on"
    }

    /// The delivery morning is always sent, null included, so "next round" can be chosen again on a saved draft.
    /// Of the two expiry fields only the chosen one is sent: the server drops the other when it gets one.
    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(name, forKey: .name)
        if sendsGoal || goal != nil { try c.encode(goal, forKey: .goal) }
        if sendsSellItem {
            try c.encode(sellItemId, forKey: .sellItemId)
            try c.encode(sellItemId != nil && pausesWhenSoldOut, forKey: .pausesWhenSoldOut)
            try c.encode(sellItemId == nil ? nil : itemHeadline, forKey: .itemHeadline)
        }
        try c.encode(format, forKey: .format)
        try c.encode(audienceMode, forKey: .audienceMode)
        try c.encodeIfPresent(businessLocationId, forKey: .businessLocationId)
        try c.encodeIfPresent(radiusMiles, forKey: .radiusMiles)
        try c.encodeIfPresent(zipcodes, forKey: .zipcodes)
        try c.encodeIfPresent(audienceSegment, forKey: .audienceSegment)
        try c.encodeIfPresent(budgetTotalCents, forKey: .budgetTotalCents)
        try c.encode(deliverOn, forKey: .deliverOn)
        try c.encodeIfPresent(expiresInDays, forKey: .expiresInDays)
        try c.encodeIfPresent(expiresOn, forKey: .expiresOn)
        try c.encode(creative, forKey: .creative)
        try c.encodeIfPresent(offer, forKey: .offer)
    }

    public init(
        name: String? = nil,
        goal: String? = nil,
        format: String,
        audienceMode: String,
        businessLocationId: String? = nil,
        radiusMiles: Double? = nil,
        zipcodes: [String]? = nil,
        audienceSegment: String? = nil,
        budgetTotalCents: Int? = nil,
        deliverOn: String? = nil,
        expiresInDays: Int? = nil,
        expiresOn: String? = nil,
        creative: Creative,
        offer: Offer? = nil
    ) {
        self.name = name
        self.goal = goal
        self.format = format
        self.audienceMode = audienceMode
        self.businessLocationId = businessLocationId
        self.radiusMiles = radiusMiles
        self.zipcodes = zipcodes
        self.audienceSegment = audienceSegment
        self.budgetTotalCents = budgetTotalCents
        self.deliverOn = deliverOn
        self.expiresInDays = expiresInDays
        self.expiresOn = expiresOn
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
    /// The composer's answers, to open it on this campaign again; nil from an older server.
    public let composer: MailCampaignComposerDTO?
    /// The order target as it stands now (`GET …/mail-campaigns/:id` only).
    public let orderTarget: MailOrderTargetOptionDTO?
    /// Its line in the list, in the server's words (the list only).
    public let results: MailCampaignLineDTO?

    public struct Creative: Decodable, Sendable, Hashable {
        public let headline: String?
        public let subline: String?
        public let body: String?
        public let finePrint: String?
        public let heroImageUrl: String?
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
            case heroImageUrl = "hero_image_url"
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
        case composer, results
        case orderTarget = "order_target"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        results = try c.decodeIfPresent(MailCampaignLineDTO.self, forKey: .results)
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
        composer = try? c.decodeIfPresent(MailCampaignComposerDTO.self, forKey: .composer)
        orderTarget = try? c.decodeIfPresent(MailOrderTargetOptionDTO.self, forKey: .orderTarget)
    }
}

/// `GET …/mail-campaigns` → `{ campaigns, total, card }`, newest first.
public struct MailCampaignListResponse: Decodable, Sendable, Hashable {
    public let campaigns: [MailCampaignDTO]
    /// The last 90 days; nil until something arrived in them.
    public let card: MailSummaryCardDTO?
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
