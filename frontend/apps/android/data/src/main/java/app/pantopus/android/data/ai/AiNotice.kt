package app.pantopus.android.data.ai

import android.content.Context
import app.pantopus.android.data.api.net.ApiOrigin
import app.pantopus.android.data.api.services.AIApi
import app.pantopus.android.data.auth.AuthRepository
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import timber.log.Timber
import javax.inject.Inject
import javax.inject.Provider
import javax.inject.Singleton

/** The notice's words, as the privacy page says them (section 5). iOS: `AINoticeCopy`. */
object AiNoticeCopy {
    const val TITLE = "Before you use Pantopus AI"
    const val RUNS_ON = "Pantopus AI runs on Claude, an AI model made by Anthropic."
    const val SENDS =
        "When you use it, we send Anthropic what it needs to answer you: " +
            "what you write or attach, and what it looks up for you in Pantopus. " +
            "For the short note above a letter you open, that is the letter\u2019s text."
    const val TRAINING = "Anthropic doesn\u2019t use it to train its models."
    const val REFUSED = "Nothing was sent to Pantopus AI."

    /** First, where the notice comes by itself: Suggestions were on before the app asked. */
    const val SUGGESTIONS_WAIT = "Suggestions from Pantopus are on, and Pantopus AI writes them. They wait for your OK."

    /** Under "Suggestions from Pantopus", which the AI writes without being asked each time. */
    const val SUGGESTIONS =
        "Pantopus AI writes them. It runs on Claude, an AI model made by Anthropic: we send Anthropic what it needs to write them, " +
            "such as your plans and what\u2019s due at home. Anthropic doesn\u2019t use it to train its models."
    const val PRIVACY_URL = "https://www.pantopus.com/privacy"
}

/**
 * Who runs Pantopus AI, told before the first use and asked once per account: "Continue" is kept by the server
 * (`/api/ai/notice`), so another phone doesn't ask again. The check sits where requests leave the app
 * ([AiNoticeInterceptor]), so no screen can send a person's words to the AI before it. "Not now" sends nothing; the
 * next use asks again. The checks for safety (a Moment's picture, a post's words) are not this: they run on the server
 * for everybody. iOS: `Core/Networking/AINotice.swift`.
 */
@Singleton
class AiNotice
    @Inject
    constructor(
        @ApplicationContext context: Context,
        // Providers: both are made with the client this notice sits in.
        private val auth: Provider<AuthRepository>,
        private val api: Provider<AIApi>,
    ) {
        private val prefs = context.applicationContext.getSharedPreferences("pantopus_ai_notice", Context.MODE_PRIVATE)
        private val oneAtATime = Mutex()

        /** "Not now" during this run, by account: a search isn't interrupted a second time. */
        private val saidNotNow = mutableSetOf<String>()

        private val _asking = MutableStateFlow(false)

        /** The notice is on screen, waiting for its answer. */
        val asking: StateFlow<Boolean> = _asking.asStateFlow()

        private val _why = MutableStateFlow<String?>(null)

        /** Why the notice came, first on it, where the person didn't just use Pantopus AI. */
        val why: StateFlow<String?> = _why.asStateFlow()

        @Volatile
        private var answer: CompletableDeferred<Boolean>? = null

        /** Screens that can show it; none (the app in the background) counts as "Not now". */
        @Volatile
        private var hosts = 0

        fun attach() {
            hosts += 1
        }

        fun detach() {
            hosts -= 1
            if (hosts <= 0) answer(false)
        }

        /** "Continue" (true), or "Not now". */
        fun answer(agreed: Boolean) {
            answer?.complete(agreed)
        }

        fun saidNotNowThisRun(): Boolean = account()?.let { synchronized(saidNotNow) { it in saidNotNow } } == true

        /** Whether the person agreed; asks when they haven't been asked. One notice at a time: others wait for its answer. */
        @Suppress("ReturnCount") // one per way the answer is already known
        suspend fun allows(why: String? = null): Boolean {
            // Signed out, the server refuses by itself.
            val id = account() ?: return true
            if (prefs.getBoolean(id, false)) return true
            return oneAtATime.withLock {
                if (prefs.getBoolean(id, false)) return@withLock true
                // Pressed on another phone, or on this one before the app was installed again.
                if (keptByServer()) {
                    prefs.edit().putBoolean(id, true).apply()
                    return@withLock true
                }
                if (hosts > 0) prefs.edit().putBoolean(SHOWN + id, true).apply()
                _why.value = why
                val agreed = ask() && account() == id
                if (agreed) agreed() else synchronized(saidNotNow) { saidNotNow += id }
                agreed
            }
        }

        /**
         * The answer without asking, for Settings: the server's, which another phone may have changed. Without one, what
         * this phone knows, and nothing known counts as not asked yet.
         */
        suspend fun isAgreed(): Boolean {
            val id = account() ?: return false
            standing()
            return prefs.getBoolean(id, false)
        }

        /** Whether Pantopus AI may write what this person switched on, such as Suggestions. */
        enum class Standing {
            Ready,

            /** They haven't pressed "Continue". */
            WaitsForOk,

            /** Their own Pantopus AI switch is off. */
            Off,
        }

        /** The server's word on it; null when it can't be asked. */
        suspend fun standing(): Standing? {
            val id = account() ?: return null
            val kept = quietly { api.get().notice() } ?: return null
            prefs.edit().putBoolean(id, kept.agreed).apply()
            return when {
                kept.on == false -> Standing.Off
                kept.agreed -> Standing.Ready
                else -> Standing.WaitsForOk
            }
        }

        /**
         * Whether the notice may come without a use of Pantopus AI: once, to somebody who never saw it on this phone and
         * has no answer kept. Somebody who switched Pantopus AI off has decided, and isn't asked.
         */
        suspend fun mayComeByItself(): Boolean {
            val id = account() ?: return false
            return !prefs.getBoolean(SHOWN + id, false) && standing() == Standing.WaitsForOk
        }

        /**
         * Signed in: tells the server once per account that this app asks first. Until "Continue", the server starts
         * nothing with the AI by itself either (the morning brief, lost and found, somebody's question about their record).
         */
        suspend fun comesFirst() {
            val id = account() ?: return
            if (prefs.getBoolean(TOLD + id, false)) return
            val agreed = quietly { api.get().noticeComesFirst().agreed } ?: return
            prefs.edit().putBoolean(TOLD + id, true).apply()
            if (agreed) prefs.edit().putBoolean(id, true).apply()
        }

        /** Pantopus AI turned off in Settings: the next use asks again, on every phone that asks the server. */
        suspend fun takeBack() {
            val id = account() ?: return
            prefs.edit().remove(id).apply()
            quietly { api.get().takeBackNotice().agreed }
        }

        /** "Continue" here, or "Turn on" under Suggestions, whose notice says the same. */
        suspend fun agreed() {
            val id = account() ?: return
            synchronized(saidNotNow) { saidNotNow -= id }
            prefs.edit().putBoolean(id, true).apply()
            quietly { api.get().agreeToNotice().agreed }
        }

        private suspend fun ask(): Boolean {
            if (hosts <= 0) return false
            val waiting = CompletableDeferred<Boolean>()
            answer = waiting
            _asking.value = true
            return try {
                waiting.await()
            } finally {
                _asking.value = false
                answer = null
            }
        }

        private suspend fun keptByServer(): Boolean = quietly { api.get().notice().agreed } == true

        @Suppress("TooGenericExceptionCaught") // no answer (offline, an older server) only means the notice is shown
        private suspend fun <T> quietly(read: suspend () -> T): T? =
            try {
                read()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                Timber.d(error, "the Pantopus AI notice's answer couldn't be read or kept")
                null
            }

        private fun account(): String? = (auth.get().state.value as? AuthRepository.State.SignedIn)?.user?.id

        private companion object {
            const val TOLD = "comesFirst."
            const val SHOWN = "shown."
        }
    }

