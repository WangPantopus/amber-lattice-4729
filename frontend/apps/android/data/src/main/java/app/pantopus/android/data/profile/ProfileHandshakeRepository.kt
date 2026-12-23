package app.pantopus.android.data.profile

import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.ProfilePageApi
import app.pantopus.android.data.store.ScreenStore
import app.pantopus.android.data.store.StoreTopics
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton

/** The other person in a handshake, as their page shows them to the caller. */
data class HandshakePerson(
    val userId: String,
    val username: String?,
    val name: String?,
    val portraitUrl: String?,
    /** Their strongest line as their page shows it to the caller ("Home verified"). */
    val seenAs: String?,
) {
    val firstName: String? get() = name?.trim()?.substringBefore(' ')?.takeIf { it.isNotEmpty() }
}

/** A made handshake (board 19): "You and Maria have met", the day (and the city, when both homes share one). */
data class HandshakeMet(
    val id: String,
    val them: HandshakePerson?,
    /** `YYYY-MM-DD`, Pacific. */
    val day: String?,
    val text: String,
    val detail: String?,
    val city: String?,
    /** Within 24 hours of being made: Undo deletes it with no trace for either person; after that, Remove. */
    val canUndo: Boolean,
)

/** One handshake from this phone's side (CONTRACT P4.2's Offer). */
data class HandshakeOffer(
    val id: String,
    /** shower | reader | null */
    val role: String?,
    /** showing | read | waiting_for_you | waiting_for_them | made | ended */
    val state: String?,
    /** The code to draw as a QR, exactly as sent; only while showing. It turns over every 20 seconds. */
    val code: String?,
    val codeEndsAt: Instant?,
    /** The whole offer ends two minutes after it began. */
    val endsAt: Instant?,
    val them: HandshakePerson?,
    val met: HandshakeMet?,
)

/** `GET /me/handshakes`: the caller's handshakes by name, newest first, and their unfinished one. */
data class MyHandshakes(
    val handshakes: List<HandshakeMet>,
    val open: HandshakeOffer?,
)

/**
 * The handshake (CONTRACT P4.1–P4.2, `backend/services/profilePage/handshakes.js`): show a code, read the other phone's,
 * say yes on both phones, undo or remove. No location is read or kept: reading the code off the other screen is the
 * proof the phones were side by side.
 */
@Singleton
class ProfileHandshakeRepository
    @Inject
    constructor(
        private val api: ProfilePageApi,
        private val store: ScreenStore,
    ) {
        suspend fun mine(): NetworkResult<MyHandshakes> =
            when (val result = safeApiCall { api.myHandshakes() }) {
                is NetworkResult.Success -> {
                    val map = result.data
                    NetworkResult.Success(
                        MyHandshakes(
                            handshakes = map.objs("handshakes").mapNotNull(::metOf),
                            open = map.obj("open")?.let(::offerOf),
                        ),
                    )
                }
                is NetworkResult.Failure -> result
            }

        /** Shows a code (it ends this phone's earlier unfinished ones); [withUserId]: only that person can read it. */
        suspend fun start(withUserId: String?): NetworkResult<HandshakeOffer> {
            val body = JSONObject().apply { withUserId?.let { put("with_user_id", it) } }.toString().toRequestBody(JSON)
            return offer { api.startHandshake(body) }
        }

        /** The code read off the other phone, exactly as scanned. */
        suspend fun read(code: String): NetworkResult<HandshakeOffer> =
            offer { api.readHandshake(JSONObject().put("code", code).toString().toRequestBody(JSON)) }

        suspend fun get(id: String): NetworkResult<HandshakeOffer> = offer { api.handshake(id) }

        /** The reader's "We met", or the one who showed the code's "Yes". */
        suspend fun sayYes(id: String): NetworkResult<HandshakeOffer> = offer { api.sayYesToHandshake(id) }.also { marked(it) }

        /**
         * Stops one not made yet ([unfinished]: one made in the meantime is left alone), or undoes a made one (within 24
         * hours, no trace) or removes it (after that, it leaves both pages).
         */
        suspend fun stop(
            id: String,
            unfinished: Boolean,
        ): NetworkResult<Unit> =
            when (val result = safeApiCall { api.stopHandshake(id, if (unfinished) "1" else null) }) {
                is NetworkResult.Success -> {
                    if (!unfinished) store.markEdited(StoreTopics.PROFILE_ME)
                    NetworkResult.Success(Unit)
                }
                is NetworkResult.Failure -> result
            }

        private fun marked(result: NetworkResult<HandshakeOffer>) {
            if ((result as? NetworkResult.Success)?.data?.state == MADE) store.markEdited(StoreTopics.PROFILE_ME)
        }

        private suspend fun offer(call: suspend () -> Map<String, Any?>): NetworkResult<HandshakeOffer> =
            when (val result = safeApiCall { call() }) {
                is NetworkResult.Success ->
                    offerOf(result.data)?.let { NetworkResult.Success(it) }
                        ?: NetworkResult.Failure(app.pantopus.android.data.api.net.NetworkError.NotFound)
                is NetworkResult.Failure -> result
            }

        private fun offerOf(map: Map<String, Any?>): HandshakeOffer? {
            val id = map.str("id") ?: return null
            return HandshakeOffer(
                id = id,
                role = map.str("role"),
                state = map.str("state"),
                code = map.str("code"),
                codeEndsAt = map.str("code_ends_at")?.let { runCatching { Instant.parse(it) }.getOrNull() },
                endsAt = map.str("ends_at")?.let { runCatching { Instant.parse(it) }.getOrNull() },
                them = map.obj("them")?.let(::personOf),
                met = map.obj("met")?.let(::metOf),
            )
        }

        private fun personOf(map: Map<String, Any?>): HandshakePerson? {
            val userId = map.str("user_id") ?: return null
            return HandshakePerson(userId, map.str("username"), map.str("name"), map.str("portrait_url"), map.str("seen_as"))
        }

        private fun metOf(map: Map<String, Any?>): HandshakeMet? {
            val id = map.str("id") ?: return null
            return HandshakeMet(
                id = id,
                them = map.obj("them")?.let(::personOf),
                day = map.str("day"),
                text = map.str("text") ?: "You have met",
                detail = map.str("detail"),
                city = map.str("city"),
                canUndo = map["can_undo"] == true,
            )
        }

        private fun Map<String, Any?>.str(key: String): String? = (this[key] as? String)?.trim()?.takeIf { it.isNotEmpty() }

        @Suppress("UNCHECKED_CAST")
        private fun Map<String, Any?>.obj(key: String): Map<String, Any?>? = this[key] as? Map<String, Any?>

        @Suppress("UNCHECKED_CAST")
        private fun Map<String, Any?>.objs(key: String): List<Map<String, Any?>> =
            (this[key] as? List<*>).orEmpty().mapNotNull { it as? Map<String, Any?> }

        companion object {
            const val MADE = "made"
            const val ENDED = "ended"
            const val SHOWING = "showing"
            private val JSON = "application/json; charset=utf-8".toMediaType()
        }
    }
