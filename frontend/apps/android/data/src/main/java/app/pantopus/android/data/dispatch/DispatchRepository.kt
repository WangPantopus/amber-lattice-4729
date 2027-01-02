package app.pantopus.android.data.dispatch

import app.pantopus.android.data.api.models.businessquotes.BusinessQuotePreviewDto
import app.pantopus.android.data.api.models.dispatch.ApproveDispatchRequest
import app.pantopus.android.data.api.models.dispatch.ApproveDispatchResponse
import app.pantopus.android.data.api.models.dispatch.CrewDayDetailDto
import app.pantopus.android.data.api.models.dispatch.CrewDayRescheduleRequest
import app.pantopus.android.data.api.models.dispatch.DispatchAccessRequest
import app.pantopus.android.data.api.models.dispatch.DispatchCancelReason
import app.pantopus.android.data.api.models.dispatch.DispatchDto
import app.pantopus.android.data.api.models.dispatch.DispatchInvitePageDto
import app.pantopus.android.data.api.models.dispatch.DispatchInvitePreviewRequest
import app.pantopus.android.data.api.models.dispatch.DispatchNoteRequest
import app.pantopus.android.data.api.models.dispatch.DispatchPageDto
import app.pantopus.android.data.api.models.dispatch.DispatchPayEnvelope
import app.pantopus.android.data.api.models.dispatch.DispatchProofRequest
import app.pantopus.android.data.api.models.dispatch.DispatchRefundRequest
import app.pantopus.android.data.api.models.dispatch.DispatchScopeEditsDto
import app.pantopus.android.data.api.models.dispatch.DispatchStatusRequest
import app.pantopus.android.data.api.models.dispatch.DispatchWindowDto
import app.pantopus.android.data.api.models.dispatch.DraftDispatchRequest
import app.pantopus.android.data.api.models.dispatch.DraftDispatchResponse
import app.pantopus.android.data.api.models.dispatch.HelperPreferenceDto
import app.pantopus.android.data.api.models.dispatch.HelperPreferencePatch
import app.pantopus.android.data.api.models.dispatch.PaymentSheetDto
import app.pantopus.android.data.api.models.dispatch.RespondDispatchInviteRequest
import app.pantopus.android.data.api.models.dispatch.RespondDispatchInviteResponse
import app.pantopus.android.data.api.models.dispatch.RouteDispatchRequest
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.DispatchApi
import com.squareup.moshi.Moshi
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/**
 * "What do you need?" (spec §5; contract addendum, `ta-core` D): the requester's draft, route, approval, access note,
 * confirmation, "Something's wrong" and cancel, and a business's private invites and job updates. Nothing here decides
 * an amount or a state: each call answers the server's dispatch as it is now. A dispatch the server can't find, or has
 * off for this person, answers 404 ([isOff]); the screens then draw nothing of it.
 */
