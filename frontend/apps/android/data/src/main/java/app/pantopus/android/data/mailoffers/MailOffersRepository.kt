package app.pantopus.android.data.mailoffers

import app.pantopus.android.data.api.models.mailoffers.CampaignForecastDto
import app.pantopus.android.data.api.models.mailoffers.CampaignFundingResultDto
import app.pantopus.android.data.api.models.mailoffers.CampaignFundingSheetDto
import app.pantopus.android.data.api.models.mailoffers.CampaignLifecycleResultDto
import app.pantopus.android.data.api.models.mailoffers.CampaignMetricsDto
import app.pantopus.android.data.api.models.mailoffers.CampaignOrderTargetOptionDto
import app.pantopus.android.data.api.models.mailoffers.ComposerHelpDto
import app.pantopus.android.data.api.models.mailoffers.CouponRedeemedDto
import app.pantopus.android.data.api.models.mailoffers.CouponScanRequest
import app.pantopus.android.data.api.models.mailoffers.DraftAgainRequest
import app.pantopus.android.data.api.models.mailoffers.DraftAgainResponse
import app.pantopus.android.data.api.models.mailoffers.EarnPreferenceDto
import app.pantopus.android.data.api.models.mailoffers.EarnSummaryDto
import app.pantopus.android.data.api.models.mailoffers.EstimateReachRequest
import app.pantopus.android.data.api.models.mailoffers.FundCampaignRequest
import app.pantopus.android.data.api.models.mailoffers.HomeMailPreferencesPatch
import app.pantopus.android.data.api.models.mailoffers.HomeMailPreferencesResponse
import app.pantopus.android.data.api.models.mailoffers.LocalOfferDto
import app.pantopus.android.data.api.models.mailoffers.MailCampaignDto
import app.pantopus.android.data.api.models.mailoffers.MailCampaignResponse
import app.pantopus.android.data.api.models.mailoffers.MailCampaignsResponse
import app.pantopus.android.data.api.models.mailoffers.MailMarginDto
import app.pantopus.android.data.api.models.mailoffers.MailRemindDto
import app.pantopus.android.data.api.models.mailoffers.MailTotalsPageDto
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
import app.pantopus.android.data.api.models.mailoffers.ReachEstimateDto
import app.pantopus.android.data.api.models.mailoffers.SavingsPageDto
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
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.joinAll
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

        private val _offerUsed = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

        /** A coupon was used: what the person saved reads again. */
        val offerUsed: SharedFlow<Unit> = _offerUsed.asSharedFlow()

        fun noteOfferUsed() {
            _offerUsed.tryEmit(Unit)
        }

        /** `business_mail_campaigns` for the signed-in person; null when it couldn't be read, which isn't off. */
        suspend fun campaignsOn(): Boolean? = (safeApiCall { api.flag(CAMPAIGNS_FLAG) } as? NetworkResult.Success)?.data?.enabled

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

        /** [version]: the hold that was on screen (`reservation_version`). 409 `COUPON_HOLD_CHANGED` when it is another by now. */
        suspend fun release(
            deliveryId: String,
            version: String? = null,
        ): NetworkResult<OfferReleaseDto> = safeApiCall { api.release(deliveryId, OfferReleaseRequest(version)) }

        /** Releases a held coupon on its own scope so backing out or leaving checkout frees it even after a ViewModel clears. */
        fun releaseDetached(deliveryId: String) = detach(deliveryId, version = null)

        /**
         * Lets go of the unpaid booking whose hold [version] names (`reservation_version`), as its checkout got it when it took
         * the coupon. When it is another by now nothing is let go, and it is never asked again without the name. Any refusal, or
         * no answer, leaves the booking standing as far as anybody knows: [bookingHeld] says so.
         */
        fun releaseDetached(
            deliveryId: String,
            version: String,
        ) {
            val userId = account() ?: return
            detach(deliveryId, version) { answer ->
                if (answer is NetworkResult.Failure && userId == account()) noteBookingHeld()
            }
        }

        private val _bookingHeld = MutableStateFlow<String?>(null)

        /** Whose unpaid booking was left and may still hold its time and coupon: they are shown the way to My bookings. */
        val bookingHeld: StateFlow<String?> = _bookingHeld.asStateFlow()

        fun noteBookingHeld() {
            _bookingHeld.value = account()
        }

        fun bookingHeldSeen() {
            _bookingHeld.value = null
        }

        private fun detach(
            deliveryId: String,
            version: String?,
            onAnswer: (NetworkResult<OfferReleaseDto>) -> Unit = {},
        ) {
            val previous = pendingReleases[deliveryId]
            var job: Job? = null
            val created =
                detached.launch(start = CoroutineStart.LAZY) {
                    previous?.join()
                    try {
                        onAnswer(release(deliveryId, version))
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

        /** Waits for every one in flight: a time a left booking holds is free only once it is let go. */
        suspend fun awaitReleases() = pendingReleases.values.toList().joinAll()

        suspend fun dismiss(
            deliveryId: String,
            stopBusiness: Boolean,
        ): NetworkResult<OfferDismissDto> =
            safeApiCall { api.dismiss(deliveryId, OfferDismissRequest(stopBusiness = stopBusiness.takeIf { it })) }
                .also { noteShelfChanged() }

        // What a home did with a piece, for the business's totals (never who). Nothing waits for these, and a failure is
        // never shown.
        private val saidOnScreen = HashSet<String>()
        private val onScreen = LinkedHashSet<String>()
        private var gathering: Job? = null

        /** At least half of a piece was on screen for a second, on the open shelf: said once for each, a few together. */
        fun noteOnScreen(deliveryId: String) {
            synchronized(onScreen) {
                if (!saidOnScreen.add(deliveryId)) return
                onScreen += deliveryId
                if (gathering?.isActive == true) return
                gathering =
                    detached.launch {
                        delay(GATHER_MS)
                        val all = synchronized(onScreen) { onScreen.toList().also { onScreen.clear() } }
                        all.chunked(SEEN_AT_ONCE).forEach { ids ->
                            val heard = runCatching { api.offersSeen(OffersSeenRequest(ids)).isSuccessful }.getOrDefault(false)
                            // Not heard: said again the next time it is on screen.
                            if (!heard) synchronized(onScreen) { saidOnScreen -= ids.toSet() }
                        }
                    }
            }
        }

        /** [what]: `directions`, `profile`, `website` or `order`, tapped on an opened offer. */
        fun noteTap(
            deliveryId: String,
            what: String,
        ) {
            detached.launch { runCatching { api.offerTapped(deliveryId, OfferTapRequest(what)) } }
        }

        /** Tells the others at home about an offer, once for each; the answer says who heard. */
        suspend fun share(deliveryId: String): NetworkResult<OfferShareDto> = safeApiCall { api.share(deliveryId) }

        /** What this home thinks of an offer; "Not for me" also takes it off the shelf. */
        suspend fun sayAboutOffer(
            deliveryId: String,
            what: String,
        ): NetworkResult<OfferFeedbackDto> =
            safeApiCall { api.sayAboutOffer(deliveryId, OfferFeedbackRequest(what)) }.also { answer ->
                if ((answer as? NetworkResult.Success)?.data?.removed == true) noteShelfChanged()
            }

        /** "Your savings", in the server's words. */
        suspend fun savings(): NetworkResult<SavingsPageDto> = safeApiCall { api.savings().page }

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

        /** The campaigns, newest first, and the last 90 days on top of them. */
        suspend fun campaigns(businessId: String): NetworkResult<MailCampaignsResponse> = safeApiCall { api.campaigns(businessId) }

        /** [period]: `90` or `all`. */
        suspend fun mailTotals(
            businessId: String,
            period: String,
        ): NetworkResult<MailTotalsPageDto> = safeApiCall { api.mailTotals(businessId, period).page }

        /** What the business keeps of a $100 full-price sale, before ads; null forgets it, so it goes as an explicit null. */
        suspend fun saveMargin(
            businessId: String,
            marginPct: Int?,
        ): NetworkResult<MailMarginDto> =
            safeApiCall { api.saveMargin(businessId, jsonBody(JSONObject().put("margin_pct", marginPct ?: JSONObject.NULL))) }

        suspend fun composerHelp(businessId: String): NetworkResult<ComposerHelpDto> = safeApiCall { api.composerHelp(businessId) }

        /** What a saved draft is likely to do and cost, and what to know before paying. */
        suspend fun forecast(
            businessId: String,
            campaignId: String,
        ): NetworkResult<CampaignForecastDto> = safeApiCall { api.forecast(businessId, campaignId) }

        /** A reminder in three weeks, instead of sending the same mail again now. */
        suspend fun remindLater(
            businessId: String,
            campaignId: String,
        ): NetworkResult<MailRemindDto> = safeApiCall { api.remindLater(businessId, campaignId) }

        private fun jsonBody(body: JSONObject) = body.toString().toRequestBody("application/json; charset=utf-8".toMediaTypeOrNull())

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
                val json = jsonBody(body)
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

        private var bookingCoupon: BookingCoupon? = null

        private fun account(): String? = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id

        /** "Order with N% off" is opening [pageSlug]/[eventTypeSlug] in the booking flow with [deliveryId]'s coupon. */
        fun holdBookingCoupon(
            pageSlug: String,
            eventTypeSlug: String,
            deliveryId: String,
        ) {
            val userId = account() ?: return
            bookingCoupon = BookingCoupon(pageSlug, eventTypeSlug, deliveryId, userId)
        }

        /**
         * The offer whose coupon this account just brought here for a booking of that service ([previewBookingCoupon]
         * prices it); else null.
         */
        fun bookingCouponFor(
            pageSlug: String,
            eventTypeSlug: String,
        ): String? {
            val userId = account() ?: return null
            return bookingCoupon
                ?.takeIf { it.userId == userId && it.pageSlug == pageSlug && it.eventTypeSlug == eventTypeSlug }
                ?.deliveryId
        }

        /** The coupon was used, can't be used, or its booking flow closed: no later booking takes it along. */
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
            val deliveryId: String,
            val userId: String,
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

        /** [compare]: the earlier campaigns to put beside it (empty: none); null leaves the choice to the server. */
        suspend fun metrics(
            businessId: String,
            campaignId: String,
            compare: List<String>? = null,
        ): NetworkResult<CampaignMetricsDto> = safeApiCall { api.metrics(businessId, campaignId, compare?.joinToString(",")) }

        /** The draft a results page's button makes, and the composer's step it opens on. */
        suspend fun draftAgain(
            businessId: String,
            campaignId: String,
            change: String,
        ): NetworkResult<DraftAgainResponse> = safeApiCall { api.draftAgain(businessId, campaignId, DraftAgainRequest(change)) }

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

            /** Pieces that came on screen together go in one call. */
            const val GATHER_MS = 1_200L

            /** The most the server takes at once. */
            const val SEEN_AT_ONCE = 40
        }
    }
