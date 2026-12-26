@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.calls

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.SystemClock
import android.telecom.DisconnectCause
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import app.pantopus.android.BuildConfig
import app.pantopus.android.data.api.models.calls.CallConnectionResponse
import app.pantopus.android.data.api.models.calls.CallPersonDto
import app.pantopus.android.data.api.models.calls.VoiceCallDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.auth.TokenStorage
import app.pantopus.android.data.calls.CallsRepository
import app.pantopus.android.data.chats.ActiveChatThread
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.realtime.SocketManager
import app.pantopus.android.push.FcmTokenProvider
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONObject
import timber.log.Timber
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

enum class CallPhase { INCOMING, CALLING, CONNECTING, CONNECTED, RECONNECTING, OVER }

/** What the call's screen, its bar and its notification show. */
data class CallShowing(
    val phase: CallPhase,
    val person: CallPersonDto,
    /** The other person's device is ringing, not only asked to. */
    val isRinging: Boolean = false,
    val isMuted: Boolean = false,
    /** When the sound first came through ([SystemClock.elapsedRealtime]). */
    val since: Long? = null,
    /** Why it ended or didn't start, in words. */
    val note: String? = null,
    /** The note says what to do, so it stays until the person closes it. */
    val stays: Boolean = false,
    /** The microphone was refused: the way out is the system's settings. */
    val needsMicrophone: Boolean = false,
    /** Answering: waiting for the server. */
    val isBusy: Boolean = false,
) {
    val isLive: Boolean get() = phase == CallPhase.CONNECTING || phase == CallPhase.CONNECTED || phase == CallPhase.RECONNECTING

    /** It shows as a bar over the app's pages, its last word too. */
    val hasBar: Boolean get() = phase != CallPhase.INCOMING && !stays
}

/**
 * The call this phone is on, or that rings on it: one for the app, whatever screens are open. The same steps as the web's
 * `callStore.ts` and iPhone's `CallCenter.swift`; the rules are the server's (`backend/services/calls`). [CallService] keeps
 * it going and rings, [CallActivity] draws it. Everything runs on the main thread.
 */
