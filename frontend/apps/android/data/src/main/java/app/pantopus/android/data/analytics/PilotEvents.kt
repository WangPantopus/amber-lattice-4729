@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.data.analytics

import android.os.SystemClock
import app.pantopus.android.data.api.services.HubApi
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.auth.AuthenticatedDispatchGuard
import app.pantopus.android.data.auth.TokenStorage
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import com.squareup.moshi.Moshi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okio.BufferedSink
import javax.inject.Inject
import javax.inject.Singleton

/** Process state survives Activity rotation; only real background intervals count. */
internal class PilotSessionWindow {
    var opened = false
        private set
    var foreground = false
        private set
    private var backgroundAt: Long? = null

    fun enterForeground(now: Long): Boolean {
        if (foreground) return false
        foreground = true
        val shouldOpen = !opened || backgroundAt?.let { now - it >= 30 * 60 * 1000L } == true
        opened = true
        backgroundAt = null
        return shouldOpen
    }

    fun enterBackground(now: Long) {
        if (!foreground) return
        foreground = false
        backgroundAt = now
    }
}

@JsonClass(generateAdapter = true)
data class PilotEventBody(
    @Json(name = "event_type") val eventType: String,
    val meta: Map<String, String>,
)

/** What the new Pulse's + makes, and where it is made: today's composer or the Studio. */
private val MADE = setOf("post", "moment")
private val FORMS = setOf("form", "studio")

