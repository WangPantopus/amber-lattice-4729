package app.pantopus.android.data.deals

import app.pantopus.android.data.api.models.ai.AIRuleChangeBody
import app.pantopus.android.data.api.models.deals.BehindItemCardDto
import app.pantopus.android.data.api.models.deals.BehindTaskCardDto
import app.pantopus.android.data.api.models.deals.BidPreviewBody
import app.pantopus.android.data.api.models.deals.BidPreviewResponse
import app.pantopus.android.data.api.models.deals.CompareBidsResponse
import app.pantopus.android.data.api.models.deals.CounterDraftResponse
import app.pantopus.android.data.api.models.deals.DealFields
import app.pantopus.android.data.api.models.deals.DealPageResponse
import app.pantopus.android.data.api.models.deals.DealPreviewBody
import app.pantopus.android.data.api.models.deals.DealPreviewResponse
import app.pantopus.android.data.api.models.deals.DealRecapResponse
import app.pantopus.android.data.api.models.deals.DealSaveBody
import app.pantopus.android.data.api.models.deals.DealSaveResponse
import app.pantopus.android.data.api.models.deals.DealSubjectDto
import app.pantopus.android.data.api.models.deals.DealTermsDto
import app.pantopus.android.data.api.models.deals.PausePreviewResponse
import app.pantopus.android.data.api.models.deals.RequirementsBody
import app.pantopus.android.data.api.models.deals.RequirementsResponse
import app.pantopus.android.data.api.models.deals.ReservationReceiptDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.AIApi
import app.pantopus.android.data.api.services.DealsApi
import app.pantopus.android.data.gigs.GigAdultAsk
import app.pantopus.android.data.moments.serverCode
import org.json.JSONObject
import java.time.ZoneId
import javax.inject.Inject
import javax.inject.Singleton

/** Whose instructions these are. */
enum class DealRole(val wire: String) {
    /** They posted the task: Pantopus compares its bids. */
    Poster(DealPageResponse.ROLE_POSTER),

    /** They look for work: Pantopus finds tasks that fit. */
    Helper(DealPageResponse.ROLE_HELPER),
}

/** A refusal by name; [message] is the server's own sentence for the person. */
val NetworkError.dealCode: String? get() = serverCode

/** `DEAL_EXISTS` names the search they already have. */
val NetworkError.dealId: String?
    get() =
        ((this as? NetworkError.ClientError)?.body)?.let { body ->
            runCatching { JSONObject(body).optString("rule_id") }.getOrNull()?.takeIf { it.isNotBlank() }
        }

/** The server's own reason, where asking again changes nothing by itself: "Pantopus can handle 5 at a time. Stop one first." */
val NetworkError.standing: String? get() = message.takeIf { code in STANDS } ?: unread

private val STANDS = setOf(400, 403, 409, 410)

/** What the server couldn't read just then, said by name: "Your home couldn’t be checked right now. Please try again." */
private val NetworkError.unread: String?
    get() =
        (this as? NetworkError.Server)?.takeIf { it.dealCode in UNREAD }?.body?.let { body ->
            runCatching { JSONObject(body).getString("error") }.getOrNull()?.takeIf { it.isNotBlank() }
        }

private val UNREAD = setOf("HOME_UNREAD", "BLOCK_CHECK_UNAVAILABLE")

/** The server said no, and nothing of it happened. */
val NetworkError.isNo: Boolean get() = code in REFUSED

private val REFUSED = 400..499

/** No answer came back: what was asked may have happened. Anything the server said is known. */
val NetworkError.isUnheard: Boolean get() = code == null

/**
 * What a job includes, Compare bids and the deal agent (docs/product/deal-agent/02-pilot-contract.md). Nothing here is kept:
 * every answer is read when a page needs it, so a limit or a minimum rate is never in the screens' store or on the phone's
 * disk. A 404 can mean that a switch went off meanwhile; the pages then ask [DealSwitches].
 */
