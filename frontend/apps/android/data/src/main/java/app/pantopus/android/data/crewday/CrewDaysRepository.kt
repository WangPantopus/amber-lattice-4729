@file:Suppress("TooManyFunctions")

package app.pantopus.android.data.crewday

import app.pantopus.android.data.api.models.crewday.CrewDayAskAnswerBody
import app.pantopus.android.data.api.models.crewday.CrewDayAskDateBody
import app.pantopus.android.data.api.models.crewday.CrewDayAskIdBody
import app.pantopus.android.data.api.models.crewday.CrewDayCardBody
import app.pantopus.android.data.api.models.crewday.CrewDayCardDeviceBody
import app.pantopus.android.data.api.models.crewday.CrewDayCardSetupDto
import app.pantopus.android.data.api.models.crewday.CrewDayChargeOkDto
import app.pantopus.android.data.api.models.crewday.CrewDayCheckBody
import app.pantopus.android.data.api.models.crewday.CrewDayDebitBody
import app.pantopus.android.data.api.models.crewday.CrewDayDebitSetupDto
import app.pantopus.android.data.api.models.crewday.CrewDayDetailsBody
import app.pantopus.android.data.api.models.crewday.CrewDayExtraAnswerBody
import app.pantopus.android.data.api.models.crewday.CrewDayHearAgainBody
import app.pantopus.android.data.api.models.crewday.CrewDayHomeSaveBody
import app.pantopus.android.data.api.models.crewday.CrewDayHomeSaveDto
import app.pantopus.android.data.api.models.crewday.CrewDayInsteadBody
import app.pantopus.android.data.api.models.crewday.CrewDayNewDateBody
import app.pantopus.android.data.api.models.crewday.CrewDayNoteBody
import app.pantopus.android.data.api.models.crewday.CrewDayOfferDto
import app.pantopus.android.data.api.models.crewday.CrewDayPayBody
import app.pantopus.android.data.api.models.crewday.CrewDayPhotosBody
import app.pantopus.android.data.api.models.crewday.CrewDayPublicDto
import app.pantopus.android.data.api.models.crewday.CrewDayQuestionDto
import app.pantopus.android.data.api.models.crewday.CrewDayQuoteBody
import app.pantopus.android.data.api.models.crewday.CrewDayQuoteResponse
import app.pantopus.android.data.api.models.crewday.CrewDayRecommendBody
import app.pantopus.android.data.api.models.crewday.CrewDayRemindBody
import app.pantopus.android.data.api.models.crewday.CrewDayReminderBody
import app.pantopus.android.data.api.models.crewday.CrewDayReportBody
import app.pantopus.android.data.api.models.crewday.CrewDayRequestPageDto
import app.pantopus.android.data.api.models.crewday.CrewDayReservationDto
import app.pantopus.android.data.api.models.crewday.CrewDayReservationHomeBody
import app.pantopus.android.data.api.models.crewday.CrewDayReservationResponse
import app.pantopus.android.data.api.models.crewday.CrewDayReserveChoiceBody
import app.pantopus.android.data.api.models.crewday.CrewDayReservePreviewDto
import app.pantopus.android.data.api.models.crewday.CrewDaySettleBody
import app.pantopus.android.data.api.models.crewday.CrewDayShareAddressBody
import app.pantopus.android.data.api.models.crewday.CrewDayTextBody
import app.pantopus.android.data.api.models.crewday.CrewDayTryDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitResponse
import app.pantopus.android.data.api.models.crewday.CrewDayWorksBody
import app.pantopus.android.data.api.models.crewday.CrewDaysTodayResponse
import app.pantopus.android.data.api.models.crewday.MyCrewDaysResponse
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.CrewDayOpenedApi
import app.pantopus.android.data.api.services.CrewDaysApi
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/**
 * A household's side of Crew Day (docs/product/crew-day/README.md): the invitation, its visits, Your Crew Days, Today and
 * asking for a day. Each step answers the visit as the server has it now; nothing here decides a state or adds up money.
 */