/** Existing authenticated Hub transport; no disk queue or event retry. */
@Singleton
class PilotEvents
    @Inject
    constructor(
        private val api: HubApi,
        private val auth: AuthRepository,
        private val tokens: TokenStorage,
        private val moshi: Moshi,
    ) {
        /**
         * [values]: the only words an event may carry, by key; null for the first three, whose keys are checked below. The
         * new Pulse's five (2026-12-21) say how its list was opened and what became of a post or Moment made from its +:
         * never its words, ids or places.
         */
        enum class Event(
            val wire: String,
            val values: Map<String, Set<String>>? = null,
        ) {
            SessionOpen("session_open"),
            ReminderAction("reminder_action"),
            SuggestionDecision("suggestion_decision"),
            PulseListOpened("pulse_list_opened", mapOf("trigger" to setOf("swipe", "header", "remembered"))),
            PulsePostStarted("pulse_post_started", mapOf("kind" to MADE, "trigger" to setOf("chooser", "hold", "switch", "several"))),
            PulsePostRefused(
                "pulse_post_refused",
                mapOf("kind" to MADE, "action" to FORMS, "decision" to setOf("kind", "place", "title", "words", "details", "server")),
            ),
            PulsePostLeft("pulse_post_left", mapOf("kind" to MADE, "action" to setOf("where", "what_for") + FORMS)),
            PulsePostSent("pulse_post_sent", mapOf("kind" to MADE, "action" to FORMS)),
        }

        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        private val window = PilotSessionWindow()
        private var pendingOpen = false
        private var pendingActor: String? = null
        private var pushType: String? = null
        private var flush: Job? = null

        /** What was counted once in this visit already ([recordOnce]). */
        private val once = mutableSetOf<Triple<String, Event, Map<String, String>>>()
        private val actor: String? get() = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id

        fun enterForeground(now: Long = SystemClock.elapsedRealtime()) {
            if (window.enterForeground(now)) {
                once.clear()
                pendingOpen = true
                pendingActor = actor
            } else if (!pendingOpen) {
                pushType = null
            }
            scheduleOpen()
        }

        fun enterBackground(now: Long = SystemClock.elapsedRealtime()) {
            flush?.cancel()
            flush = null
            val openingActor = actor
            consumeOpen(openingActor)?.let { meta -> scope.launch { send(Event.SessionOpen, meta, openingActor) } }
            window.enterBackground(now)
            pendingOpen = false
            pendingActor = null
            pushType = null
        }

        /** Activity PendingIntent only; an FCM delivery does not call this. */
        fun notificationOpened(type: String?) {
            if (window.opened && window.foreground && !pendingOpen) return
            pushType = identifier(type) ?: "unknown"
            scheduleOpen()
        }

        fun authChanged() {
            if (pendingActor != null && actor != pendingActor) {
                pendingOpen = false
                pushType = null
            }
            scheduleOpen()
        }

        fun record(
            event: Event,
            meta: Map<String, String>,
        ) {
            val expectedActor = actor ?: return
            scope.launch { send(event, meta, expectedActor) }
        }

        /** As [record], once in a visit for each [meta] (a visit ends after 30 minutes away, as a session does). */
        fun recordOnce(
            event: Event,
            meta: Map<String, String>,
        ) {
            val person = actor ?: return
            if (once.add(Triple(person, event, meta))) record(event, meta)
        }

        suspend fun send(
            event: Event,
            meta: Map<String, String>,
            expectedActor: String? = actor,
        ) {
            if (expectedActor == null || actor != expectedActor) return
            try {
                val credentials = tokens.sessionCredentials() ?: return
                if (credentials.sessionId.isNullOrBlank() || credentials.userId != expectedActor || actor != expectedActor) return
                val json = moshi.adapter(PilotEventBody::class.java).toJson(payload(event, meta))
                val body = json.toRequestBody("application/json".toMediaType())
                // A lost response must not cause OkHttp to resend an event with no
                // server dedup key. Existing preflight auth still runs normally.
                api.funnelEvent(
                    object : RequestBody() {
                        override fun contentType() = body.contentType()

                        override fun contentLength() = body.contentLength()

                        override fun writeTo(sink: BufferedSink) = body.writeTo(sink)

                        override fun isOneShot() = true
                    },
                    AuthenticatedDispatchGuard { current ->
                        check(current != null && current.userId == credentials.userId && current.sessionId == credentials.sessionId)
                        check(actor == expectedActor)
                    },
                )
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // Measurement is best effort; never log payloads or retry an uncertain POST.
            }
        }

        private fun scheduleOpen() {
            if (!pendingOpen || !window.foreground || actor == null) return
            flush?.cancel()
            flush =
                scope.launch {
                    delay(1_000)
                    val openingActor = actor ?: return@launch
                    if (!window.foreground) return@launch
                    val meta = consumeOpen(openingActor) ?: return@launch
                    send(Event.SessionOpen, meta, openingActor)
                }
        }

        private fun consumeOpen(currentActor: String?): Map<String, String>? {
            if (!pendingOpen) return null
            val meta = openMeta(pendingActor, currentActor, pushType) ?: return null
            pendingOpen = false
            pendingActor = null
            pushType = null
            return meta
        }

        companion object {
            internal fun openMeta(
                pendingActor: String?,
                currentActor: String?,
                pushType: String?,
            ): Map<String, String>? {
                if (currentActor == null || (pendingActor != null && pendingActor != currentActor)) return null
                return buildMap {
                    put("trigger", if (pushType == null) "organic" else "push")
                    pushType?.let { put("push_type", it) }
                }
            }

            internal fun payload(
                event: Event,
                meta: Map<String, String>,
            ): PilotEventBody {
                val own = event.values
                val safe =
                    meta.filter { (key, value) ->
                        if (own != null) return@filter value in own[key].orEmpty()
                        value.length <= 40 &&
                            when (key) {
                                "platform" -> value in setOf("ios", "android")
                                "trigger" -> value in setOf("push", "organic")
                                "push_type" -> identifier(value) != null
                                "kind" -> value in setOf("pickup", "task")
                                "action" -> value in setOf("bins_out", "done", "not_now")
                                "date" -> value.matches(Regex("^\\d{4}-\\d{2}-\\d{2}$"))
                                "suggestion" -> value == "radon_test"
                                "decision" -> value in setOf("already_tested", "reminder_added", "not_now")
                                else -> false
                            }
                    }.toMutableMap()
                safe["platform"] = "android"
                return PilotEventBody(event.wire, safe)
            }

            private fun identifier(value: String?): String? = value?.takeIf { it.length <= 40 && it.matches(Regex("^[a-z][a-z0-9_]*$")) }
        }
    }
