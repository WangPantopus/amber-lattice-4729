package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.businesses.BusinessFeatureFlagResponse
import app.pantopus.android.data.api.models.mailoffers.CampaignForecastDto
import app.pantopus.android.data.api.models.mailoffers.CampaignFundingResultDto
import app.pantopus.android.data.api.models.mailoffers.CampaignFundingSheetDto
import app.pantopus.android.data.api.models.mailoffers.CampaignLifecycleResultDto
import app.pantopus.android.data.api.models.mailoffers.CampaignMetricsDto
import app.pantopus.android.data.api.models.mailoffers.CampaignOrderTargetsResponse
import app.pantopus.android.data.api.models.mailoffers.CampaignPhotoDto
import app.pantopus.android.data.api.models.mailoffers.ComposerHelpDto
import app.pantopus.android.data.api.models.mailoffers.CouponRedeemedDto
import app.pantopus.android.data.api.models.mailoffers.CouponScanRequest
import app.pantopus.android.data.api.models.mailoffers.DraftAgainRequest
import app.pantopus.android.data.api.models.mailoffers.DraftAgainResponse
import app.pantopus.android.data.api.models.mailoffers.EarnPreferenceDto
import app.pantopus.android.data.api.models.mailoffers.EarnSummaryResponse
import app.pantopus.android.data.api.models.mailoffers.EstimateReachRequest
import app.pantopus.android.data.api.models.mailoffers.EstimateReachResponse
import app.pantopus.android.data.api.models.mailoffers.FundCampaignRequest
import app.pantopus.android.data.api.models.mailoffers.HomeMailPreferencesPatch
import app.pantopus.android.data.api.models.mailoffers.HomeMailPreferencesResponse
import app.pantopus.android.data.api.models.mailoffers.LocalOfferResponse
import app.pantopus.android.data.api.models.mailoffers.MailCampaignResponse
import app.pantopus.android.data.api.models.mailoffers.MailCampaignsResponse
import app.pantopus.android.data.api.models.mailoffers.MailMarginDto
import app.pantopus.android.data.api.models.mailoffers.MailRemindDto
import app.pantopus.android.data.api.models.mailoffers.MailTotalsResponse
import app.pantopus.android.data.api.models.mailoffers.OfferClipDto
import app.pantopus.android.data.api.models.mailoffers.OfferClipRequest
import app.pantopus.android.data.api.models.mailoffers.OfferDismissDto
import app.pantopus.android.data.api.models.mailoffers.OfferDismissRequest
import app.pantopus.android.data.api.models.mailoffers.OfferFeedbackDto
import app.pantopus.android.data.api.models.mailoffers.OfferFeedbackRequest
import app.pantopus.android.data.api.models.mailoffers.OfferPreviewDto
import app.pantopus.android.data.api.models.mailoffers.OfferPreviewRequest
import app.pantopus.android.data.api.models.mailoffers.OfferQrDto
import app.pantopus.android.data.api.models.mailoffers.OfferReadBeatRequest
import app.pantopus.android.data.api.models.mailoffers.OfferReadCloseDto
import app.pantopus.android.data.api.models.mailoffers.OfferReadHeartbeatDto
import app.pantopus.android.data.api.models.mailoffers.OfferReadStartDto
import app.pantopus.android.data.api.models.mailoffers.OfferReadStartRequest
import app.pantopus.android.data.api.models.mailoffers.OfferReleaseDto
import app.pantopus.android.data.api.models.mailoffers.OfferReleaseRequest
import app.pantopus.android.data.api.models.mailoffers.OfferShareDto
import app.pantopus.android.data.api.models.mailoffers.OfferTapRequest
import app.pantopus.android.data.api.models.mailoffers.OffersSeenRequest
import app.pantopus.android.data.api.models.mailoffers.SavingsResponse
import app.pantopus.android.data.api.models.mailoffers.VerifyCouponResponse
import okhttp3.MultipartBody
import okhttp3.RequestBody
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.Multipart
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Part
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * Wave E: a business's mail campaigns and coupon scanner, and a resident's Local Offers. Everything answers 404 while
 * the `business_mail_campaigns` switch is off for the person (the rewards summary: `mailbox_earn_rewards`).
 */