@Singleton
open class CrewDaysRepository
    @Inject
    constructor(
        private val api: CrewDaysApi,
        private val counting: CrewDayOpenedApi,
    ) {
        open suspend fun invitation(code: String): NetworkResult<CrewDayOfferDto> = crewDayCall { api.invitation(code) }

        private var askReads = false

        /** A yes holds as long as the app runs; a no is asked again, since the server may be newer by then. */
        open suspend fun askReadsCrewDays(): Boolean {
            if (!askReads) askReads = (crewDayCall { api.askReads() } as? NetworkResult.Success)?.data?.crewDayReads == 1
            return askReads
        }

        /** Never fails the page: only a count for the crew. */
        open suspend fun opened(code: String) {
            crewDayCall { counting.opened(code) }
        }

        open suspend fun quote(
            code: String,
            body: CrewDayQuoteBody,
        ): NetworkResult<CrewDayQuoteResponse> =
            crewDayCall { body.answers?.let { api.quoteAnswered(code, body.answered(it).body()) } ?: api.quote(code, body) }

        open suspend fun forBusiness(businessId: String): NetworkResult<List<CrewDayPublicDto>> =
            crewDayCall { api.forBusiness(businessId).days }

        open suspend fun start(
            code: String,
            body: CrewDayDetailsBody,
        ): NetworkResult<CrewDayVisitDto> =
            visitOf { body.answers?.let { api.startAnswered(code, body.answered(it).body()) } ?: api.start(code, body) }

        open suspend fun mine(): NetworkResult<MyCrewDaysResponse> = crewDayCall { api.mine() }

        open suspend fun today(): NetworkResult<CrewDaysTodayResponse> = crewDayCall { api.today() }

        open suspend fun dismiss(dayId: String): NetworkResult<Unit> = crewDayCall { api.dismiss(dayId).close() }

        /** The questions for each kind of work; null where the server doesn't have them. */
        open suspend fun questions(): Map<String, List<CrewDayQuestionDto>>? =
            (crewDayCall { api.questions() } as? NetworkResult.Success)?.data?.services?.associate { it.service to it.questions }

        open suspend fun askForDay(body: CrewDayAskBody): NetworkResult<Unit> = crewDayCall { api.askForDay(body.json().body()).close() }

        open suspend fun withdrawRequest(requestId: String): NetworkResult<Unit> = crewDayCall { api.withdrawRequest(requestId).close() }

        // ── Asking, joining, and the crews' offers ──

        open suspend fun request(requestId: String): NetworkResult<CrewDayRequestPageDto> = crewDayCall { api.request(requestId) }

        open suspend fun changeRequest(
            requestId: String,
            body: CrewDayRequestChangeBody,
        ): NetworkResult<CrewDayRequestPageDto> = crewDayCall { api.changeRequest(requestId, body.json().body()) }

        open suspend fun join(
            requestId: String,
            body: CrewDayInterestBody,
        ): NetworkResult<Unit> = crewDayCall { api.join(requestId, body.json().body()).close() }

        open suspend fun unjoin(
            requestId: String,
            homeId: String? = null,
        ): NetworkResult<Unit> = crewDayCall { api.unjoin(requestId, homeId).close() }

        open suspend fun notInterested(requestId: String): NetworkResult<Unit> = crewDayCall { api.notInterested(requestId).close() }

        /** [step]: `choose`, `change-mind` or `ask-again`. */
        open suspend fun answerOffer(
            offerId: String,
            step: String,
        ): NetworkResult<CrewDayRequestPageDto> = crewDayCall { api.answerOffer(offerId, step) }

        open suspend fun recommend(
            offerId: String,
            on: Boolean,
        ): NetworkResult<CrewDayRequestPageDto> = crewDayCall { api.recommend(offerId, CrewDayRecommendBody(on)) }

        open suspend fun sayWorks(
            offerId: String,
            body: CrewDayWorksBody,
        ): NetworkResult<CrewDayRequestPageDto> = crewDayCall { api.sayWorks(offerId, body) }

        // ── Reserving before a crew has said yes ──

        open suspend fun reservation(
            requestId: String,
            homeId: String?,
        ): NetworkResult<CrewDayReservationDto> = crewDayCall { api.reservation(requestId, homeId).reservation }

        open suspend fun previewReservation(
            requestId: String,
            choice: CrewDayReserveChoiceBody,
        ): NetworkResult<CrewDayReservePreviewDto> = crewDayCall { api.previewReservation(requestId, choice).preview }

        open suspend fun reservationCardSetup(requestId: String): NetworkResult<CrewDayCardSetupDto> =
            crewDayCall { api.reservationCardSetup(requestId) }

        /** The yes to what was previewed; [change]: in place of an earlier one. */
        open suspend fun reserve(
            requestId: String,
            choice: CrewDayReserveChoiceBody,
            change: Boolean,
        ): NetworkResult<CrewDayReservationResponse> =
            crewDayCall { if (change) api.changeReservation(requestId, choice) else api.reserveFirst(requestId, choice) }

        /** What became of the yes with this number. */
        open suspend fun settleReservation(
            requestId: String,
            homeId: String?,
            tryId: String,
        ): NetworkResult<CrewDayReservationResponse> =
            crewDayCall { api.settleReservation(requestId, tryId, CrewDayReservationHomeBody(homeId)) }

        open suspend fun leaveReservation(
            requestId: String,
            homeId: String?,
        ): NetworkResult<CrewDayReservationDto> = crewDayCall { api.leaveReservation(requestId, homeId).reservation }

        // ── One visit ──

        open suspend fun visit(id: String): NetworkResult<CrewDayVisitDto> = visitOf { api.visit(id) }

        open suspend fun setDetails(
            id: String,
            body: CrewDayDetailsBody,
        ): NetworkResult<CrewDayVisitDto> =
            visitOf { body.answers?.let { api.setDetailsAnswered(id, body.answered(it).body()) } ?: api.setDetails(id, body) }

        open suspend fun sendMessage(
            id: String,
            text: String,
        ): NetworkResult<CrewDayVisitDto> = visitOf { api.sendMessage(id, CrewDayTextBody(text)) }

        open suspend fun debitSetup(id: String): NetworkResult<CrewDayDebitSetupDto> = crewDayCall { api.debitSetup(id) }

        open suspend fun saveDebit(
            id: String,
            body: CrewDayDebitBody,
        ): NetworkResult<CrewDayVisitDto> = visitOf { api.saveDebit(id, body) }

        open suspend fun endDebit(
            id: String,
            body: CrewDayDebitBody,
        ): NetworkResult<CrewDayVisitDto> = visitOf { api.endDebit(id, body) }

        open suspend fun cardSetup(
            id: String,
            googlePay: Boolean = false,
            /** Only for a price with its tax on top. */
            revision: String? = null,
        ): NetworkResult<CrewDayCardSetupDto> =
            crewDayCall {
                val device = if (googlePay) mapOf("google_pay" to "now") else null
                api.cardSetup(id, CrewDayCardDeviceBody(device, revision))
            }

        /** Reserves with the card just saved, for exactly the total that was shown. */
        open suspend fun reserve(
            id: String,
            body: CrewDayCardBody,
        ): NetworkResult<CrewDayVisitResponse> = crewDayCall { api.reserve(id, body) }

        open suspend fun changeCard(
            id: String,
            body: CrewDayCardBody,
        ): NetworkResult<CrewDayVisitResponse> = crewDayCall { api.changeCard(id, body) }

        open suspend fun moveVisit(
            id: String,
            yes: CrewDayInsteadBody,
        ): NetworkResult<CrewDayVisitResponse> = crewDayCall { api.moveVisit(id, yes) }

        open suspend fun hideInstead(
            id: String,
            code: String,
        ): NetworkResult<CrewDayVisitDto> = visitOf { api.hideInstead(id, CrewDayInsteadBody(code)) }

        open suspend fun checkCard(
            id: String,
            /** Of the card the bank's page was opened for. */
            shown: String,
            tryId: String? = null,
        ): NetworkResult<CrewDayVisitResponse> = crewDayCall { api.checkCard(id, CrewDayCheckBody(shown, tryId)) }

        open suspend fun leave(id: String): NetworkResult<CrewDayVisitDto> = visitOf { api.leave(id) }

        open suspend fun setAccess(
            id: String,
            note: String,
        ): NetworkResult<CrewDayVisitDto> = visitOf { api.setAccess(id, CrewDayNoteBody(note)) }

        open suspend fun gateReady(id: String): NetworkResult<CrewDayVisitDto> = visitOf { api.gateReady(id) }

        open suspend fun priceAgain(id: String): NetworkResult<CrewDayVisitDto> = visitOf { api.priceAgain(id) }

        /** One of the dates offered, or `cancel`. */
        open suspend fun pickDate(
            id: String,
            body: CrewDayNewDateBody,
        ): NetworkResult<CrewDayVisitResponse> = crewDayCall { api.pickDate(id, body) }

        open suspend fun answerExtra(
            id: String,
            body: CrewDayExtraAnswerBody,
        ): NetworkResult<CrewDayVisitResponse> = crewDayCall { api.answerExtra(id, body) }

        open suspend fun looksGood(
            id: String,
            yes: CrewDayChargeOkDto? = null,
            tryId: String? = null,
        ): NetworkResult<CrewDayVisitResponse> = crewDayCall { api.looksGood(id, CrewDayPayBody(yes, tryId)) }

        open suspend fun pay(
            id: String,
            yes: CrewDayChargeOkDto,
            tryId: String? = null,
        ): NetworkResult<CrewDayVisitResponse> = crewDayCall { api.pay(id, CrewDayPayBody(yes, tryId)) }

        open suspend fun reportProblem(
            id: String,
            body: CrewDayReportBody,
        ): NetworkResult<CrewDayVisitDto> = visitOf { api.reportProblem(id, body) }

        open suspend fun shareAddress(
            id: String,
            on: Boolean,
        ): NetworkResult<CrewDayVisitDto> = visitOf { api.shareAddress(id, CrewDayShareAddressBody(on)) }

        open suspend fun answerAsk(
            id: String,
            body: CrewDayAskAnswerBody,
        ): NetworkResult<CrewDayVisitResponse> = crewDayCall { api.answerAsk(id, body) }

        open suspend fun askDate(
            id: String,
            body: CrewDayAskDateBody,
        ): NetworkResult<CrewDayVisitDto> = visitOf { api.askDate(id, body) }

        open suspend fun endAsk(
            id: String,
            askId: String,
        ): NetworkResult<CrewDayVisitDto> = visitOf { api.endAsk(id, CrewDayAskIdBody(askId)) }

        open suspend fun settleProblem(
            id: String,
            body: CrewDaySettleBody,
        ): NetworkResult<CrewDayVisitResponse> = crewDayCall { api.settleProblem(id, body) }

        open suspend fun settleTry(
            id: String,
            tryId: String,
        ): NetworkResult<CrewDayVisitResponse> = crewDayCall { api.settleTry(id, tryId) }

        open suspend fun homeSave(id: String): NetworkResult<CrewDayHomeSaveDto> = crewDayCall { api.homeSave(id) }

        /** [shown]: the code of what was read before the yes. */
        open suspend fun saveToHome(
            id: String,
            showPrice: Boolean,
            shown: String?,
        ): NetworkResult<CrewDayHomeSaveDto> = crewDayCall { api.saveToHome(id, CrewDayHomeSaveBody(showPrice, shown)) }

        open suspend fun withdrawProblem(id: String): NetworkResult<CrewDayVisitDto> = visitOf { api.withdrawProblem(id) }

        open suspend fun appealProblem(
            id: String,
            note: String,
        ): NetworkResult<CrewDayVisitDto> = visitOf { api.appealProblem(id, CrewDayNoteBody(note)) }

        open suspend fun setPhotos(
            id: String,
            paths: List<String>,
        ): NetworkResult<CrewDayVisitDto> = visitOf { api.setPhotos(id, CrewDayPhotosBody(paths)) }

        open suspend fun remindNextSeason(
            id: String,
            on: Boolean,
        ): NetworkResult<CrewDayVisitDto> = visitOf { api.remind(id, CrewDayRemindBody(on)) }

        open suspend fun setReminder(
            id: String,
            on: Boolean,
            months: Int?,
        ): NetworkResult<CrewDayVisitDto> = visitOf { api.setReminder(id, CrewDayReminderBody(on, months)) }

        open suspend fun setHearAgain(
            id: String,
            on: Boolean,
        ): NetworkResult<CrewDayVisitDto> = visitOf { api.setHearAgain(id, CrewDayHearAgainBody(on)) }

        /** Sends one JPEG for a price ([forProblem] false) or a report; answers the path a write names it by. */
        open suspend fun uploadPhoto(
            id: String,
            jpeg: ByteArray,
            forProblem: Boolean,
        ): NetworkResult<String> =
            crewDayCall {
                val purpose = (if (forProblem) "problem" else "request").toRequestBody("text/plain".toMediaType())
                api.uploadVisitPhoto(id, purpose, crewDayPhotoPart(jpeg)).path
            }

        private suspend inline fun visitOf(crossinline call: suspend () -> CrewDayVisitResponse): NetworkResult<CrewDayVisitDto> =
            crewDayCall { requireNotNull(call().booking) { "no booking in the answer" } }
    }

