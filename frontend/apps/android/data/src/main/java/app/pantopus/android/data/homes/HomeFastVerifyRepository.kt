package app.pantopus.android.data.homes

import android.content.Context
import android.os.SystemClock
import app.pantopus.android.data.api.models.homes.HomeVerifyOptions
import app.pantopus.android.data.api.models.homes.LocationChallengeResponse
import app.pantopus.android.data.api.models.homes.LocationCheckRequest
import app.pantopus.android.data.api.models.homes.LocationCheckResponse
import app.pantopus.android.data.api.models.homes.LocationProofDto
import app.pantopus.android.data.api.models.homes.PhoneCheckStartRequest
import app.pantopus.android.data.api.models.homes.PhoneCheckStartResponse
import app.pantopus.android.data.api.models.homes.PhoneCheckVerifyRequest
import app.pantopus.android.data.api.models.homes.PhoneCheckVerifyResponse
import app.pantopus.android.data.api.models.homes.PostcardReportRequest
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.HomeFastVerifyApi
import app.pantopus.android.data.auth.AuthRepository
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Faster home verification (FASTVERIFY) in the typed [NetworkResult] taxonomy, with the last verify options per
 * account and Home kept in memory, so Place and the verify sheet draw the server's answer at once and read it again.
 */
@Singleton
class HomeFastVerifyRepository
    @Inject
    constructor(
        private val api: HomeFastVerifyApi,
        private val auth: AuthRepository,
        @ApplicationContext context: Context,
    ) {
        private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

        private data class Key(
            val account: String,
            val homeId: String,
        )

        /** A Home's last answer: its options, or null when the server doesn't offer them. No entry: not read yet. */
        private val answers = MutableStateFlow<Map<Key, HomeVerifyOptions?>>(emptyMap())

        /** What the last answer for a Home was read for, and when: [refreshFor] asks again only for something newer. */
        private val readFor = ConcurrentHashMap<Key, Pair<Any?, Long>>()

        private fun key(homeId: String): Key? = account()?.let { Key(it, homeId.lowercase()) }

        /** The kept options for [homeId], for the first frame; null when not offered or not read yet. */
        fun cached(homeId: String): HomeVerifyOptions? = key(homeId)?.let { answers.value[it] }

        /** The kept options for [homeId] as they change. */
        fun answer(homeId: String): Flow<HomeVerifyOptions?> = answers.map { kept -> key(homeId)?.let { kept[it] } }.distinctUntilChanged()

        /**
         * Reads the options for [homeId] again and keeps them. `home_fast_verify` off answers 404 (and an older server
         * the same), which keeps "not offered": today's screens. A failed read keeps the last answer.
         */
        suspend fun refresh(homeId: String): HomeVerifyOptions? {
            val key = key(homeId) ?: return null
            when (val result = safeApiCall { api.verifyOptions(homeId) }) {
                is NetworkResult.Success -> {
                    val options = result.data.takeIf { it.homeId.equals(homeId, ignoreCase = true) }
                    if (key(homeId) == key) answers.update { it + (key to options) }
                }
                is NetworkResult.Failure ->
                    if (result.error is NetworkError.NotFound && key(homeId) == key) answers.update { it + (key to null) }
            }
            return cached(homeId)
        }

        /**
         * [refresh] for a screen drawn again and again (Place, each time the person comes back to it): the kept answer
         * stands for two minutes, unless [reason] (the dashboard's reply it goes with) is a new one.
         */
        suspend fun refreshFor(
            homeId: String,
            reason: Any?,
        ) {
            val key = key(homeId) ?: return
            val now = SystemClock.elapsedRealtime()
            val last = readFor[key]
            val fresh = last != null && last.first == reason && now - last.second < FRESH_MS
            if (fresh && key in answers.value) return
            refresh(homeId)
            readFor[key] = reason to now
        }

        /** "This wasn't me" for a scanned card's [code] at [homeId]; true once the server recorded it. */
        suspend fun reportPostcard(
            homeId: String,
            code: String,
        ): Boolean {
            val result = safeApiCall { api.reportPostcard(PostcardReportRequest(homeId, code)) }
            return (result as? NetworkResult.Success)?.data?.recorded == true
        }

        /** Texts a code to [phone] for the phone check at [homeId]. */
        suspend fun startPhoneCheck(
            homeId: String,
            phone: String,
            firstName: String?,
            lastName: String?,
        ): NetworkResult<PhoneCheckStartResponse> =
            safeApiCall(surfaceForbiddenBody = true) { api.startPhoneCheck(homeId, PhoneCheckStartRequest(phone, firstName, lastName)) }

        /** The texted [code] for [phone]: verified, no match or a wrong code. */
        suspend fun verifyPhoneCheck(
            homeId: String,
            phone: String,
            code: String,
            firstName: String?,
            lastName: String?,
        ): NetworkResult<PhoneCheckVerifyResponse> =
            safeApiCall(surfaceForbiddenBody = true) {
                api.verifyPhoneCheck(homeId, PhoneCheckVerifyRequest(phone, code, firstName, lastName))
            }

        /** A one-time challenge for the location check at [homeId]. */
        suspend fun locationChallenge(homeId: String): NetworkResult<LocationChallengeResponse> =
            safeApiCall(surfaceForbiddenBody = true) { api.locationChallenge(homeId) }

        /** One [reading] with its Play Integrity [token] (null when Google Play gave none). */
        suspend fun checkLocation(
            homeId: String,
            challenge: String,
            reading: HomeLocationReading,
            token: String?,
        ): NetworkResult<LocationCheckResponse> =
            safeApiCall(surfaceForbiddenBody = true) {
                api.checkLocation(
                    homeId,
                    LocationCheckRequest(
                        challenge = challenge,
                        latitude = reading.latitudeSent,
                        longitude = reading.longitudeSent,
                        accuracyM = reading.accuracySent,
                        mocked = reading.mocked,
                        platform = "android",
                        proof = token?.let { LocationProofDto(type = "play_integrity", token = it, reading = reading.bindingJson()) },
                    ),
                )
            }

        private fun account(): String? = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id

        /** Add Home in two steps (`home_short_add`) as last read for the signed-in person; off when never read. */
        fun keptShortAddHome(): Boolean = account()?.let { prefs.getBoolean("$SHORT_ADD.$it", false) } ?: false

        /** Reads `home_short_add` again and keeps it for the signed-in person; a failed read keeps the last answer. */
        suspend fun refreshShortAddHome(): Boolean {
            val account = account() ?: return false
            val result = safeApiCall { api.shortAddHomeFlag() }
            if (result is NetworkResult.Success && account() == account) {
                prefs.edit().putBoolean("$SHORT_ADD.$account", result.data.enabled).apply()
            }
            return keptShortAddHome()
        }

        private companion object {
            const val PREFS = "home_fast_verify"
            const val FRESH_MS = 2 * 60 * 1000L
            const val SHORT_ADD = "short_add_home"
        }
    }