@Suppress("TooManyFunctions") // one function per route
interface MailOffersApi {
    /** `GET /api/feature-flags/business_mail_campaigns` (`backend/routes/featureFlags.js:30`). */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/feature-flags/{flagName}")
    suspend fun flag(
        @Path("flagName") flagName: String,
    ): BusinessFeatureFlagResponse

    // ---- the resident (`backend/routes/mailOfferCoupons.js`, `mailOffers.js`) ----

    /** `GET /api/mailbox/v2/offers/:deliveryId`: the offer and the home's coupon. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/mailbox/v2/offers/{deliveryId}")
    suspend fun offer(
        @Path("deliveryId") deliveryId: String,
    ): LocalOfferResponse

    /** `POST …/read/start`: opens a timed read and marks the piece opened. */
    @POST("api/mailbox/v2/offers/{deliveryId}/read/start")
    suspend fun startRead(
        @Path("deliveryId") deliveryId: String,
        @Body body: OfferReadStartRequest,
    ): OfferReadStartDto

    /** `POST …/read/heartbeat`: still on screen, in the foreground. */
    @POST("api/mailbox/v2/offers/{deliveryId}/read/heartbeat")
    suspend fun heartbeatRead(
        @Path("deliveryId") deliveryId: String,
        @Body body: OfferReadBeatRequest,
    ): OfferReadHeartbeatDto

    /** `POST …/read/close`: the server's verdict on the read. */
    @POST("api/mailbox/v2/offers/{deliveryId}/read/close")
    suspend fun closeRead(
        @Path("deliveryId") deliveryId: String,
        @Body body: OfferReadBeatRequest,
    ): OfferReadCloseDto

    /** `POST …/clip`: the home's coupon; `save_to_vault` files it in the Vault's "Local Offers" folder. */
    @POST("api/mailbox/v2/offers/{deliveryId}/clip")
    suspend fun clip(
        @Path("deliveryId") deliveryId: String,
        @Body body: OfferClipRequest,
    ): OfferClipDto

    /** `GET …/qr`: the five-minute QR and the code a cashier can type. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/mailbox/v2/offers/{deliveryId}/qr")
    suspend fun qr(
        @Path("deliveryId") deliveryId: String,
    ): OfferQrDto

    /** `POST …/release`: calls off the checkout holding the coupon, the one the body names and never a newer one. */
    @POST("api/mailbox/v2/offers/{deliveryId}/release")
    suspend fun release(
        @Path("deliveryId") deliveryId: String,
        @Body body: OfferReleaseRequest,
    ): OfferReleaseDto

    /** `POST …/preview`: what the coupon takes off a sale, and off a service's booking; nothing is held. */
    @POST("api/mailbox/v2/offers/{deliveryId}/preview")
    suspend fun preview(
        @Path("deliveryId") deliveryId: String,
        @Body body: OfferPreviewRequest,
    ): OfferPreviewDto

    /** `POST /api/mailbox/v2/offers/seen`: pieces that were on screen on the open shelf, for the businesses' totals. */
    @POST("api/mailbox/v2/offers/seen")
    suspend fun offersSeen(
        @Body body: OffersSeenRequest,
    ): Response<Unit>

    /** `POST …/tap`: the first time a home tapped Directions, the business's page, its website or Order. */
    @POST("api/mailbox/v2/offers/{deliveryId}/tap")
    suspend fun offerTapped(
        @Path("deliveryId") deliveryId: String,
        @Body body: OfferTapRequest,
    ): Response<Unit>

    /** `POST …/share`: tells the others at home, once for each offer. */
    @POST("api/mailbox/v2/offers/{deliveryId}/share")
    suspend fun share(
        @Path("deliveryId") deliveryId: String,
    ): OfferShareDto

    /** `POST …/dismiss`: off the shelf; with `stop_business`, no more offers from that business. */
    @POST("api/mailbox/v2/offers/{deliveryId}/dismiss")
    suspend fun dismiss(
        @Path("deliveryId") deliveryId: String,
        @Body body: OfferDismissRequest,
    ): OfferDismissDto

