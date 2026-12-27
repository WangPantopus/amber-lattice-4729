//
//  MailCampaignsEndpoints.swift
//  Pantopus
//
//  A business's mail campaigns and its staff coupon scanner (Wave E). Every
//  route answers 404 while `business_mail_campaigns` is off for the caller.
//  Reading needs `ads.view`, writing `ads.manage`; the scanner `ads.view`,
//  `finance.view` or `inbox.reply`.
//

import Foundation

public enum MailCampaignsEndpoints {
    private static func base(_ businessId: String) -> String {
        "/api/businesses/\(businessId)/mail-campaigns"
    }

    /// `POST …/mail-campaigns/estimate-reach` → `{ estimate }` — route `backend/routes/mailCampaigns.js`.
    public static func estimateReach(businessId: String, body: MailReachRequest) -> Endpoint {
        Endpoint(method: .post, path: "\(base(businessId))/estimate-reach", body: body)
    }

    /// `GET …/mail-campaigns` → `{ campaigns, total, card }` — route `backend/routes/mailCampaigns.js`. Newest first.
    public static func list(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: base(businessId), query: ["limit": "50"])
    }

    /// `GET …/mail-campaigns/totals` → `{ page }` — route `backend/routes/mailCampaigns.js`. 90-day or all-time totals.
    public static func totals(businessId: String, allTime: Bool) -> Endpoint {
        Endpoint(method: .get, path: "\(base(businessId))/totals", query: ["period": allTime ? "all" : "90"])
    }

    /// `PATCH …/mail-campaigns/margin` — route `backend/routes/mailCampaigns.js`. What the business keeps of a sale.
    public static func margin(businessId: String, percent: Int?) -> Endpoint {
        Endpoint(method: .patch, path: "\(base(businessId))/margin", body: MailMarginRequest(marginPct: percent))
    }

    /// `POST …/mail-campaigns/:campaignId/remind` → `{ remind_at, text }` — route `backend/routes/mailCampaigns.js`.
    public static func remind(businessId: String, campaignId: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base(businessId))/\(campaignId)/remind")
    }

    /// `GET …/mail-campaigns/composer-help` — route `backend/routes/mailCampaigns.js`. Goals, notice templates, and
    /// where a button can lead.
    public static func composerHelp(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base(businessId))/composer-help")
    }

    /// `GET …/mail-campaigns/:campaignId/forecast` — route `backend/routes/mailCampaigns.js`. What a saved draft is
    /// likely to do, and what to know before paying.
    public static func forecast(businessId: String, campaignId: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base(businessId))/\(campaignId)/forecast", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `GET …/mail-campaigns/:campaignId` → `{ campaign }` with `composer` and its order target — route
    /// `backend/routes/mailCampaigns.js`.
    public static func campaign(businessId: String, campaignId: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base(businessId))/\(campaignId)", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `GET …/mail-campaigns/order-targets` → `{ targets }` — route `backend/routes/mailCampaigns.js`. The counter,
    /// then the services booked and paid online.
    public static func orderTargets(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base(businessId))/order-targets")
    }

    /// `POST …/mail-campaigns` → `{ campaign }` — route `backend/routes/mailCampaigns.js`. A draft.
    public static func create(businessId: String, body: MailCampaignInput) -> Endpoint {
        Endpoint(method: .post, path: base(businessId), body: body)
    }

    /// `PATCH …/mail-campaigns/:campaignId` → `{ campaign }` — route `backend/routes/mailCampaigns.js`.
    /// 409 `CAMPAIGN_LOCKED` once it is no longer a draft.
    public static func update(businessId: String, campaignId: String, body: MailCampaignInput) -> Endpoint {
        Endpoint(method: .patch, path: "\(base(businessId))/\(campaignId)", body: body)
    }

    /// `POST …/mail-campaigns/:campaignId/send-note` — route `backend/routes/mailCampaigns.js`. A free customer
    /// note on the next morning round; 429 `NOTE_LIMIT_REACHED` after two in 30 days.
    public static func sendNote(businessId: String, campaignId: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base(businessId))/\(campaignId)/send-note")
    }

    /// `POST …/mail-campaigns/:campaignId/fund` — route `backend/routes/mailCampaignMoney.js`. The payment sheet
    /// for the prepaid budget.
    public static func fund(businessId: String, campaignId: String, clientRequestId: String) -> Endpoint {
        Endpoint(
            method: .post,
            path: "\(base(businessId))/\(campaignId)/fund",
            body: MailCampaignFundRequest(clientRequestId: clientRequestId)
        )
    }

    /// `POST …/mail-campaigns/:campaignId/confirm-funding` — route `backend/routes/mailCampaignMoney.js`.
    /// Funded once Stripe says so; safe to call again.
    public static func confirmFunding(businessId: String, campaignId: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base(businessId))/\(campaignId)/confirm-funding")
    }

    /// `POST …/mail-campaigns/:campaignId/pause | resume | end` — route `backend/routes/mailCampaignMoney.js`.
    public static func lifecycle(businessId: String, campaignId: String, action: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base(businessId))/\(campaignId)/\(action)")
    }

    /// `POST …/mail-campaigns/:campaignId/draft-again` → `{ campaign, step }` — route `backend/routes/mailCampaigns.js`.
    /// A new draft from a campaign that went out, with one thing changed. Nothing is sent.
    public static func draftAgain(businessId: String, campaignId: String, change: String) -> Endpoint {
        Endpoint(
            method: .post,
            path: "\(base(businessId))/\(campaignId)/draft-again",
            body: MailCampaignDraftAgainRequest(change: change)
        )
    }

    /// `GET …/mail-campaigns/:campaignId/metrics` — route `backend/routes/mailCampaignMoney.js`. Aggregate only.
    /// `compare`: the earlier campaigns to put beside it (empty: none); nil leaves the choice to the server.
    public static func metrics(businessId: String, campaignId: String, compare: [String]? = nil) -> Endpoint {
        Endpoint(
            method: .get,
            path: "\(base(businessId))/\(campaignId)/metrics",
            query: compare.map { ["compare": $0.joined(separator: ",")] } ?? [:],
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `POST /api/businesses/:businessId/coupons/verify-qr` → `{ coupon }` — route
    /// `backend/routes/businessCoupons.js`. What a scanned or typed coupon is; nothing is written.
    public static func verifyCoupon(businessId: String, body: CouponScanRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/coupons/verify-qr", body: body)
    }

    /// `POST /api/businesses/:businessId/coupons/redeem` — route `backend/routes/businessCoupons.js`. Uses the
    /// coupon up, once; a second try answers 409 `ALREADY_REDEEMED` with `redeemed_at`.
    public static func redeemCoupon(businessId: String, body: CouponScanRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/coupons/redeem", body: body)
    }
}
