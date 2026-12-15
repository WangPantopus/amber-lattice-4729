package app.pantopus.android.data.mailoffers

import app.pantopus.android.data.api.models.mailoffers.CampaignFundingResultDto
import app.pantopus.android.data.api.models.mailoffers.CampaignFundingSheetDto
import app.pantopus.android.data.api.models.mailoffers.CampaignLifecycleResultDto
import app.pantopus.android.data.api.models.mailoffers.CampaignMetricsDto
import app.pantopus.android.data.api.models.mailoffers.CampaignOrderTargetOptionDto
import app.pantopus.android.data.api.models.mailoffers.CouponRedeemedDto
import app.pantopus.android.data.api.models.mailoffers.CouponScanRequest
import app.pantopus.android.data.api.models.mailoffers.EarnPreferenceDto
import app.pantopus.android.data.api.models.mailoffers.EarnSummaryDto
import app.pantopus.android.data.api.models.mailoffers.EstimateReachRequest
import app.pantopus.android.data.api.models.mailoffers.FundCampaignRequest
import app.pantopus.android.data.api.models.mailoffers.HomeMailPreferencesPatch
import app.pantopus.android.data.api.models.mailoffers.HomeMailPreferencesResponse
import app.pantopus.android.data.api.models.mailoffers.LocalOfferDto
import app.pantopus.android.data.api.models.mailoffers.MailCampaignDto
import app.pantopus.android.data.api.models.mailoffers.MailCampaignResponse
import app.pantopus.android.data.api.models.mailoffers.OfferClipDto
import app.pantopus.android.data.api.models.mailoffers.OfferClipRequest
import app.pantopus.android.data.api.models.mailoffers.OfferDismissDto
import app.pantopus.android.data.api.models.mailoffers.OfferDismissRequest
import app.pantopus.android.data.api.models.mailoffers.OfferPreviewDto
import app.pantopus.android.data.api.models.mailoffers.OfferPreviewRequest
import app.pantopus.android.data.api.models.mailoffers.OfferQrDto
import app.pantopus.android.data.api.models.mailoffers.OfferReadBeatRequest
import app.pantopus.android.data.api.models.mailoffers.OfferReadCloseDto
import app.pantopus.android.data.api.models.mailoffers.OfferReadHeartbeatDto
import app.pantopus.android.data.api.models.mailoffers.OfferReadStartDto
import app.pantopus.android.data.api.models.mailoffers.OfferReadStartRequest
import app.pantopus.android.data.api.models.mailoffers.OfferReleaseDto
import app.pantopus.android.data.api.models.mailoffers.ReachEstimateDto
import app.pantopus.android.data.api.models.mailoffers.ScannedCouponDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.MailOffersApi
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.auth.DeviceIdentity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.launch
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Wave E behind [MailOffersApi]: a resident's Local Offers (the shelf's pieces, the timed read, the coupon, the QR,
 * the household's settings, the rewards summary) and a business's mail campaigns and coupon scanner. Nothing here
 * logs what it reads or sends, and the read's nonce is never stored.
 */
