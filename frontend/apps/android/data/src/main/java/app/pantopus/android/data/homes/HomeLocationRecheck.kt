package app.pantopus.android.data.homes

import android.os.SystemClock
import app.pantopus.android.data.api.models.homes.HomeVerifyOptions
import app.pantopus.android.data.api.net.NetworkResult
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZonedDateTime
import javax.inject.Inject
import javax.inject.Singleton

/**
 * "We check once more on another day when you open Pantopus at home" (FASTVERIFY phase 5): while a first location
 * match stands unconfirmed, opening Place on a later calendar day (the home's time zone) takes one quiet reading. It
 * never asks for location (only an existing when-in-use permission is used), and tries at most once a day per Home
 * in a run of the app.
 *
 * Confirming a home without documents (VERIFY2) asks for that second reading at night: on a later date, between the
 * hours the server names in the home's time zone (9 PM and 6 AM).
 */
@Singleton
class HomeLocationRecheck
    @Inject
    constructor(
        private val repository: HomeFastVerifyRepository,
        private val proof: HomeLocationProof,
    ) {
        private val tried = mutableSetOf<String>()

        /** True when the reading confirmed the mark. */
        suspend fun maybeConfirm(
            homeId: String,
            options: HomeVerifyOptions?,
            zone: ZoneId?,
        ): Boolean {
            // Confirming without documents (VERIFY2) has its own second reading, at night.
            if (options?.confirmsWithoutDocuments == true) return confirmAtNight(homeId, options, zone)
            return isDue(homeId, options, zone) && confirmAgain(homeId)
        }

        private suspend fun confirmAgain(homeId: String): Boolean {
            val challenge = (repository.locationChallenge(homeId) as? NetworkResult.Success)?.data?.challenge ?: return false
            val reading = proof.read() ?: return false
            val token = proof.integrityToken(challenge, reading)
            val result = (repository.checkLocation(homeId, challenge, reading, token) as? NetworkResult.Success)?.data?.result
            repository.refresh(homeId)
            return result == "confirmed"
        }

        /** A first match stands unconfirmed, it is a later day at the home, location is allowed, and today is untried. */
        private fun isDue(
            homeId: String,
            options: HomeVerifyOptions?,
            zone: ZoneId?,
        ): Boolean {
            val fast = options?.fast?.takeIf { options.isFast && it.kind == "location" && it.recheckDueAt != null }
            val homeZone = zone ?: ZoneId.systemDefault()
            val firstDay = fast?.let { runCatching { OffsetDateTime.parse(it.at).atZoneSameInstant(homeZone).toLocalDate() }.getOrNull() }
            val today = LocalDate.now(homeZone)
            val due = firstDay != null && today.isAfter(firstDay) && proof.hasPermission()
            return due && synchronized(tried) { tried.add("${homeId.lowercase()}|$today") }
        }

        /**
         * The app was opened, on any tab: when a night reading waits and location is already allowed, the options are read
         * again (another phone may have confirmed the mark, or it ended) and the reading is taken if this is the time.
         */
        suspend fun confirmWhenOpened() {
            val homeId = repository.homeWaitingForNight()?.takeIf { proof.hasPermission() && !readRecently() } ?: return
            confirmAtNight(homeId, repository.refresh(homeId), null)
        }

        /** When the last night reading reached the server, on the phone's running clock. */
        private var lastNightReading: Long? = null

        /** Opening the app again and again doesn't use up the day's tries. */
        private fun readRecently(): Boolean = lastNightReading?.let { SystemClock.elapsedRealtime() - it < NIGHT_GAP_MS } == true

        /**
         * The night reading. One that never reached the server (no signal, no fix, the screen left meanwhile) doesn't count
         * as taken, so the next time the app is opened tries again.
         */
        private suspend fun confirmAtNight(
            homeId: String,
            options: HomeVerifyOptions?,
            zone: ZoneId?,
        ): Boolean {
            if (options?.confirmsWithoutDocuments != true || !isNight(options, zone) || !proof.hasPermission()) return false
            val reading = "${homeId.lowercase()}|night"
            if (readRecently() || !synchronized(tried) { tried.add(reading) }) return false
            var answer: String? = null
            try {
                val challenge = (repository.locationChallenge(homeId) as? NetworkResult.Success)?.data?.challenge
                val fix = if (challenge != null) proof.read() else null
                if (challenge != null && fix != null) {
                    val token = proof.integrityToken(challenge, fix)
                    answer = (repository.checkLocation(homeId, challenge, fix, token) as? NetworkResult.Success)?.data?.result
                }
            } finally {
                synchronized(tried) { tried.remove(reading) }
                if (answer != null) lastNightReading = SystemClock.elapsedRealtime()
            }
            if (answer != null) repository.refresh(homeId)
            return answer == "confirmed"
        }

        /** Night at the home, by the server's hours, and a later night than the first match's. */
        private fun isNight(
            options: HomeVerifyOptions,
            zone: ZoneId?,
        ): Boolean {
            val waiting = options.nightCheck ?: return false
            val homeZone = waiting.timeZone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: zone ?: ZoneId.systemDefault()
            val now = ZonedDateTime.now(homeZone)
            // A night belongs to its evening, as on the server: 1 AM after a match at 10 PM is the same night.
            val evening = { at: ZonedDateTime -> at.minusHours(waiting.toHour.toLong()).toLocalDate() }
            // The mark keeps the first match's date; `evidence` moves with every later one.
            val firstAt = options.fast?.takeIf { it.kind == "location" }?.at
            val first = runCatching { evening(OffsetDateTime.parse(firstAt).atZoneSameInstant(homeZone)) }.getOrNull()
            val inHours =
                if (waiting.fromHour <= waiting.toHour) {
                    now.hour in waiting.fromHour until waiting.toHour
                } else {
                    now.hour >= waiting.fromHour || now.hour < waiting.toHour
                }
            return inHours && (first == null || evening(now).isAfter(first))
        }

        private companion object {
            const val NIGHT_GAP_MS = 45 * 60 * 1000L
        }
    }