@Singleton
class CallManager
    @Inject
    constructor(
        @ApplicationContext private val context: Context,
        private val repository: CallsRepository,
        private val socket: SocketManager,
        private val tokens: TokenStorage,
        private val network: NetworkMonitor,
        private val fcm: FcmTokenProvider,
        private val screen: ActiveChatThread,
        private val auth: dagger.Lazy<AuthRepository>,
    ) {
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        private val state = MutableStateFlow<CallShowing?>(null)
        val showing: StateFlow<CallShowing?> = state.asStateFlow()

        private val telecom =
            CallTelecom(
                context,
                scope,
                onAnswer = { answeredOutside() },
                onEnd = { hangUp() },
            )
        val outputs: StateFlow<List<CallOutput>> = telecom.outputs

        /** Whether this phone is on, or rings for, the call of this chat message. */
        fun isOn(messageId: String): Boolean = state.value != null && call?.id == messageId

        private var started = false

        // The call behind the screen.
        private var call: VoiceCallDto? = null

        /** The call a push rang for, until the server has said more about it. */
        private var pushedId: String? = null

        /** When Answer was pressed. */
        private var answeredAt = -SECOND_PRESS_MS - 1

        /** This device's id for this call. */
        private var endpointId = ""
        private var relay: CallConnectionResponse? = null
        private var connection: CallConnection? = null

        /** What the other device said before this one was ready to hear it. */
        private val unheard = mutableListOf<JSONObject>()
        private var deadline: Job? = null
        private var asking: Job? = null
        private var ringback: ToneGenerator? = null

        /** Goes up with each call, so an answer that arrives late belongs to nobody. */
        private var turn = 0

        // ── With the app ─────────────────────────────────────────

        /** From the app's own screens, and from a call push that started the app. A build without calls hears of none. */
        fun start() {
            if (!BuildConfig.VOICE_CALLS || started) return
            started = true
            scope.launch { socket.eventsOf("call:incoming").collect { frame -> repository.callIn(frame)?.let(::heardIncoming) } }
            scope.launch { socket.eventsOf("call:state").collect { frame -> repository.callIn(frame)?.let(::heardState) } }
            scope.launch { socket.eventsOf("call:signal").collect(::heardSignal) }
            scope.launch {
                socket.connectionState.filter { it == SocketManager.ConnectionState.Connected }.collect { catchUp() }
            }
            scope.launch { network.isOnline.drop(1).filter { it }.collect { connection?.networkChanged() } }
            scope.launch {
                auth.get().state.collect { now ->
                    when (now) {
                        is AuthRepository.State.SignedIn -> registerDevice(now.user.id)
                        AuthRepository.State.SignedOut -> hangUp()
                        else -> Unit
                    }
                }
            }
        }

        private var registeredFor: String? = null

        /** The server rings this installation from now on. Its token is the one ordinary pushes use; those say so by themselves. */
        private suspend fun registerDevice(userId: String) {
            if (registeredFor == userId) return
            val token = fcm.currentToken()?.takeIf(String::isNotBlank) ?: return
            if (repository.registerDevice(token)) registeredFor = userId
        }

        /** FCM gave this phone a new token. */
        fun tokenChanged() {
            if (!BuildConfig.VOICE_CALLS) return
            registeredFor = null
            scope.launch { (auth.get().state.value as? AuthRepository.State.SignedIn)?.let { registerDevice(it.user.id) } }
        }

        /** The socket is connected again: say this device is still on the call, or ask whether one rings. */
        private suspend fun catchUp() {
            if (call != null) return attach()
            repository.callIn(socket.emitWithAck("call:live", JSONObject()))?.let(::heardIncoming)
        }

        // ── What the person does ─────────────────────────────────

        fun mayUseMicrophone(): Boolean =
            ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

        /** Calls someone. [CallActivity] has asked for the microphone. */
        fun startCall(person: CallPersonDto) {
            if (state.value != null && state.value?.phase != CallPhase.OVER) return
            val mine = nextTurn()
            endpointId = UUID.randomUUID().toString()
            state.value = CallShowing(CallPhase.CALLING, person, isBusy = true)
            socket.setHeldForCall(true)
            CallService.show(context)
            telecom.begin(person.name, isIncoming = false)
            scope.launch { place(person, mine) }
        }

        private suspend fun place(
            person: CallPersonDto,
            mine: Int,
        ) {
            val endpoint = endpointId
            when (val answer = repository.start(person.id, endpoint)) {
                is NetworkResult.Failure -> if (mine == turn) finish(answer.error.message, stays = true)
                is NetworkResult.Success -> {
                    val got = answer.data
                    if (mine != turn) {
                        // Cancelled before the server had answered.
                        if (got.result == "ringing") tellEnded(got.call.id, endpoint, failed = false)
                        return
                    }
                    call = got.call
                    when (got.result) {
                        "busy" -> finish(endNote(got.call))
                        "theirs" -> {
                            attach()
                            take(mine)
                        }
                        else -> {
                            relay = got
                            show { copy(isBusy = false, person = got.call.other) }
                            // The server ends it when nobody answers; this is for when that word doesn't arrive.
                            wait((got.call.ringSecondsLeft + LATE_SECONDS) * 1_000L) { hangUp() }
                            attach()
                        }
                    }
                }
            }
        }

        /** Takes the call that rings. [CallActivity] has asked for the microphone. */
        fun answer() {
            val now = state.value ?: return
            if (now.phase != CallPhase.INCOMING || now.isBusy) return
            val mine = turn
            answeredAt = SystemClock.elapsedRealtime()
            show { copy(isBusy = true) }
            telecom.answered()
            scope.launch {
                take(mine)
            }
        }

        /** On a headset, a watch or a car. Without the microphone's permission the phone has to ask first. */
        private fun answeredOutside() {
            if (mayUseMicrophone()) answer() else CallActivity.open(context, answers = true)
        }

        private suspend fun take(mine: Int) {
            // A push rings before the server has been asked about the call.
            val id = call?.id ?: pushedId ?: return finish(null)
            val endpoint = endpointId
            show { copy(isBusy = true) }
            when (val answer = askToAnswer(id, endpoint, mine)) {
                is NetworkResult.Failure -> {
                    if (mine == turn) finish(answer.error.message, stays = true)
                    // Without a refusal the server may have given this device the call: then nobody is on it.
                    if (!answer.error.isRefusal) tellEnded(id, endpoint, failed = true)
                }
                is NetworkResult.Success -> {
                    if (mine != turn) return tellEnded(id, endpoint, failed = false)
                    call = answer.data.call
                    relay = answer.data
                    connect()
                    attach()
                }
            }
        }

        /** The same device asking again gets the same answer, so a reply lost on the way is asked for again. */
        private suspend fun askToAnswer(
            id: String,
            endpoint: String,
            mine: Int,
        ): NetworkResult<CallConnectionResponse> {
            val first = repository.answer(id, endpoint)
            if (first !is NetworkResult.Failure || first.error.isRefusal || mine != turn) return first
            delay(ASK_AGAIN_MS)
            return repository.answer(id, endpoint)
        }

        private val NetworkError.isRefusal: Boolean get() = code in 400..499

        /** From the call's screen, where Hang up comes under the finger that has just pressed Answer. */
        fun hangUpPressed() {
            if (SystemClock.elapsedRealtime() - answeredAt > SECOND_PRESS_MS) hangUp()
        }

        /** Decline, cancel or hang up. */
        fun hangUp() {
            val now = state.value ?: return
            if (now.phase == CallPhase.OVER) return
            val (ending, endpoint) = call to endpointId
            finish(if (now.isLive) "Call ended" else null)
            if (ending != null) tellEnded(ending.id, endpoint, failed = false)
        }

        fun toggleMute() {
            val held = connection ?: return
            held.isMuted = !held.isMuted
            show { copy(isMuted = held.isMuted) }
        }

        fun choose(output: CallOutput) = telecom.choose(output)

        /** The microphone was refused. An incoming call may still be answered on another device, so it isn't declined. */
        fun microphoneRefused(person: CallPersonDto? = null) {
            if (state.value == null && person != null) state.value = CallShowing(CallPhase.CALLING, person)
            finish("Allow the microphone for Pantopus in Settings to make calls.", stays = true)
            show { copy(needsMicrophone = true) }
        }

        /** Closes the last word of a call that ended or didn't start. */
        fun dismiss() {
            if (state.value?.phase == CallPhase.OVER) state.value = null
        }

        // ── What the server and the other device say ─────────────

        /** A `voice_call` push: the app may have been closed until now. */
        fun heardPush(data: Map<String, String>) {
            if (!BuildConfig.VOICE_CALLS) return
            start()
            scope.launch {
                val id = data["call_id"] ?: return@launch
                val me = tokens.userId()
                if (me == null || !me.equals(data["recipient_user_id"], ignoreCase = true)) return@launch
                if (call?.id == id || (state.value != null && state.value?.phase != CallPhase.OVER)) return@launch
                val mine = nextTurn()
                pushedId = id
                endpointId = UUID.randomUUID().toString()
                ring(CallPersonDto(data["caller_id"].orEmpty(), data["caller_name"] ?: "Pantopus", data["caller_photo_url"]), RING_MS)
                tokens.accessToken()?.let(socket::connect)
                confirm(id, mine)
            }
        }

        /** A `voice_call_over` push: it was answered elsewhere, or given up. */
        fun heardOver(data: Map<String, String>) {
            scope.launch {
                val rings = state.value?.phase == CallPhase.INCOMING && (call?.id ?: pushedId) == data["call_id"]
                if (rings && state.value?.isBusy == false && data["answered_endpoint_id"] != endpointId) finish(null)
            }
        }

        /** The push may be old, and the call answered elsewhere or given up: ask, and keep asking while it rings. */
        private suspend fun confirm(
            id: String,
            mine: Int,
        ) {
            while (mine == turn && state.value?.phase == CallPhase.INCOMING) {
                val answer = repository.call(id)
                if (mine != turn) return
                when (answer) {
                    is NetworkResult.Success -> {
                        if (call == null) {
                            call = answer.data.call
                            show { copy(person = answer.data.call.other) }
                            attach()
                        }
                        heardState(answer.data.call)
                    }
                    // No answer yet goes on ringing and asks again.
                    is NetworkResult.Failure ->
                        if (answer.error is NetworkError.NotFound || answer.error is NetworkError.Unauthorized) return finish(null)
                }
                delay(CONFIRM_MS)
            }
        }

        private fun heardIncoming(next: VoiceCallDto) {
            val isNew = next.isIncoming && next.state == "ringing" && next.ringSecondsLeft > 0
            if (!isNew || (state.value != null && state.value?.phase != CallPhase.OVER)) return
            nextTurn()
            call = next
            endpointId = UUID.randomUUID().toString()
            ring(next.other, (next.ringSecondsLeft + LATE_SECONDS / 2) * 1_000L)
            scope.launch { attach() }
        }

        private fun ring(
            person: CallPersonDto,
            forMs: Long,
        ) {
            state.value = CallShowing(CallPhase.INCOMING, person, isRinging = true)
            socket.setHeldForCall(true)
            CallService.show(context)
            telecom.begin(person.name, isIncoming = true)
            // With notifications off nothing else would show it.
            if (screen.isForeground && !NotificationManagerCompat.from(context).areNotificationsEnabled()) CallActivity.open(context)
            wait(forMs) { finish(null) }
        }

        private fun heardState(next: VoiceCallDto) {
            val before = call ?: return
            if (next.id != before.id || next.rank < before.rank) return
            call = next
            when (next.state) {
                "ended" -> finish(if (before.state == "ringing" && next.isIncoming) null else endNote(next), next.outcome)
                // Another device of this person took it.
                "active" -> if (next.myEndpointId != endpointId) finish(null) else connect()
            }
        }

        private fun heardSignal(frame: JSONObject) {
            if (frame.optString("call_id") != call?.id) return
            val data = frame.optJSONObject("data") ?: return
            val held = connection
            when {
                data.optString("kind") == "ringing" -> {
                    if (state.value?.phase != CallPhase.CALLING || state.value?.isRinging == true) return
                    show { copy(isRinging = true) }
                    ringback =
                        runCatching { ToneGenerator(AudioManager.STREAM_VOICE_CALL, RINGBACK_VOLUME) }
                            .getOrNull()
                            ?.also { it.startTone(ToneGenerator.TONE_SUP_RINGTONE) }
                }
                held != null -> held.hear(data)
                else -> unheard += data
            }
        }

        private suspend fun attach() {
            val id = call?.id ?: return
            val reply = socket.emitWithAck("call:attach", JSONObject().put("callId", id).put("endpointId", endpointId))
            repository.callIn(reply)?.let(::heardState)
        }

        // ── The connection ───────────────────────────────────────

        private fun connect() {
            val (now, through) = (call ?: return) to (relay ?: return)
            if (connection != null) return
            val (endpoint, mine) = endpointId to turn
            stopRingback()
            show { copy(phase = CallPhase.CONNECTING, isBusy = false) }
            CallService.show(context) // it may use the microphone from now on
            if (!now.isIncoming) telecom.active()
            val held =
                CallConnection(
                    context = context,
                    iceServers = through.iceServers,
                    relayOnly = through.iceTransportPolicy != "all",
                    isCaller = !now.isIncoming,
                    scope = scope,
                    send = { data ->
                        socket.emit("call:signal", JSONObject().put("callId", now.id).put("endpointId", endpoint).put("data", data))
                    },
                    onState = { isConnected ->
                        when {
                            mine != turn -> Unit
                            isConnected -> soundCameThrough()
                            else -> soundStopped()
                        }
                    },
                )
            connection = held
            if (!held.isUsable) return giveUp(neverConnected = true)
            wait(CONNECT_MS) { giveUp(neverConnected = true) }
            unheard.forEach(held::hear)
            unheard.clear()
            asking = scope.launch { watch(now.id, held) }
        }

        /** Without the socket the server is asked instead whether the call still goes on. */
        private suspend fun watch(
            id: String,
            held: CallConnection,
        ) {
            while (scope.isActive) {
                delay(ASK_MS)
                if (BuildConfig.DEBUG) Timber.d("call sound %s", held.soundNumbers())
                if (socket.connectionState.value == SocketManager.ConnectionState.Connected) continue
                (repository.call(id) as? NetworkResult.Success)?.let { heardState(it.data.call) }
            }
        }

        private fun soundCameThrough() {
            deadline?.cancel()
            show { copy(phase = CallPhase.CONNECTED, since = since ?: SystemClock.elapsedRealtime()) }
            CallService.show(context)
        }

        private fun soundStopped() {
            val now = state.value ?: return
            if (now.since == null || now.phase == CallPhase.RECONNECTING) return
            // A moment without sound isn't said: it heals, or the other side hung up and the server's word is on its way.
            wait(SAY_LOST_MS) {
                show { copy(phase = CallPhase.RECONNECTING) }
                CallService.show(context)
                wait(LOST_MS) { giveUp(neverConnected = false) }
            }
        }

        private fun giveUp(neverConnected: Boolean) {
            val (ending, endpoint) = call to endpointId
            finish(if (neverConnected) "The call couldn't connect." else "The connection was lost.", "failed")
            if (ending != null) tellEnded(ending.id, endpoint, neverConnected)
        }

        // ── The end ──────────────────────────────────────────────

        private fun nextTurn(): Int {
            turn += 1
            return turn
        }

        private fun wait(
            ms: Long,
            then: () -> Unit,
        ) {
            deadline?.cancel()
            deadline =
                scope.launch {
                    delay(ms)
                    then()
                }
        }

        private fun show(change: CallShowing.() -> CallShowing) {
            state.value = state.value?.change()
        }

        private fun stopRingback() {
            ringback?.release()
            ringback = null
        }

        /** Puts everything of the call away. [note] stays for a moment, or until it is closed; without one the screen goes at once. */
        private fun finish(
            note: String?,
            outcome: String? = null,
            stays: Boolean = false,
        ) {
            turn += 1
            deadline?.cancel()
            asking?.cancel()
            stopRingback()
            connection?.close()
            connection = null
            relay = null
            unheard.clear()
            call = null
            pushedId = null
            telecom.end(
                when (outcome) {
                    "missed", "cancelled" -> DisconnectCause.MISSED
                    "declined" -> DisconnectCause.REJECTED
                    "answered" -> DisconnectCause.REMOTE
                    // Android takes only these four; a call that failed ends here.
                    else -> DisconnectCause.LOCAL
                },
            )
            CallService.over(context)
            socket.setHeldForCall(false)
            if (note == null || state.value == null) {
                state.value = null
                return
            }
            show { copy(phase = CallPhase.OVER, note = note, stays = stays, isBusy = false) }
            if (stays) return
            val mine = turn
            scope.launch {
                delay(NOTE_MS)
                if (mine == turn) state.value = null
            }
        }

        private fun tellEnded(
            id: String,
            endpoint: String,
            failed: Boolean,
        ) {
            scope.launch { repository.end(id, endpoint, failed) }
        }

        /** What the end of a call says to this person. */
        private fun endNote(ended: VoiceCallDto): String? =
            when (ended.outcome) {
                "failed" -> "The call couldn't connect."
                "answered" -> "Call ended"
                "busy" -> "${ended.other.name} is on another call.".takeUnless { ended.isIncoming }
                "declined" -> "Call declined".takeUnless { ended.isIncoming }
                "missed" -> "No answer".takeUnless { ended.isIncoming }
                else -> null
            }

        private companion object {
            /** Never connected in this long: give up. Lost for this long: it is over. */
            const val CONNECT_MS = 25_000L
            const val LOST_MS = 30_000L
            const val SAY_LOST_MS = 1_000L
            const val RING_MS = 50_000L
            const val LATE_SECONDS = 10
            const val CONFIRM_MS = 3_000L
            const val ASK_MS = 4_000L
            const val ASK_AGAIN_MS = 1_000L
            const val NOTE_MS = 2_500L
            const val SECOND_PRESS_MS = 1_000L
            const val RINGBACK_VOLUME = 60
        }
    }
