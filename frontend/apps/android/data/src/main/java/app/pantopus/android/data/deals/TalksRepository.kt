package app.pantopus.android.data.deals

import app.pantopus.android.data.api.models.deals.TalkBeginBody
import app.pantopus.android.data.api.models.deals.TalkDto
import app.pantopus.android.data.api.models.deals.TalkListResponse
import app.pantopus.android.data.api.models.deals.TalkPreviewBody
import app.pantopus.android.data.api.models.deals.TalkPreviewResponse
import app.pantopus.android.data.api.models.deals.TalkRefusalDto
import app.pantopus.android.data.api.models.deals.TalkReplyDto
import app.pantopus.android.data.api.models.deals.TalkSendDto
import app.pantopus.android.data.api.models.deals.TalkStepBody
import app.pantopus.android.data.api.models.deals.TalkTermsDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.TalksApi
import app.pantopus.android.data.gigs.GigAdultAsk
import app.pantopus.android.data.moments.serverCode
import com.squareup.moshi.Moshi
import org.json.JSONObject
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

/** What became of a step in a discussion. */
data class TalkWent(
    val outcome: Outcome,
    /** The newest page, where one came with the answer. */
    val talk: TalkDto? = null,
    /** The server's own sentence, when it said no. */
    val words: String? = null,
    /** Another discussion these two have, to open instead. */
    val other: String? = null,
    val code: String? = null,
    /** The page has moved on: what was being written is about an older one. */
    val stale: Boolean = false,
) {
    val sent: Boolean get() = outcome == Outcome.Sent

    enum class Outcome {
        Sent,

        /** The server said no. */
        Refused,

        /** It surely didn't arrive, or the server couldn't check it. */
        NotSent,

        /** No answer, and the page can't be read either. */
        Unconfirmed,
    }

    override fun toString(): String = "TalkWent($outcome)"
}

/** One id for one tap: a second try of the same step says so, and is never a second step. */
class TalkTap {
    private var said: Any? = null
    private var id: String = ""

    internal fun idFor(what: Any): String {
        if (what != said) {
            said = what
            id = UUID.randomUUID().toString()
        }
        return id
    }

    internal fun done() {
        said = null
    }
}

/** The steps that are one tap on the discussion's page or one of its sheets. */
sealed interface TalkStep {
    data class Offer(val terms: TalkTermsDto) : TalkStep

    data class Ask(val about: List<String>) : TalkStep

    data class Answer(val answer: TalkReplyDto) : TalkStep

    data object Agree : TalkStep

    data object Pass : TalkStep
}

/**
 * Offers for discussion (docs/product/deal-agent/05-negotiation-contract.md). Nothing is kept on the phone, and nothing is ever
 * put aside to be sent later: an offer is about the terms that were on the screen.
 */