@Singleton
@Suppress("TooManyFunctions")
class MailOffersRepository
    @Inject
    constructor(
        private val api: MailOffersApi,
        private val deviceIdentity: DeviceIdentity,
        private val auth: AuthRepository,
    ) {
        private val _shelfChanged = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

        /** A piece was opened, clipped, used or taken off, or the household's settings changed: the shelf reads again. */
        val shelfChanged: SharedFlow<Unit> = _shelfChanged.asSharedFlow()

        fun noteShelfChanged() {
            _shelfChanged.tryEmit(Unit)
        }

        /** `business_mail_campaigns` for the signed-in person; anything but a clear true is off. */
        suspend fun campaignsOn(): Boolean = (safeApiCall { api.flag(CAMPAIGNS_FLAG) } as? NetworkResult.Success)?.data?.enabled == true

        // ---- the resident ----

        suspend fun offer(deliveryId: String): NetworkResult<LocalOfferDto> = safeApiCall { api.offer(deliveryId).offer }

        suspend fun startRead(deliveryId: String): NetworkResult<OfferReadStartDto> =
            safeApiCall { api.startRead(deliveryId, OfferReadStartRequest(deviceId = deviceIdentity.deviceId())) }
                .also { noteShelfChanged() }

        suspend fun heartbeatRead(
            deliveryId: String,
            sessionId: String,
            nonce: String,
        ): NetworkResult<OfferReadHeartbeatDto> = safeApiCall { api.heartbeatRead(deliveryId, OfferReadBeatRequest(sessionId, nonce)) }

        suspend fun closeRead(
            deliveryId: String,
            sessionId: String,
            nonce: String,
            activeMs: Long,
        ): NetworkResult<OfferReadCloseDto> = safeApiCall { api.closeRead(deliveryId, OfferReadBeatRequest(sessionId, nonce, activeMs)) }

        /**
         * The page closed before the read was settled: the close is still sent, on its own scope, with the foreground
         * time counted so far. Too short a read simply isn't verified; nothing is shown either way.
         */
        fun closeReadDetached(
            deliveryId: String,
            sessionId: String,
            nonce: String,
            activeMs: Long,
        ) {
            detached.launch { closeRead(deliveryId, sessionId, nonce, activeMs) }
        }

        private val detached = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        private val pendingReleases = ConcurrentHashMap<String, Job>()

        suspend fun clip(
            deliveryId: String,
            saveToVault: Boolean,
        ): NetworkResult<OfferClipDto> =
            safeApiCall { api.clip(deliveryId, OfferClipRequest(saveToVault = saveToVault.takeIf { it })) }.also { noteShelfChanged() }

        suspend fun qr(deliveryId: String): NetworkResult<OfferQrDto> = safeApiCall { api.qr(deliveryId) }

        suspend fun release(deliveryId: String): NetworkResult<OfferReleaseDto> = safeApiCall { api.release(deliveryId) }

        /** Releases a held coupon on its own scope so backing out or leaving checkout frees it even after a ViewModel clears. */
        fun releaseDetached(deliveryId: String) {
            val previous = pendingReleases[deliveryId]
            var job: Job? = null
            val created =
                detached.launch(start = CoroutineStart.LAZY) {
                    previous?.join()
                    try {
                        release(deliveryId)
                    } finally {
                        job?.let { pendingReleases.remove(deliveryId, it) }
                    }
                }
            job = created
            pendingReleases[deliveryId] = created
            created.start()
        }

        /** Waits for any in-flight detached release of [deliveryId] before creating a new checkout with the same coupon. */
        suspend fun awaitRelease(deliveryId: String) {
            pendingReleases[deliveryId]?.join()
        }

        suspend fun dismiss(
            deliveryId: String,
            stopBusiness: Boolean,
        ): NetworkResult<OfferDismissDto> =
            safeApiCall { api.dismiss(deliveryId, OfferDismissRequest(stopBusiness = stopBusiness.takeIf { it })) }
                .also { noteShelfChanged() }

        suspend fun homePreferences(homeId: String): NetworkResult<HomeMailPreferencesResponse> =
            safeApiCall { api.homePreferences(homeId) }

        suspend fun updateHomePreferences(
            homeId: String,
            patch: HomeMailPreferencesPatch,
        ): NetworkResult<HomeMailPreferencesResponse> = safeApiCall { api.updateHomePreferences(homeId, patch) }.also { noteShelfChanged() }

        /** The rewards summary; a failure of any kind (404 while rewards are off here) means no rewards surface. */
        suspend fun earnSummary(): EarnSummaryDto? = (safeApiCall { api.earnSummary() } as? NetworkResult.Success)?.data?.earn

        suspend fun setEarnOptedIn(optedIn: Boolean): NetworkResult<EarnPreferenceDto> =
            safeApiCall { api.setEarnPreference(EarnPreferenceDto(optedIn)) }

        // ---- the business ----

        suspend fun campaigns(businessId: String): NetworkResult<List<MailCampaignDto>> =
            safeApiCall {
                api.campaigns(
                    businessId,
                ).campaigns
            }

        suspend fun estimateReach(
            businessId: String,
            request: EstimateReachRequest,
        ): NetworkResult<ReachEstimateDto> = safeApiCall { api.estimateReach(businessId, request).estimate }

        /**
         * Saves a draft: a new one, or a change to [campaignId]. [body] is written by hand so a field the business
         * cleared goes as an explicit null (a typed body would leave it out, and the draft would keep the old value).
         */
        suspend fun saveCampaign(
            businessId: String,
            campaignId: String?,
            body: JSONObject,
        ): NetworkResult<MailCampaignDto> =
            safeApiCall {
                val json = body.toString().toRequestBody("application/json; charset=utf-8".toMediaTypeOrNull())
                if (campaignId == null) {
                    api.createCampaign(
                        businessId,
                        json,
                    ).campaign
                } else {
                    api.updateCampaign(businessId, campaignId, json).campaign
                }
            }

        suspend fun campaign(
            businessId: String,
            campaignId: String,
        ): NetworkResult<MailCampaignDto> = safeApiCall { api.campaign(businessId, campaignId).campaign }

        suspend fun orderTargets(businessId: String): NetworkResult<List<CampaignOrderTargetOptionDto>> =
            safeApiCall { api.orderTargets(businessId).targets }

        /** A campaign's photo ([bytes], an image); the answer's address goes in the draft's `hero_image_url`. */
        suspend fun uploadCampaignPhoto(
            businessId: String,
            bytes: ByteArray,
            mimeType: String,
        ): NetworkResult<String> =
            safeApiCall {
                val part = MultipartBody.Part.createFormData("file", "campaign-photo", bytes.toRequestBody(mimeType.toMediaTypeOrNull()))
                api.uploadCampaignPhoto(businessId, part).url
            }

        // ---- a coupon on its way into the booking flow ----

        /** A coupon carried from a Local Offer into the booking flow for the currently signed-in account. */
        data class HeldBookingCoupon(
            val redemptionId: String,
            val deliveryId: String,
        )

        private var bookingCoupon: BookingCoupon? = null

        private fun account(): String? = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id

        /** "Order with N% off" is opening [pageSlug]/[eventTypeSlug] in the booking flow with the home's coupon. */
        fun holdBookingCoupon(
            pageSlug: String,
            eventTypeSlug: String,
            redemptionId: String,
            deliveryId: String,
        ) {
            val userId = account() ?: return
            bookingCoupon = BookingCoupon(pageSlug, eventTypeSlug, redemptionId, deliveryId, userId, System.currentTimeMillis())
        }

        /** The coupon to send with a booking of that service, if one was just brought here for it by this account; else null. */
        fun bookingCouponFor(
            pageSlug: String,
            eventTypeSlug: String,
        ): HeldBookingCoupon? {
            val userId = account() ?: return null
            return bookingCoupon
                ?.takeIf { it.userId == userId && it.pageSlug == pageSlug && it.eventTypeSlug == eventTypeSlug }
                ?.takeIf { System.currentTimeMillis() - it.at < BOOKING_COUPON_MS }
                ?.let { HeldBookingCoupon(it.redemptionId, it.deliveryId) }
        }

        fun clearBookingCoupon() {
            bookingCoupon = null
        }

        /** What the coupon takes off that service's price, and what booking it then charges and gives back. */
        suspend fun previewBookingCoupon(
            deliveryId: String,
            priceCents: Int,
            pageSlug: String,
            eventTypeSlug: String,
        ): NetworkResult<OfferPreviewDto> =
            safeApiCall { api.preview(deliveryId, OfferPreviewRequest(priceCents, pageSlug, eventTypeSlug)) }

        private data class BookingCoupon(
            val pageSlug: String,
            val eventTypeSlug: String,
            val redemptionId: String,
            val deliveryId: String,
            val userId: String,
            val at: Long,
        )

        suspend fun sendNote(
            businessId: String,
            campaignId: String,
        ): NetworkResult<MailCampaignResponse> = safeApiCall { api.sendNote(businessId, campaignId) }

        suspend fun fund(
            businessId: String,
            campaignId: String,
            clientRequestId: String,
        ): NetworkResult<CampaignFundingSheetDto> = safeApiCall { api.fund(businessId, campaignId, FundCampaignRequest(clientRequestId)) }

        suspend fun confirmFunding(
            businessId: String,
            campaignId: String,
        ): NetworkResult<CampaignFundingResultDto> = safeApiCall { api.confirmFunding(businessId, campaignId) }

        /** [action]: `pause`, `resume` or `end`. */
        suspend fun lifecycle(
            businessId: String,
            campaignId: String,
            action: String,
        ): NetworkResult<CampaignLifecycleResultDto> = safeApiCall { api.lifecycle(businessId, campaignId, action) }

        suspend fun metrics(
            businessId: String,
            campaignId: String,
        ): NetworkResult<CampaignMetricsDto> = safeApiCall { api.metrics(businessId, campaignId) }

        suspend fun verifyCoupon(
            businessId: String,
            request: CouponScanRequest,
        ): NetworkResult<ScannedCouponDto> = safeApiCall { api.verifyCoupon(businessId, request).coupon }

        suspend fun redeemCoupon(
            businessId: String,
            request: CouponScanRequest,
        ): NetworkResult<CouponRedeemedDto> = safeApiCall { api.redeemCoupon(businessId, request) }

        private companion object {
            const val CAMPAIGNS_FLAG = "business_mail_campaigns"
            const val BOOKING_COUPON_MS = 30 * 60 * 1000L
        }
    }