    /** `GET /api/mailbox/v2/offers/savings`: "Your savings", the person's own. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/mailbox/v2/offers/savings")
    suspend fun savings(): SavingsResponse

    /** `POST …/feedback`: what this home thinks of an offer; the business never sees it. */
    @POST("api/mailbox/v2/offers/{deliveryId}/feedback")
    suspend fun sayAboutOffer(
        @Path("deliveryId") deliveryId: String,
        @Body body: OfferFeedbackRequest,
    ): OfferFeedbackDto

    /** `GET /api/homes/:homeId/mail-preferences` (`backend/routes/homeMailPreferences.js`). */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/homes/{homeId}/mail-preferences")
    suspend fun homePreferences(
        @Path("homeId") homeId: String,
    ): HomeMailPreferencesResponse

    /** `PATCH /api/homes/:homeId/mail-preferences`: the Home's owner or an admin. */
    @PATCH("api/homes/{homeId}/mail-preferences")
    suspend fun updateHomePreferences(
        @Path("homeId") homeId: String,
        @Body body: HomeMailPreferencesPatch,
    ): HomeMailPreferencesResponse

    /** `GET /api/mailbox/v2/earn/summary` (`backend/routes/mailboxEarn.js`): 404 unless rewards are open here. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/mailbox/v2/earn/summary")
    suspend fun earnSummary(): EarnSummaryResponse

    /** `PATCH /api/mailbox/v2/earn/preference`: turns paid reads off or on for the person; offers still arrive. */
    @PATCH("api/mailbox/v2/earn/preference")
    suspend fun setEarnPreference(
        @Body body: EarnPreferenceDto,
    ): EarnPreferenceDto

    // ---- the business (`backend/routes/mailCampaigns.js`, `mailCampaignMoney.js`, `businessCoupons.js`) ----

    /** `GET /api/businesses/:businessId/mail-campaigns` (ads.view), newest first, with the last 90 days on top. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/businesses/{businessId}/mail-campaigns")
    suspend fun campaigns(
        @Path("businessId") businessId: String,
    ): MailCampaignsResponse

    /** `GET …/mail-campaigns/totals` (ads.view): [period] is `90` or `all`. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/businesses/{businessId}/mail-campaigns/totals")
    suspend fun mailTotals(
        @Path("businessId") businessId: String,
        @Query("period") period: String,
    ): MailTotalsResponse

    /** `PATCH …/mail-campaigns/margin` (ads.manage): `margin_pct`, what it keeps of a $100 full-price sale; null forgets it. */
    @PATCH("api/businesses/{businessId}/mail-campaigns/margin")
    suspend fun saveMargin(
        @Path("businessId") businessId: String,
        @Body body: RequestBody,
    ): MailMarginDto

    /** `GET …/mail-campaigns/composer-help` (ads.view): goals, notices to start from, and where a button can lead. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/businesses/{businessId}/mail-campaigns/composer-help")
    suspend fun composerHelp(
        @Path("businessId") businessId: String,
    ): ComposerHelpDto

    /** `GET …/mail-campaigns/:campaignId/forecast` (ads.view): what a saved draft is likely to do, as it stands. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/businesses/{businessId}/mail-campaigns/{campaignId}/forecast")
    suspend fun forecast(
        @Path("businessId") businessId: String,
        @Path("campaignId") campaignId: String,
    ): CampaignForecastDto

    /** `POST …/mail-campaigns/:campaignId/remind` (ads.manage): a reminder in three weeks, instead of sending again now. */
    @POST("api/businesses/{businessId}/mail-campaigns/{campaignId}/remind")
    suspend fun remindLater(
        @Path("businessId") businessId: String,
        @Path("campaignId") campaignId: String,
    ): MailRemindDto

    /** `POST …/mail-campaigns/estimate-reach` (ads.view). */
    @POST("api/businesses/{businessId}/mail-campaigns/estimate-reach")
    suspend fun estimateReach(
        @Path("businessId") businessId: String,
        @Body body: EstimateReachRequest,
    ): EstimateReachResponse

    /** `POST …/mail-campaigns` (ads.manage): a draft. */
    @POST("api/businesses/{businessId}/mail-campaigns")
    suspend fun createCampaign(
        @Path("businessId") businessId: String,
        @Body body: RequestBody,
    ): MailCampaignResponse

