@file:Suppress("PackageNaming")

package app.pantopus.android.data.calls

import android.os.SystemClock
import app.pantopus.android.data.api.models.calls.CallConnectionResponse
import app.pantopus.android.data.api.models.calls.CallDeviceBody
import app.pantopus.android.data.api.models.calls.CallEndBody
import app.pantopus.android.data.api.models.calls.CallEndpointBody
import app.pantopus.android.data.api.models.calls.CallPersonDto
import app.pantopus.android.data.api.models.calls.CallResponse
import app.pantopus.android.data.api.models.calls.CallStartBody
import app.pantopus.android.data.api.models.calls.VoiceCallDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.CallsApi
import app.pantopus.android.data.auth.TokenStorage
import com.squareup.moshi.Moshi
import kotlinx.coroutines.delay
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton

/** Voice calls: the server's side of each step (`backend/routes/calls.js`). */
@Singleton
class CallsRepository
    @Inject
    constructor(
        private val api: CallsApi,
        private val tokens: TokenStorage,
        moshi: Moshi,
    ) {
        private class Known(
            val person: CallPersonDto?,
            val until: Long,
        )

        private val calls = moshi.adapter(VoiceCallDto::class.java)
        private val known = ConcurrentHashMap<String, Known>()

        /**
         * The other person of a one-to-one chat, as calls name them, when this pair may call each other; null when not. The
         * server decides, and says no while it has no relay. Kept for a minute.
         */
        suspend fun callable(userId: String): CallPersonDto? {
            val key = "${tokens.userId()}|$userId"
            known[key]?.takeIf { it.until > SystemClock.elapsedRealtime() }?.let { return it.person }
            val answer = (safeApiCall { api.availability(userId) } as? NetworkResult.Success)?.data ?: return null
            val person = answer.person.takeIf { answer.canCall }
            known[key] = Known(person, SystemClock.elapsedRealtime() + KEPT_MS)
            return person
        }

        suspend fun start(
            userId: String,
            endpointId: String,
        ): NetworkResult<CallConnectionResponse> = safeApiCall { api.start(CallStartBody(userId, endpointId)) }

        suspend fun call(id: String): NetworkResult<CallResponse> = safeApiCall { api.call(id) }

        suspend fun answer(
            id: String,
            endpointId: String,
        ): NetworkResult<CallConnectionResponse> = safeApiCall { api.answer(id, CallEndpointBody(endpointId)) }

        /** Told again when it didn't get there: the other person shouldn't wait for a call that is over. */
        suspend fun end(
            id: String,
            endpointId: String,
            failed: Boolean,
        ) {
            for (attempt in 1..END_TRIES) {
                if (safeApiCall { api.end(id, CallEndBody(endpointId, failed)) } is NetworkResult.Success) return
                delay(attempt * RETRY_MS)
            }
        }

        /** This installation can take calls, at its FCM token. */
        suspend fun registerDevice(token: String): Boolean =
            safeApiCall { api.registerDevice(CallDeviceBody(token)) } is NetworkResult.Success

        /** The call in a socket frame (`{ call }`), or null. */
        fun callIn(frame: JSONObject?): VoiceCallDto? =
            frame?.optJSONObject("call")?.let { runCatching { calls.fromJson(it.toString()) }.getOrNull() }

        private companion object {
            const val KEPT_MS = 60_000L
            const val END_TRIES = 3
            const val RETRY_MS = 1_000L
        }
    }