@Singleton
@Suppress("TooManyFunctions")
class DispatchRepository
    @Inject
    constructor(
        private val api: DispatchApi,
        private val moshi: Moshi,
    ) {
        suspend fun draft(request: DraftDispatchRequest): NetworkResult<DraftDispatchResponse> = safeApiCall { api.draft(request) }

        /** Sends the draft to the 1–3 businesses chosen, with the summary as the person left it. */
        suspend fun route(
            dispatchId: String,
            businessIds: List<String>,
            summary: String?,
        ): NetworkResult<DispatchDto?> =
            safeApiCall {
                api.route(dispatchId, RouteDispatchRequest(businessIds, summary?.let { DispatchScopeEditsDto(summary = it) })).dispatch
            }

        /**
         * 2B: asks people ([routeMode] `favor` or `individual_paid`, with [offerCents] for paid help) in [window]. Paid help
         * answers a card hold first (`pay`); after the sheet the same call again answers the dispatch in `routing`.
         */
        suspend fun routeToPeople(
            dispatchId: String,
            routeMode: String,
            window: DispatchWindowDto,
            offerCents: Int?,
            summary: String?,
        ): NetworkResult<DispatchPayEnvelope> =
            safeApiCall {
                api.routeWithPay(
                    dispatchId,
                    RouteDispatchRequest(
                        scopeEdits = summary?.let { DispatchScopeEditsDto(summary = it) },
                        preferredWindow = window,
                        routeMode = routeMode,
                        offerCents = offerCents,
                    ),
                )
            }

        /** 2B: starts a Crew Day with the one business chosen, or joins the one already coming ([groupId]). */
        suspend fun routeCrewDay(
            dispatchId: String,
            businessId: String?,
            groupId: String?,
            window: DispatchWindowDto?,
        ): NetworkResult<DispatchPayEnvelope> =
            safeApiCall {
                api.routeWithPay(
                    dispatchId,
                    RouteDispatchRequest(
                        selectedBusinessIds = businessId?.let { listOf(it) },
                        preferredWindow = window,
                        crewDay = true.takeIf { groupId == null },
                        crewDayGroupId = groupId,
                    ),
                )
            }

        suspend fun pay(dispatchId: String): NetworkResult<DispatchPayEnvelope> = safeApiCall { api.pay(dispatchId) }

        suspend fun payConfirm(dispatchId: String): NetworkResult<DispatchDto?> = safeApiCall { api.payConfirm(dispatchId).dispatch }

        suspend fun refund(
            dispatchId: String,
            businessId: String?,
        ): NetworkResult<DispatchDto?> = safeApiCall { api.refund(dispatchId, DispatchRefundRequest(businessId)).dispatch }

        suspend fun crewDay(
            groupId: String,
            businessId: String?,
        ): NetworkResult<CrewDayDetailDto?> = safeApiCall { api.crewDay(groupId, businessId).crewDay }

        suspend fun rescheduleCrewDay(
            groupId: String,
            businessId: String?,
            window: DispatchWindowDto,
            reason: String?,
        ): NetworkResult<CrewDayDetailDto?> =
            safeApiCall { api.rescheduleCrewDay(groupId, CrewDayRescheduleRequest(businessId, window, reason)).crewDay }

        suspend fun helperPreferences(): NetworkResult<HelperPreferenceDto?> = safeApiCall { api.helperPreferences().preferences }

        suspend fun saveHelperPreferences(patch: HelperPreferencePatch): NetworkResult<HelperPreferenceDto?> =
            safeApiCall { api.saveHelperPreferences(patch).preferences }

        /** Turns quiet hours off (the server needs an explicit `null`). */
        suspend fun clearQuietHours(): NetworkResult<HelperPreferenceDto?> =
            safeApiCall {
                api.saveHelperPreferencesRaw("""{"quiet_hours":null}""".toRequestBody("application/json".toMediaType())).preferences
            }

        /** 2B: a person takes a favor or paid help; the first accept wins. */
        suspend fun accept(inviteId: String): NetworkResult<RespondDispatchInviteResponse> =
            safeApiCall { api.respond(inviteId, RespondDispatchInviteRequest(action = ACTION_ACCEPT)) }

        suspend fun mine(
            status: String?,
            cursor: String? = null,
        ): NetworkResult<DispatchPageDto> = safeApiCall { api.mine(status, cursor) }

        suspend fun dispatch(
            dispatchId: String,
            businessId: String? = null,
        ): NetworkResult<DispatchDto?> = safeApiCall { api.dispatch(dispatchId, businessId).dispatch }

        suspend fun approve(
            dispatchId: String,
            request: ApproveDispatchRequest,
        ): NetworkResult<ApproveDispatchResponse> = safeApiCall { api.approve(dispatchId, request) }

        suspend fun setAccess(
            dispatchId: String,
            kind: String,
            instructions: String?,
        ): NetworkResult<DispatchDto?> = safeApiCall { api.access(dispatchId, DispatchAccessRequest(kind, instructions)).dispatch }

        /** Takes the access note back and locks the address again at once, without calling the job off. */
        suspend fun revokeAccess(dispatchId: String): NetworkResult<DispatchDto?> =
            safeApiCall { api.access(dispatchId, DispatchAccessRequest(revoke = true)).dispatch }

        suspend fun confirm(dispatchId: String): NetworkResult<DispatchDto?> = safeApiCall { api.confirm(dispatchId).dispatch }

        /** "Something's wrong": one tap; the words go to the team through `attention.support_url`. */
        suspend fun attention(
            dispatchId: String,
            businessId: String? = null,
        ): NetworkResult<DispatchDto?> = safeApiCall { api.attention(dispatchId, DispatchNoteRequest(businessId)).dispatch }

        suspend fun cancel(
            dispatchId: String,
            businessId: String? = null,
            reason: DispatchCancelReason? = null,
        ): NetworkResult<DispatchDto?> =
            safeApiCall { api.cancel(dispatchId, DispatchNoteRequest(businessId = businessId, reason = reason?.wireValue)).dispatch }

        // ─── A business's private invites ─────────────────────────────

        suspend fun invites(
            businessId: String?,
            cursor: String? = null,
        ): NetworkResult<DispatchInvitePageDto> = safeApiCall { api.myInvites(businessId, cursor) }

        suspend fun jobs(
            businessId: String?,
            status: String?,
            cursor: String? = null,
        ): NetworkResult<DispatchPageDto> = safeApiCall { api.myJobs(businessId, status, cursor) }

        /** One tap, nothing asked: the requester never learns of it (D2-INV-3). */
        suspend fun decline(
            inviteId: String,
            businessId: String?,
        ): NetworkResult<RespondDispatchInviteResponse> =
            safeApiCall { api.respond(inviteId, RespondDispatchInviteRequest(action = ACTION_DECLINE, businessId = businessId)) }

        /** What a quote on this invite would come to, priced for its requester (who is not named). */
        suspend fun previewInvite(
            inviteId: String,
            request: DispatchInvitePreviewRequest,
        ): NetworkResult<BusinessQuotePreviewDto> = safeApiCall { api.previewInvite(inviteId, request) }

        /** Sends (or replaces) the business's quote: a real Wave C quote to the requester. */
        suspend fun quote(
            inviteId: String,
            request: RespondDispatchInviteRequest,
        ): NetworkResult<RespondDispatchInviteResponse> = safeApiCall { api.respond(inviteId, request.copy(action = ACTION_QUOTE)) }

        suspend fun onTheWay(
            dispatchId: String,
            businessId: String?,
        ): NetworkResult<DispatchDto?> =
            safeApiCall { api.status(dispatchId, DispatchStatusRequest(STATUS_IN_MOTION, businessId = businessId)).dispatch }

        suspend fun reportDone(
            dispatchId: String,
            businessId: String?,
            mediaFileIds: List<String>,
            notes: String?,
        ): NetworkResult<DispatchDto?> =
            safeApiCall {
                val proof = DispatchProofRequest(mediaFileIds.ifEmpty { null }, notes)
                api.status(dispatchId, DispatchStatusRequest(STATUS_REPORTED_DONE, proof, businessId)).dispatch
            }

        /** The dispatch a 409 carries when it moved on under the caller: drawn instead of the stale screen. */
        fun refusedDispatch(error: NetworkError): DispatchDto? {
            val body = (error as? NetworkError.ClientError)?.body ?: return null
            val json = runCatching { JSONObject(body).optJSONObject("dispatch") }.getOrNull() ?: return null
            return runCatching { moshi.adapter(DispatchDto::class.java).fromJson(json.toString()) }.getOrNull()?.takeIf {
                it.id.isNotBlank()
            }
        }

        /** The card sheet a `409 PAYMENT_NOT_AUTHORIZED` / `HOLD_EXPIRED` carries again (`pay`). */
        fun refusedSheet(error: NetworkError): PaymentSheetDto? {
            val body = (error as? NetworkError.ClientError)?.body ?: return null
            val json = runCatching { JSONObject(body).optJSONObject("pay") }.getOrNull() ?: return null
            return runCatching { moshi.adapter(PaymentSheetDto::class.java).fromJson(json.toString()) }.getOrNull()
                ?.takeIf { !it.clientSecret.isNullOrBlank() }
        }

        companion object {
            const val ACTION_DECLINE = "decline"
            const val ACTION_QUOTE = "quote"
            const val ACTION_ACCEPT = "accept"
            const val ROUTE_FAVOR = "favor"
            const val ROUTE_PAID = "individual_paid"
            const val STATUS_IN_MOTION = "in_motion"
            const val STATUS_REPORTED_DONE = "reported_done"

            /** `POST /api/files/upload`'s purpose for a dispatch photo, stored under a name that says nobody (addendum H). */
            const val PHOTO_FILE_TYPE = "dispatch_photo"

            /** At most this many photos on a request or a job's proof. */
            const val MAX_PHOTOS = 6
        }
    }