    /** `GET …/mail-campaigns/:campaignId` (ads.view): one campaign, with `composer` to open the composer on it again. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/businesses/{businessId}/mail-campaigns/{campaignId}")
    suspend fun campaign(
        @Path("businessId") businessId: String,
        @Path("campaignId") campaignId: String,
    ): MailCampaignResponse

    /** `GET …/mail-campaigns/order-targets` (ads.view): the checkouts "Order on Pantopus" can open. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/businesses/{businessId}/mail-campaigns/order-targets")
    suspend fun orderTargets(
        @Path("businessId") businessId: String,
    ): CampaignOrderTargetsResponse

    /** `POST /api/upload/mail-campaign-media/:businessId` (`backend/routes/upload.js`): a campaign's photo, cropped to 16:9. */
    @Multipart
    @POST("api/upload/mail-campaign-media/{businessId}")
    suspend fun uploadCampaignPhoto(
        @Path("businessId") businessId: String,
        @Part file: MultipartBody.Part,
    ): CampaignPhotoDto

    /** `PATCH …/mail-campaigns/:campaignId` (ads.manage); 409 `CAMPAIGN_LOCKED` once funded. */
    @PATCH("api/businesses/{businessId}/mail-campaigns/{campaignId}")
    suspend fun updateCampaign(
        @Path("businessId") businessId: String,
        @Path("campaignId") campaignId: String,
        @Body body: RequestBody,
    ): MailCampaignResponse

    /** `POST …/send-note` (ads.manage): a free note on the next morning round. */
    @POST("api/businesses/{businessId}/mail-campaigns/{campaignId}/send-note")
    suspend fun sendNote(
        @Path("businessId") businessId: String,
        @Path("campaignId") campaignId: String,
    ): MailCampaignResponse

    /** `POST …/fund` (ads.manage): the prepaid checkout's payment sheet. */
    @POST("api/businesses/{businessId}/mail-campaigns/{campaignId}/fund")
    suspend fun fund(
        @Path("businessId") businessId: String,
        @Path("campaignId") campaignId: String,
        @Body body: FundCampaignRequest,
    ): CampaignFundingSheetDto

    /** `POST …/confirm-funding`: funded once Stripe says so. Safe to call again. */
    @POST("api/businesses/{businessId}/mail-campaigns/{campaignId}/confirm-funding")
    suspend fun confirmFunding(
        @Path("businessId") businessId: String,
        @Path("campaignId") campaignId: String,
    ): CampaignFundingResultDto

    /** `POST …/pause`, `/resume` or `/end` (ads.manage). */
    @POST("api/businesses/{businessId}/mail-campaigns/{campaignId}/{action}")
    suspend fun lifecycle(
        @Path("businessId") businessId: String,
        @Path("campaignId") campaignId: String,
        @Path("action") action: String,
    ): CampaignLifecycleResultDto

    /** `POST …/draft-again` (ads.manage): a new draft from a campaign that went out, with one thing changed. Nothing is sent. */
    @POST("api/businesses/{businessId}/mail-campaigns/{campaignId}/draft-again")
    suspend fun draftAgain(
        @Path("businessId") businessId: String,
        @Path("campaignId") campaignId: String,
        @Body body: DraftAgainRequest,
    ): DraftAgainResponse

    /**
     * `GET …/metrics` (ads.view): the results page, the aggregate funnel, the budget and the paper comparison. [compare]: the
     * earlier campaigns to put beside it, comma separated (empty: none); null leaves the choice to the server.
     */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/businesses/{businessId}/mail-campaigns/{campaignId}/metrics")
    suspend fun metrics(
        @Path("businessId") businessId: String,
        @Path("campaignId") campaignId: String,
        @Query("compare") compare: String?,
    ): CampaignMetricsDto

    /** `POST /api/businesses/:businessId/coupons/verify-qr`: what a scanned or typed coupon is; nothing is written. */
    @POST("api/businesses/{businessId}/coupons/verify-qr")
    suspend fun verifyCoupon(
        @Path("businessId") businessId: String,
        @Body body: CouponScanRequest,
    ): VerifyCouponResponse

    /** `POST /api/businesses/:businessId/coupons/redeem`: uses the coupon up, once. */
    @POST("api/businesses/{businessId}/coupons/redeem")
    suspend fun redeemCoupon(
        @Path("businessId") businessId: String,
        @Body body: CouponScanRequest,
    ): CouponRedeemedDto
}
