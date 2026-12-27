package app.pantopus.android.data.deals

import app.pantopus.android.data.api.models.deals.ItemTalkDto
import app.pantopus.android.data.api.models.deals.ItemTalkListDto
import app.pantopus.android.data.api.models.deals.ItemTalkPreviewBody
import app.pantopus.android.data.api.models.deals.ItemTalkPreviewDto
import app.pantopus.android.data.api.models.deals.ItemTalkRefusalDto
import app.pantopus.android.data.api.models.deals.ItemTalkSendDto
import app.pantopus.android.data.api.models.deals.ItemTalkStepBody
import app.pantopus.android.data.api.models.deals.ItemTermsDto
import app.pantopus.android.data.api.models.deals.YouReceiveBody
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.ItemTalksApi
import app.pantopus.android.data.api.services.ItemsApi
import app.pantopus.android.data.moments.serverCode
import com.squareup.moshi.Moshi
import javax.inject.Inject
import javax.inject.Singleton

/** What became of a step in a discussion about an item; as [TalkWent] for a task. */
data class ItemTalkWent(
    val outcome: TalkWent.Outcome,
    /** The newest page, where one came with the answer. */
    val talk: ItemTalkDto? = null,
    /** The server's own sentence, when it said no. */
    val words: String? = null,
    /** Another discussion these two have, to open instead. */
    val other: String? = null,
    /** The page has moved on: what was being written is about an older one. */
    val stale: Boolean = false,
) {
    val sent: Boolean get() = outcome == TalkWent.Outcome.Sent

    override fun toString(): String = "ItemTalkWent($outcome)"
}

/** The steps that are one tap on the discussion's page or its sheet. */
enum class ItemTalkStep(val wire: String) { Offer("offer"), Agree("agree"), Pass("pass") }

/**
 * Offers for discussion about an item. Nothing is kept on the phone, and nothing is ever put aside to be sent later: an offer is
 * about the terms that were on the screen, and one tap is one step whatever the connection does.
 */
@Singleton
class ItemTalksRepository
    @Inject
    constructor(
        private val api: ItemTalksApi,
        private val items: ItemsApi,
        moshi: Moshi,
    ) {
        /** What an amount leaves its seller, in the server's words; null when it can't be read. No app works a fee out. */
        suspend fun youReceive(cents: Int): String? =
            (safeApiCall { items.youReceive(YouReceiveBody(listOf(cents))) } as? NetworkResult.Success)?.data?.sums?.firstOrNull()?.line

        private val refusals = moshi.adapter(ItemTalkRefusalDto::class.java)

        suspend fun list(listingId: String): NetworkResult<ItemTalkListDto> = safeApiCall { api.list(listingId) }

        suspend fun page(
            listingId: String,
            talkId: String,
        ): NetworkResult<ItemTalkDto> = safeApiCall { api.page(listingId, talkId) }

        /** What an offer says and comes to, before it is sent. */
        suspend fun preview(
            listingId: String,
            terms: ItemTermsDto,
            talkId: String?,
            offerId: String?,
        ): NetworkResult<ItemTalkPreviewDto> =
            safeApiCall(surfaceNotFoundBody = true) { api.preview(listingId, ItemTalkPreviewBody(talkId, offerId, terms)) }

        /** Begins one: a buyer's first terms, or a seller's on [offerId]. [lookUp] finds the one it may have begun. */
        suspend fun begin(
            tap: TalkTap,
            listingId: String,
            offerId: String?,
            terms: ItemTermsDto,
            lookUp: suspend () -> NetworkResult<ItemTalkDto?>,
        ): ItemTalkWent =
            step(tap, listOf(offerId, terms), revision = 0, lookUp = lookUp) { id ->
                safeApiCall(surfaceNotFoundBody = true) { api.begin(listingId, ItemTalkStepBody(id, offerId = offerId, terms = terms)) }
            }

        /** One step in [talk], about the page that was on the screen. */
        suspend fun step(
            tap: TalkTap,
            talk: ItemTalkDto,
            what: ItemTalkStep,
            terms: ItemTermsDto? = null,
        ): ItemTalkWent =
            step(tap, listOf(what, terms, talk.revision), talk.revision, { page(talk.listingId, talk.id) }) { id ->
                safeApiCall(surfaceNotFoundBody = true) {
                    api.step(talk.listingId, talk.id, what.wire, ItemTalkStepBody(id, talk.revision, terms = terms))
                }
            }

        suspend fun takeOver(talk: ItemTalkDto): NetworkResult<ItemTalkDto> = safeApiCall { api.takeOver(talk.listingId, talk.id) }

        /** The terms both like, as the buyer's offer. Only ever to the offers of a listing on our own server. */
        suspend fun sendOffer(send: ItemTalkSendDto): NetworkResult<Unit> =
            safeApiCall(surfaceNotFoundBody = true) {
                require(OFFERS_PATH.matches(send.path)) { "Not the address of a listing's offers" }
                api.sendOffer(send.path.removePrefix("/"), send.body).close()
            }

        private suspend fun step(
            tap: TalkTap,
            what: Any,
            revision: Int,
            lookUp: suspend () -> NetworkResult<ItemTalkDto?>,
            send: suspend (String) -> NetworkResult<ItemTalkDto>,
        ): ItemTalkWent {
            val error =
                when (val result = send(tap.idFor(what))) {
                    is NetworkResult.Success -> {
                        tap.done()
                        return ItemTalkWent(TalkWent.Outcome.Sent, result.data)
                    }
                    is NetworkResult.Failure -> result.error
                }
            if (error.code in REFUSED) {
                tap.done()
                val brought = (error as? NetworkError.ClientError)?.body?.let { runCatching { refusals.fromJson(it) }.getOrNull() }
                return ItemTalkWent(
                    TalkWent.Outcome.Refused,
                    talk = brought?.talk,
                    words = error.message,
                    other = brought?.talkId,
                    stale = error.code == CONFLICT,
                )
            }
            // The server couldn't check it: the same tap goes again as itself.
            if (error.serverCode == UNAVAILABLE) return ItemTalkWent(TalkWent.Outcome.NotSent, words = error.message)
            return lost(tap, revision, lookUp())
        }

        /** Only the answer was lost, or all of it: what the page says now decides, and the step is never sent twice. */
        private fun lost(
            tap: TalkTap,
            revision: Int,
            found: NetworkResult<ItemTalkDto?>,
        ): ItemTalkWent {
            if (found is NetworkResult.Failure) return ItemTalkWent(TalkWent.Outcome.Unconfirmed)
            val now = (found as? NetworkResult.Success)?.data ?: return ItemTalkWent(TalkWent.Outcome.NotSent)
            // A step of their own Pantopus in between isn't the one they sent.
            if (now.steps.none { it.mine && !it.automatic && it.revision > revision }) {
                return ItemTalkWent(TalkWent.Outcome.NotSent, now, stale = now.revision != revision)
            }
            tap.done()
            return ItemTalkWent(TalkWent.Outcome.Sent, now)
        }

        private companion object {
            val REFUSED = 400..499
            const val CONFLICT = 409
            const val UNAVAILABLE = "TALK_UNAVAILABLE"
            val OFFERS_PATH = Regex("/api/listings/[A-Za-z0-9-]+/offers")
        }
    }