/** Holds a request to Pantopus AI until the person has answered its notice ([AiNotice]). */
class AiNoticeInterceptor(
    private val origin: ApiOrigin,
    private val notice: AiNotice,
) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        if (!origin.matches(request.url)) return chain.proceed(request)
        val path = request.url.encodedPath
        if (startsByItself(request.method, path)) {
            return chain.proceed(request.newBuilder().header(HEADER, "notice").build())
        }
        if (request.method != "POST") return chain.proceed(request)
        return when {
            // The server answers these without the AI too: "Not now" goes along, and the screen works on.
            alsoWithoutAi(path) -> {
                val allowed = !notice.saidNotNowThisRun() && runBlocking { notice.allows() }
                chain.proceed(if (allowed) request else request.newBuilder().header(HEADER, "off").build())
            }
            onlyAi(path) && !runBlocking { notice.allows() } -> refusal(chain)
            else -> chain.proceed(request)
        }
    }

    /** Shaped as the server's own refusals, so every screen that shows one shows this. */
    private fun refusal(chain: Interceptor.Chain): Response =
        Response
            .Builder()
            .request(chain.request())
            .protocol(Protocol.HTTP_1_1)
            .code(HTTP_FORBIDDEN)
            .message("Pantopus AI notice")
            .body(
                """{"error":"${AiNoticeCopy.REFUSED}","message":"${AiNoticeCopy.REFUSED}","code":"$CODE"}"""
                    .toResponseBody("application/json".toMediaType()),
            ).build()

    companion object {
        const val HEADER = "X-Pantopus-AI"
        const val CODE = "AI_NOT_AGREED"
        private const val HTTP_FORBIDDEN = 403

        /** Requests that carry what the person wrote, photographed or keeps in Pantopus to the AI. */
        private val ONLY_AI =
            listOf(
                "^/api/ai/(chat|transcribe|draft/.+|summarize/.+)$",
                "^/api/activities/support-trains/(draft-from-story|[^/]+/nudges/draft)$",
                "^/api/profile-page/(id/)?[^/]+/ask$",
                "^/api/dispatch/goods/(items/draft-from-photos|[^/]+/questions)$",
                "^/api/businesses/[^/]+/catalog/import/(photos|url)$",
            ).map(::Regex)

        /** The same, where the server has an answer without the AI too. */
        private val ALSO_WITHOUT_AI =
            listOf(
                "^/api/reinvented/map/ask$",
                "^/api/plans/places/suggest$",
            ).map(::Regex)

        /**
         * What starts without being asked for: the note above a letter that is opened ("Pantopus read this for you"), a
         * draft while the words are typed. Never a reason to show the notice; the server goes by the answer it keeps.
         */
        private val STARTS_BY_ITSELF =
            mapOf(
                "GET" to listOf(Regex("^/api/mailbox/(v2/item/)?[0-9a-fA-F-]{36}$")),
                "POST" to listOf(Regex("^/api/gigs/magic-draft$"), Regex("^/api/dispatch/draft$")),
            )

        fun startsByItself(
            method: String,
            path: String,
        ): Boolean = STARTS_BY_ITSELF[method].orEmpty().any { it.matches(path) }

        fun onlyAi(path: String): Boolean = ONLY_AI.any { it.matches(path) }

        fun alsoWithoutAi(path: String): Boolean = ALSO_WITHOUT_AI.any { it.matches(path) }
    }
}