/** The visit in a step's answer, for a step that needs nothing else of it. */
fun NetworkResult<CrewDayVisitResponse>.visitAlone(): NetworkResult<CrewDayVisitDto> =
    when (this) {
        is NetworkResult.Failure -> this
        is NetworkResult.Success ->
            data.booking?.let { NetworkResult.Success(it) }
                ?: NetworkResult.Failure(NetworkError.Decoding(IllegalArgumentException("no booking in the answer")))
    }

/** The same for a reservation's yes, see [tried]. */
val NetworkResult<CrewDayReservationResponse>.reservationTry: CrewDayTryDto?
    get() =
        when (this) {
            is NetworkResult.Success -> data.tried
            is NetworkResult.Failure -> error.crewDayTry
        }

/** What became of the tap with a number; null where the answer doesn't say, and without one. */
val NetworkResult<CrewDayVisitResponse>.tried: CrewDayTryDto?
    get() =
        when (this) {
            is NetworkResult.Success -> data.tried
            is NetworkResult.Failure -> error.crewDayTry
        }

/** A call whose refusals keep the server's own sentence, a 403's and a 404's too. */
internal suspend inline fun <T> crewDayCall(crossinline block: suspend () -> T): NetworkResult<T> =
    try {
        safeApiCall(surfaceForbiddenBody = true, surfaceNotFoundBody = true, block = block)
    } catch (error: IllegalArgumentException) {
        NetworkResult.Failure(NetworkError.Decoding(error))
    }

