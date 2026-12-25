package app.pantopus.android.data.homes

import android.content.Context
import app.pantopus.android.data.api.models.homes.HomeVerifyOptions
import app.pantopus.android.data.api.models.homes.IdCheckResponse
import app.pantopus.android.data.api.models.homes.IdCheckStartResponse
import app.pantopus.android.data.api.models.homes.LocationChallengeResponse
import app.pantopus.android.data.api.models.homes.LocationCheckRequest
import app.pantopus.android.data.api.models.homes.LocationCheckResponse
import app.pantopus.android.data.api.models.homes.LocationProofDto
import app.pantopus.android.data.api.models.homes.OwnerNoticeResponse
import app.pantopus.android.data.api.models.homes.OwnerObjectionRequest
import app.pantopus.android.data.api.models.homes.OwnerObjectionResponse
import app.pantopus.android.data.api.models.homes.PhoneCheckStartRequest
import app.pantopus.android.data.api.models.homes.PhoneCheckStartResponse
import app.pantopus.android.data.api.models.homes.PhoneCheckVerifyRequest
import app.pantopus.android.data.api.models.homes.PhoneCheckVerifyResponse
import app.pantopus.android.data.api.models.homes.PostcardReportRequest
import app.pantopus.android.data.api.models.homes.SaleAnswerRequest
import app.pantopus.android.data.api.models.homes.SaleAnswerResponse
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
import java.time.Instant
import java.time.OffsetDateTime
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Faster home verification (FASTVERIFY) in the typed [NetworkResult] taxonomy, with the last verify options per
 * account and Home kept in memory, so Place and the verify sheet draw the server's answer at once and read it again.
 */
@Singleton
@Suppress("TooManyFunctions") // One verification area: each check, notice and note is its own small function.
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
                    if (key(homeId) == key) {
                        answers.update { it + (key to options) }
                        noteNightReading(key.account, key.homeId, options)
                    }
                }
                is NetworkResult.Failure ->
                    if (result.error is NetworkError.NotFound && key(homeId) == key) answers.update { it + (key to null) }
            }
            return cached(homeId)
        }

        /**
         * The Home whose night reading (VERIFY2) waits for the signed-in person, as the last options said: kept on the
         * phone, so the app knows it whichever tab it opens on. Null while none waits and while the switch is off.
         */
        fun homeWaitingForNight(): String? = account()?.let { prefs.getString("$NIGHT_READING.$it", null) }

        private fun noteNightReading(
            account: String,
            homeId: String,
            options: HomeVerifyOptions?,
        ) {
            val note = "$NIGHT_READING.$account"
            val waits = options?.confirmsWithoutDocuments == true && options.nightCheck != null
            if (waits) {
                prefs.edit().putString(note, homeId).apply()
            } else if (prefs.getString(note, null) == homeId) {
                prefs.edit().remove(note).apply()
            }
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

        /** Stripe's page for the ID check at [homeId] (VERIFY2 3.2). */
        suspend fun startIdCheck(homeId: String): NetworkResult<IdCheckStartResponse> =
            safeApiCall(surfaceForbiddenBody = true) { api.startIdCheck(homeId) }

        /** Where the ID check at [homeId] stands; the server reads Stripe again each time. */
        suspend fun idCheck(homeId: String): NetworkResult<IdCheckResponse> =
            safeApiCall(surfaceForbiddenBody = true) { api.idCheck(homeId) }

        /** What the people at [homeId] are told about the owner's claim [claimId]; 404 for anyone else (VERIFY2 3.5). */
        suspend fun ownerNotice(
            homeId: String,
            claimId: String,
        ): NetworkResult<OwnerNoticeResponse> = safeApiCall { api.ownerNotice(homeId, claimId) }

        /** "This isn't right" about the owner's claim [claimId]: the wait stops and a person at Pantopus looks. */
        suspend fun objectToOwner(
            homeId: String,
            claimId: String,
            reason: String,
            note: String?,
        ): NetworkResult<OwnerObjectionResponse> = safeApiCall { api.objectToOwner(homeId, claimId, OwnerObjectionRequest(reason, note)) }

        /**
         * After a recorded sale (VERIFY2 3.6): [stillHere], or moved out. A mark that needs one more check is noted on the
         * phone, because the next options no longer carry the question ([needsCheckAfterSale]).
         */
        suspend fun answerSale(
            homeId: String,
            stillHere: Boolean,
            saleDate: String,
        ): NetworkResult<SaleAnswerResponse> {
            val noted = saleCheckKey(homeId)
            val result = safeApiCall { api.answerSale(homeId, SaleAnswerRequest(if (stillHere) SALE_STILL_HERE else SALE_MOVED_OUT)) }
            if (result is NetworkResult.Success && noted != null) {
                val edit = prefs.edit()
                if (stillHere && result.data.needsCheck) edit.putString(noted, "${Instant.now()}|$saleDate") else edit.remove(noted)
                edit.apply()
            }
            return result
        }

        /**
         * "Yes, I live here" still waits for a check at [homeId]: no check in [options] has passed since that answer, and
         * they don't ask about another sale. It only reads: a note that is settled just stops matching.
         */
        fun needsCheckAfterSale(
            homeId: String,
            options: HomeVerifyOptions,
        ): Boolean {
            if (options.saleQuestion?.waitsForCheck == true) return true
            val note = saleCheckKey(homeId)?.let { prefs.getString(it, null) } ?: return false
            val answered = runCatching { Instant.parse(note.substringBefore('|')) }.getOrNull() ?: return false
            val asksAgain = options.saleQuestion?.let { it.saleDate != note.substringAfter('|') } == true
            val passed =
                options.evidence.any { check ->
                    runCatching { OffsetDateTime.parse(check.at).toInstant() }.getOrNull()?.isAfter(answered) == true
                }
            return options.isFast && !passed && !asksAgain
        }

        private fun saleCheckKey(homeId: String): String? = account()?.let { "$SALE_CHECK.$it.${homeId.lowercase()}" }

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
            const val SHORT_ADD = "short_add_home"
            const val SALE_CHECK = "sale_check"
            const val NIGHT_READING = "night_reading"
            const val SALE_STILL_HERE = "still_here"
            const val SALE_MOVED_OUT = "moved_out"
        }
    }
