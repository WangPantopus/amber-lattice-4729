package app.pantopus.android.data.ideas

import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.ideas.IdeaAnswerDto
import app.pantopus.android.data.api.models.ideas.IdeaAskedDto
import app.pantopus.android.data.api.models.ideas.IdeaRequest
import app.pantopus.android.data.api.models.ideas.IdeaWhereDto
import app.pantopus.android.data.api.services.IdeasApi
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.takencare.FindingThingsFeature
import com.squareup.moshi.JsonDataException
import java.io.IOException
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.ZoneId
import javax.inject.Inject
import javax.inject.Singleton

/** What came of one request (contract, sections 4.2 and 4.4). */
sealed interface IdeaResult {
    data class Answer(
        val answer: IdeaAnswerDto,
    ) : IdeaResult

    /** The switch is off on the server: the old screens. */
    data object Off : IdeaResult

    /** Too many for now; not before [until] (ms), and never asked again by itself. */
    data class Limited(
        val until: Long,
    ) : IdeaResult

    data object Offline : IdeaResult

    data object Unavailable : IdeaResult
}

/**
 * One idea at a time (`POST /api/ideas`). Nothing is kept here or in the screens' store: where the person is lives only
 * in the screen that asked, for that one answer (section 5).
 */
@Singleton
class IdeasRepository
    @Inject
    constructor(
        private val api: IdeasApi,
        private val network: NetworkMonitor,
        private val feature: FindingThingsFeature,
    ) {
        /** The account that was told to wait, and until when (ms). */
        @Volatile private var waits: Pair<String?, Long>? = null

        /**
         * Until when the server asked this person to wait, whichever screen it was: asked before, it would only refuse
         * again. 0 without one.
         */
        fun waitsUntil(): Long = waits?.takeIf { it.first == feature.account }?.second ?: 0L

        @Suppress("ReturnCount") // each reason not to ask leaves at once
        suspend fun find(
            want: String,
            where: IdeaWhereDto?,
            shown: List<String>,
            /** With [ORDER]: what the last answer looked for. */
            asked: IdeaAskedDto? = null,
        ): IdeaResult {
            // Offline the server isn't asked, and nothing waits to be sent later (section 9).
            if (!network.isOnline.value) return IdeaResult.Offline
            waitsUntil().let { if (System.currentTimeMillis() < it) return IdeaResult.Limited(it) }
            when (feature.mayAsk()) {
                false -> return IdeaResult.Off
                null -> return IdeaResult.Unavailable
                true -> Unit
            }
            val request =
                IdeaRequest(
                    want,
                    where,
                    shown.takeLast(MOST_SHOWN),
                    OPENS,
                    ZoneId.systemDefault().id,
                    words = asked?.words,
                    by = asked?.by,
                    mostCents = asked?.mostCents,
                    avoid = asked?.avoid,
                )
            return try {
                val response = api.find(request)
                val answer = response.body()
                when {
                    response.isSuccessful && answer != null -> IdeaResult.Answer(answer)
                    response.code() == NOT_FOUND -> {
                        // Ordering has a switch of its own: without it, the ideas are still there.
                        if (want != ORDER) feature.serverSaysOff()
                        IdeaResult.Off
                    }
                    response.code() == TOO_MANY -> {
                        val seconds = response.headers()["Retry-After"]?.toLongOrNull() ?: 0L
                        val until = System.currentTimeMillis() + seconds * MS
                        waits = feature.account to until
                        IdeaResult.Limited(until)
                    }
                    else -> IdeaResult.Unavailable
                }
            } catch (_: IOException) {
                if (network.isOnline.value) IdeaResult.Unavailable else IdeaResult.Offline
            } catch (_: JsonDataException) {
                IdeaResult.Unavailable
            }
        }

        companion object {
            const val MOST_SHOWN = 20

            /** One order to look at (`suggest_orders`). */
            const val ORDER = "order"
            private const val NOT_FOUND = 404
            private const val TOO_MANY = 429
            private const val MS = 1_000L
            private const val DECIMALS = 3
            private const val ID = "00000000-0000-4000-8000-000000000000"

            /** Each name the server knows, with a link of its kind: only what this build really opens is sent. */
            private val LINKS =
                listOf(
                    "plan" to "pantopus://plans/$ID",
                    "post" to "pantopus://posts/$ID",
                    "task" to "pantopus://homes/$ID/tasks/$ID",
                    "business" to "pantopus://business/someone",
                    "assistant" to "pantopus://assistant",
                    "start_plan" to "pantopus://plans/new",
                )
            private val OPENS: List<String> by lazy { LINKS.filter { (_, link) -> DeepLinkRouter.opensInApp(link) }.map { it.first } }

            /** "Use my location", rounded to about 100 meters before it leaves the phone. */
            fun point(
                latitude: Double,
                longitude: Double,
            ) = IdeaWhereDto(kind = "point", latitude = rounded(latitude), longitude = rounded(longitude))

            fun typed(words: String) = IdeaWhereDto(kind = "typed", text = words.trim())

            fun picked(id: String) = IdeaWhereDto(kind = "picked", id = id)

            private fun rounded(value: Double): Double = BigDecimal.valueOf(value).setScale(DECIMALS, RoundingMode.HALF_UP).toDouble()
        }
    }