internal fun crewDayPhotoPart(jpeg: ByteArray): MultipartBody.Part =
    MultipartBody.Part.createFormData("photo", "photo.jpg", jpeg.toRequestBody("image/jpeg".toMediaType()))

/** The body of a refusal: `{ "error": "<words for people>", "code": "<CODE>" }`. */
private fun NetworkError.crewDayBody(): JSONObject? =
    when (this) {
        is NetworkError.ClientError -> body
        is NetworkError.Forbidden -> body
        is NetworkError.Server -> body
        else -> null
    }?.let { runCatching { JSONObject(it) }.getOrNull() }

/** What was refused, for the app: `QUOTE_CHANGED`, `CARD_DECLINED`, `BOOKING_CLOSED`… */
val NetworkError.crewDayCode: String?
    get() = crewDayBody()?.optString("code")?.takeIf { it.isNotBlank() }

/** Why, where a code has several reasons: `ADDRESS_INEXACT` with `TAX_NOT_KNOWN`. Null from an older server. */
val NetworkError.crewDayReason: String?
    get() = crewDayBody()?.takeUnless { it.isNull("reason") }?.optString("reason")?.takeIf { it.isNotBlank() }

/**
 * A refused step that takes a home or a day away: off its route, or a visit or day that isn't there for this person. Any other no is
 * about the step alone, and a 404 without a code is a server that doesn't know the step yet.
 */