@Singleton
@Suppress("TooManyFunctions") // one function per request
class DealsRepository
    @Inject
    constructor(
        private val api: DealsApi,
        private val ai: AIApi,
        private val adultAsk: GigAdultAsk,
    ) {
        private val zone: String get() = ZoneId.systemDefault().id

        suspend fun requirements(
            category: String,
            text: String? = null,
        ): NetworkResult<RequirementsResponse> =
            safeApiCall { api.requirements(RequirementsBody(category, text?.trim()?.take(MOST_WORDS)?.ifEmpty { null })) }

        suspend fun bidPreview(
            gigId: String,
            body: BidPreviewBody,
        ): NetworkResult<BidPreviewResponse> = safeApiCall { api.bidPreview(gigId, body) }

        suspend fun compare(gigId: String): NetworkResult<CompareBidsResponse> = safeApiCall { api.compare(gigId) }

        /** "Release reservation": the helper is free again, and nothing was held or charged. */
        suspend fun release(
            gigId: String,
            bidId: String,
        ): NetworkResult<Unit> = safeApiCall { api.release(gigId, bidId).close() }

        /** What became of a reservation. Null when there never was one, or it couldn't be read. */
        suspend fun reservationReceipt(
            gigId: String,
            bidId: String,
        ): ReservationReceiptDto? = (safeApiCall { api.reservationReceipt(gigId, bidId) } as? NetworkResult.Success)?.data?.receipt

        suspend fun counterDraft(
            gigId: String,
            bidId: String,
        ): NetworkResult<CounterDraftResponse> = safeApiCall { api.counterDraft(gigId, bidId) }

        /** How the server understands the terms, with every default filled in. It gives no permission. */
        @Suppress("LongParameterList") // Each is a field of the one body.
        suspend fun preview(
            role: DealRole,
            terms: DealTermsDto,
            /** A poster's task. */
            gigId: String? = null,
            ruleId: String? = null,
            revision: Int? = null,
            /** Opening the page only reads the server's first terms: whether they are 18 is asked once they look for work. */
            asksAge: Boolean = true,
            /** In place of a task that is posted: the one that is being written. */
            draft: DealSubjectDto? = null,
            /** "Repeat this": its clock and its caps, or null for one search. */
            repeat: DealFields? = null,
            /** What a card of the assistant's filled in from their words, by name. */
            said: List<String>? = null,
        ): NetworkResult<DealPreviewResponse> {
            val body =
                DealPreviewBody(
                    role = role.wire,
                    subject = (gigId?.let { DealSubjectDto(DealSubjectDto.GIG, it) } ?: draft).takeIf { role == DealRole.Poster },
                    terms = terms,
                    deviceTimeZone = zone,
                    ruleId = ruleId,
                    revision = revision,
                    repeat = repeat?.toRaw(),
                    said = said?.ifEmpty { null },
                )
            val first = safeApiCall { api.preview(body) }
            val question = (first as? NetworkResult.Success)?.data?.problems?.firstOrNull { it.code == GigAdultAsk.ADULT_CONFIRM_NEEDED }
            if (!asksAge || question == null || !adultAsk.confirmed(question.line)) return first
            return safeApiCall { api.preview(body) }
        }

        /** Turns on, or changes, exactly what the preview showed. The same card twice is one deal. */
        suspend fun save(cardId: String): NetworkResult<DealSaveResponse> = safeApiCall { api.save(DealSaveBody(cardId)) }

        suspend fun page(id: String): NetworkResult<DealPageResponse> = safeApiCall { api.page(id) }

        suspend fun pause(id: String): NetworkResult<DealSaveResponse> = safeApiCall { api.change(id, AIRuleChangeBody(enabled = false)) }

        suspend fun end(id: String): NetworkResult<DealSaveResponse> = safeApiCall { api.end(id) }

        suspend fun delete(id: String): NetworkResult<Unit> = safeApiCall { ai.deleteRule(id) }

        /** What was completed in a week or a month, read anew each time. */
        suspend fun recap(
            period: String,
            of: String?,
        ): NetworkResult<DealRecapResponse> = safeApiCall { api.recap(period, of) }

        /** What a card of the assistant's was filled with, for the sheet that "Adjust preferences" opens. */
        suspend fun behindTaskCard(cardId: String): NetworkResult<BehindTaskCardDto> = safeApiCall { api.behindTaskCard(cardId) }

        suspend fun behindItemCard(cardId: String): NetworkResult<BehindItemCardDto> = safeApiCall { api.behindItemCard(cardId) }

        suspend fun pausePreview(): NetworkResult<PausePreviewResponse> = safeApiCall { api.pausePreview(zone) }

        private companion object {
            const val MOST_WORDS = 5000
        }
    }