/** The server's machine code for a refusal (`TERMS_CHANGED`), from `code` or a code-shaped `error`; null otherwise. */
fun NetworkError.dispatchCode(): String? {
    val body =
        when (this) {
            is NetworkError.ClientError -> body
            is NetworkError.Server -> body
            is NetworkError.Forbidden -> body
            else -> null
        } ?: return null
    val json = runCatching { JSONObject(body) }.getOrNull() ?: return null
    return listOf("code", "error")
        .map { json.optString(it).trim() }
        .firstOrNull { it.isNotEmpty() && NetworkError.ClientError.isMachineCode(it) }
}

/** The server's own words for a refusal (`error`, safe to show), else [fallback]. */
fun NetworkError.dispatchMessage(fallback: String): String {
    val body =
        when (this) {
            is NetworkError.ClientError -> body
            is NetworkError.Server -> body
            is NetworkError.Forbidden -> body
            else -> null
        }
    val said = body?.let { runCatching { JSONObject(it).optString("error") }.getOrNull() }?.trim()
    return said?.takeIf { it.isNotEmpty() && !NetworkError.ClientError.isMachineCode(it) } ?: fallback
}

/** The server has dispatch off for this person, or the dispatch isn't theirs to see: nothing of it is drawn. */
val NetworkError.isOff: Boolean get() = this is NetworkError.NotFound

/** The quote changed since it was shown (409 `TERMS_CHANGED`): the dispatch rides along with the new terms. */
val NetworkError.termsChanged: Boolean get() = dispatchCode() == "TERMS_CHANGED"

/** The server can't seal an access note right now (503 `ACCESS_KEY_MISSING`): it can go without the note. */
val NetworkError.accessNoteRefused: Boolean get() = dispatchCode() == "ACCESS_KEY_MISSING"