val NetworkError.takesAway: Boolean
    get() = crewDayCode.let { it == NOT_ON_ROUTE_TEAM || (it == "NOT_FOUND" && code == NetworkError.NotFound.code) }

private const val WALLET_REFUSAL = 422

/** Only for the direct answer to a numbered card change. Do not coerce strings into permission to try again. */
fun NetworkError.refusedCrewWallet(number: String?): Boolean {
    if (code != WALLET_REFUSAL || number.isNullOrBlank()) return false
    val body = crewDayBody()?.takeIf { it.opt("code") == "WALLET_NOT_HERE" } ?: return false
    val attempt = body.optJSONObject("try") ?: return false
    return attempt.opt("id") == number && attempt.opt("outcome") == "refused" &&
        attempt.opt("known") == true && attempt.opt("again") == true
}

/** What of a form was refused, by the server's own name for it: `capacity`, `minutes_per_home`… */
val NetworkError.crewDayField: String?
    get() = crewDayBody()?.takeUnless { it.isNull("field") }?.optString("field")?.takeIf { it.isNotBlank() }

/** The step a refusal still leaves open: `new_time`, `release`; null for none. */
val NetworkError.crewDayNext: String?
    get() = crewDayBody()?.takeUnless { it.isNull("next") }?.optString("next")?.takeIf { it.isNotBlank() }

/** From the refusal of a card that came after the visit was paid: which payment went through, in the server's words. */
val NetworkError.crewDayFirstPayment: String?
    get() =
        crewDayBody()?.optJSONObject("first_payment")
            ?.takeUnless { it.isNull("text") }?.optString("text")?.takeIf { it.isNotBlank() }

/** What a refusal says of the tap with a number. */
private val NetworkError.crewDayTry: CrewDayTryDto?
    get() =
        crewDayBody()?.optJSONObject("try")?.let {
            CrewDayTryDto(
                id = it.opt("id") as? String ?: "",
                outcome = it.opt("outcome") as? String ?: "",
                known = it.opt("known") == true,
                again = it.opt("again") as? Boolean,
                text = it.takeUnless { one -> one.isNull("text") }?.optString("text"),
            )
        }

/** The server's own sentence, else this error's plain words. */
val NetworkError.crewDayMessage: String
    get() =
        crewDayBody()?.optString("error")?.takeIf { it.isNotBlank() && !NetworkError.ClientError.isMachineCode(it) } ?: message