@Singleton
class TalksRepository
    @Inject
    constructor(
        private val api: TalksApi,
        private val adultAsk: GigAdultAsk,
        moshi: Moshi,
    ) {
        private val refusals = moshi.adapter(TalkRefusalDto::class.java)

        /** A helper's own discussion on a task, or that one can begin. */
        suspend fun list(gigId: String): NetworkResult<TalkListResponse> = safeApiCall { api.list(gigId) }

        suspend fun page(
            gigId: String,
            talkId: String,
        ): NetworkResult<TalkDto> = safeApiCall { api.page(gigId, talkId) }

        /** What an offer says and comes to, before it is sent. */
        suspend fun preview(
            gigId: String,
            terms: TalkTermsDto,
            talkId: String? = null,
            bidId: String? = null,
        ): NetworkResult<TalkPreviewResponse> =
            safeApiCall(surfaceNotFoundBody = true) { api.preview(gigId, TalkPreviewBody(talkId, bidId, terms)) }

        /** Begins one: a helper's first terms, or a poster's on [bidId]. [lookUp] finds the one it may have begun. */
        suspend fun begin(
            tap: TalkTap,
            gigId: String,
            bidId: String?,
            terms: TalkTermsDto?,
            about: List<String>?,
            lookUp: suspend () -> NetworkResult<TalkDto?>,
        ): TalkWent =
            step(tap, listOf(bidId, terms, about), revision = 0, lookUp = lookUp) { id ->
                safeApiCall(surfaceNotFoundBody = true) { api.begin(gigId, TalkBeginBody(id, bidId, terms, about)) }
            }

        /** One step in [talk], about the page that was on the screen. */
        suspend fun step(
            tap: TalkTap,
            talk: TalkDto,
            what: TalkStep,
        ): TalkWent =
            step(tap, what to talk.revision, talk.revision, { page(talk.gigId, talk.id) }) { id ->
                val body = TalkStepBody(id, talk.revision)
                safeApiCall(surfaceNotFoundBody = true) {
                    when (what) {
                        is TalkStep.Offer -> api.step(talk.gigId, talk.id, "offer", body.copy(terms = what.terms))
                        is TalkStep.Ask -> api.step(talk.gigId, talk.id, "ask", body.copy(about = what.about))
                        is TalkStep.Answer -> api.step(talk.gigId, talk.id, "answer", body.copy(answer = what.answer))
                        TalkStep.Agree -> api.step(talk.gigId, talk.id, "agree", body)
                        TalkStep.Pass -> api.step(talk.gigId, talk.id, "pass", body)
                    }
                }
            }

        /** From now on this person writes here, and their Pantopus doesn't. */
        suspend fun takeOver(talk: TalkDto): NetworkResult<TalkDto> = safeApiCall { api.takeOver(talk.gigId, talk.id) }

        /** The terms both like, as today's bid. Only ever to a bid's own address on our server. */
        suspend fun sendBid(send: TalkSendDto): NetworkResult<Unit> =
            adultAsk.asking {
                safeApiCall(surfaceNotFoundBody = true) {
                    require(BID_PATH.matches(send.path)) { "Not a bid's address" }
                    val path = send.path.removePrefix("/")
                    (if (send.method == "PUT") api.changeBid(path, send.body) else api.sendBid(path, send.body)).close()
                }
            }

        private suspend fun step(
            tap: TalkTap,
            what: Any,
            revision: Int,
            lookUp: suspend () -> NetworkResult<TalkDto?>,
            send: suspend (String) -> NetworkResult<TalkDto>,
        ): TalkWent {
            val id = tap.idFor(what)
            val error =
                when (val result = adultAsk.asking { send(id) }) {
                    is NetworkResult.Success -> {
                        tap.done()
                        return TalkWent(TalkWent.Outcome.Sent, result.data)
                    }
                    is NetworkResult.Failure -> result.error
                }
            if (error.code in REFUSED) {
                tap.done()
                val brought = (error as? NetworkError.ClientError)?.body?.let { runCatching { refusals.fromJson(it) }.getOrNull() }
                return TalkWent(
                    TalkWent.Outcome.Refused,
                    talk = brought?.talk,
                    words = error.message,
                    other = brought?.talkId,
                    code = error.serverCode,
                    stale = error.code == CONFLICT,
                )
            }
            // The server couldn't check it: the same tap goes again as itself.
            if (error.serverCode == UNAVAILABLE) return TalkWent(TalkWent.Outcome.NotSent, words = error.said, code = UNAVAILABLE)
            return lost(tap, revision, lookUp())
        }

        /** Only the answer was lost, or all of it: what the page says now decides, and the step is never sent twice. */
        private fun lost(
            tap: TalkTap,
            revision: Int,
            found: NetworkResult<TalkDto?>,
        ): TalkWent {
            val now =
                when (found) {
                    is NetworkResult.Failure -> return TalkWent(TalkWent.Outcome.Unconfirmed)
                    is NetworkResult.Success -> found.data ?: return TalkWent(TalkWent.Outcome.NotSent)
                }
            // A step of their own Pantopus in between isn't the one they sent.
            if (now.steps.none { it.mine && !it.automatic && it.revision > revision }) {
                return TalkWent(TalkWent.Outcome.NotSent, now, stale = now.revision != revision)
            }
            tap.done()
            return TalkWent(TalkWent.Outcome.Sent, now)
        }

        /** The server's sentence, also where the app has its own for the status. */
        private val NetworkError.said: String
            get() =
                (this as? NetworkError.Server)?.body?.let { body ->
                    runCatching { JSONObject(body).optString("error") }.getOrNull()?.takeIf { it.isNotBlank() }
                } ?: message

        private companion object {
            val REFUSED = 400..499
            const val CONFLICT = 409
            const val UNAVAILABLE = "TALK_UNAVAILABLE"
            val BID_PATH = Regex("/api/gigs/[A-Za-z0-9-]+/bids(/[A-Za-z0-9-]+)?")
        }
    }
