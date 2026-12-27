package app.pantopus.android.data.deals

import app.pantopus.android.data.api.models.deals.HandoverCodeDto
import app.pantopus.android.data.api.models.deals.HandoverTimeBody
import app.pantopus.android.data.api.models.deals.KeptConfirmDto
import app.pantopus.android.data.api.models.deals.KeptOfferDto
import app.pantopus.android.data.api.models.deals.LetGoBody
import app.pantopus.android.data.api.models.deals.ProblemBody
import app.pantopus.android.data.api.models.deals.SeenTotalBody
import app.pantopus.android.data.api.models.deals.SuggestedTimeDto
import app.pantopus.android.data.api.models.deals.TypedCodeBody
import app.pantopus.android.data.api.models.listing_offers.CompleteListingOfferBody
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.HandoverApi
import app.pantopus.android.data.moments.serverCode
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/** One tap on the page of an item that is kept. */
sealed interface HandoverStep {
    /** Either side cancels; [reason] once one is asked. */
    data class LetGo(val reason: String?) : HandoverStep

    data class Problem(val what: String, val hasIt: Boolean) : HandoverStep

    /** The buyer's yes to exactly this total and these terms. */
    data class Confirm(val seen: KeptConfirmDto) : HandoverStep

    /** The buyer has it, and no card is held for it: nothing is charged. */
    data object Received : HandoverStep

    /** The seller was paid another way, and the buyer has it. */
    data object PaidAnotherWay : HandoverStep

    /** The seller types the buyer's code. */
    class Code(val digits: String) : HandoverStep

    data object DontHave : HandoverStep

    data object StillHave : HandoverStep

    data object HandedOver : HandoverStep

    /** Another time for it (contract 11.1), said in words the page can be compared with when only the answer got lost. */
    sealed interface NewTime : HandoverStep {
        data class Suggest(val startsAt: String, val endsAt: String) : NewTime

        /** Whoever was asked: with their yes it is the time that counts, with their no the old one stands. */
        data class Answer(val open: SuggestedTimeDto, val yes: Boolean) : NewTime

        data class TakeBack(val open: SuggestedTimeDto) : NewTime
    }
}

/** What became of a step: [words] is the server's own sentence, when it said no; null when nobody knows whether it arrived. */
sealed interface HandoverWent {
    data object Went : HandoverWent

    data class Refused(val words: String, val code: String?) : HandoverWent

    data object Unheard : HandoverWent
}

/**
 * An item that is kept for its buyer, and how it changes hands (docs/product/deal-agent/09-commitment-contract.md, section 5).
 * Nothing is sent later: at the door only the page as it is now counts, so whoever sends a step reads the page again after it,
 * whatever came of it. Only the buyer's code is kept on the phone (HandoverCodeStore.kt).
 */
@Singleton
class HandoverRepository
    @Inject
    constructor(
        private val api: HandoverApi,
    ) {
        /** Everything there is on the item for this person: a seller's offers, or a buyer's own. */
        suspend fun offers(listingId: String): NetworkResult<List<KeptOfferDto>> =
            when (val result = safeApiCall { api.offers(listingId) }) {
                is NetworkResult.Success -> NetworkResult.Success(result.data.offers)
                is NetworkResult.Failure -> result
            }

        suspend fun send(
            listingId: String,
            offerId: String,
            step: HandoverStep,
        ): HandoverWent {
            val result =
                safeApiCall(surfaceForbiddenBody = true, surfaceNotFoundBody = true) {
                    when (step) {
                        is HandoverStep.LetGo -> api.letGo(listingId, offerId, LetGoBody(step.reason))
                        is HandoverStep.Problem -> api.problem(listingId, offerId, ProblemBody(step.what, step.hasIt))
                        is HandoverStep.Confirm ->
                            api.complete(listingId, offerId, CompleteListingOfferBody(step.seen.totalCents, step.seen.termsKey))
                        HandoverStep.Received -> api.complete(listingId, offerId, CompleteListingOfferBody())
                        HandoverStep.PaidAnotherWay -> api.complete(listingId, offerId, CompleteListingOfferBody(paidAnotherWay = true))
                        is HandoverStep.Code -> api.confirmCode(listingId, offerId, TypedCodeBody(step.digits))
                        HandoverStep.DontHave -> api.say(listingId, offerId, "dont-have")
                        HandoverStep.StillHave -> api.say(listingId, offerId, "still-have")
                        HandoverStep.HandedOver -> api.say(listingId, offerId, "handed-over")
                        is HandoverStep.NewTime -> api.time(listingId, offerId, step.body)
                    }.close()
                }
            return when (result) {
                is NetworkResult.Success -> HandoverWent.Went
                is NetworkResult.Failure -> result.error.went
            }
        }

        /** The code that counts for this hold and these terms. */
        suspend fun code(
            listingId: String,
            offerId: String,
            seen: KeptConfirmDto,
        ): NetworkResult<HandoverCodeDto> = safeApiCall { api.code(listingId, offerId, SeenTotalBody(seen.totalCents, seen.termsKey)) }

        private val HandoverStep.NewTime.body: HandoverTimeBody
            get() =
                when (this) {
                    is HandoverStep.NewTime.Suggest -> HandoverTimeBody("suggest", startsAt = startsAt, endsAt = endsAt)
                    is HandoverStep.NewTime.Answer -> HandoverTimeBody(if (yes) "yes" else "no", id = open.id)
                    is HandoverStep.NewTime.TakeBack -> HandoverTimeBody("take_back", id = open.id)
                }

        private val NetworkError.went: HandoverWent
            get() {
                val said = serverCode
                // The server says itself that nothing has happened; any other fault of its own leaves that open.
                val sure = code in REFUSED || said in NOTHING_HAPPENED
                return if (sure) HandoverWent.Refused(sentence ?: message, said) else HandoverWent.Unheard
            }

        private val NetworkError.sentence: String?
            get() {
                val body = (this as? NetworkError.Server)?.body ?: (this as? NetworkError.ClientError)?.body ?: return null
                return runCatching { JSONObject(body).optString("error") }.getOrNull()?.takeIf { it.isNotBlank() }
            }

        private companion object {
            val REFUSED = 400..499
            val NOTHING_HAPPENED = setOf("TRY_AGAIN", "PAYMENT_CHECK_FAILED")
        }
    }
