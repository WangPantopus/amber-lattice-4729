@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.calls

import android.content.Context
import android.os.Handler
import android.os.Looper
import app.pantopus.android.data.api.models.calls.IceServerDto
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import org.json.JSONArray
import org.json.JSONObject
import org.webrtc.AudioTrack
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.Logging
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnection.IceConnectionState
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import kotlin.coroutines.resume

/**
 * The sound between two devices (WebRTC). The same steps as on the web (`callConnection.ts`) and iPhone
 * (`CallConnection.swift`):
 *  - the one who called makes every offer, numbered (`round`), and says it again until it is answered;
 *  - the one called only answers; when it notices the sound stop first, it asks for a new offer (`restart`);
 *  - network addresses follow as they are found, marked with their round.
 *
 * All of it goes out through [send]; nothing is kept or logged. Everything here runs on the main thread.
 */
@Suppress("TooManyFunctions")
class CallConnection(
    context: Context,
    iceServers: List<IceServerDto>,
    relayOnly: Boolean,
    private val isCaller: Boolean,
    private val scope: CoroutineScope,
    private val send: (JSONObject) -> Unit,
    private val onState: (connected: Boolean) -> Unit,
) {
    private val main = Handler(Looper.getMainLooper())
    private val factory = factory(context)
    private val steps = Channel<suspend () -> Unit>(Channel.UNLIMITED)
    private val worker: Job
    private val peer: PeerConnection?
    private val source = factory.createAudioSource(MediaConstraints())
    private val microphone: AudioTrack

    private var round = 0
    private var hasAnswered = false
    private val early = mutableListOf<Pair<Int, JSONArray>>()
    private var outgoing = JSONArray()
    private var flush: Job? = null
    private var repeating: Job? = null
    private var restarting: Job? = null
    private var closed = false

    init {
        val configuration =
            PeerConnection.RTCConfiguration(
                iceServers.map { server ->
                    PeerConnection.IceServer
                        .builder(server.urls)
                        .setUsername(server.username.orEmpty())
                        .setPassword(server.credential.orEmpty())
                        .createIceServer()
                },
            )
        configuration.iceTransportsType =
            if (relayOnly) PeerConnection.IceTransportsType.RELAY else PeerConnection.IceTransportsType.ALL
        configuration.bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE
        configuration.sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
        // Wi-Fi to cellular: new addresses are looked for by itself.
        configuration.continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY
        peer = factory.createPeerConnection(configuration, Observer())
        microphone = factory.createAudioTrack("voice", source)
        peer?.addTrack(microphone, listOf("call"))
        // One at a time and in order: a description must be in place before the addresses that belong to it.
        worker = scope.launch { for (step in steps) if (!closed) step() }
        if (isCaller) offer(iceRestart = false)
    }

    val isUsable: Boolean get() = peer != null

    var isMuted: Boolean
        get() = !microphone.enabled()
        set(value) {
            microphone.setEnabled(!value)
        }

    fun hear(signal: JSONObject) {
        val heard = signal.optInt("round")
        enqueue {
            when (signal.optString("kind")) {
                "offer" -> if (!isCaller) takeOffer(heard, signal.optString("sdp"))
                "answer" -> if (isCaller) takeAnswer(heard, signal.optString("sdp"))
                "ice" -> signal.optJSONArray("candidates")?.let { take(it, heard) }
                "restart" -> if (isCaller && repeating == null) offer(iceRestart = true)
            }
        }
    }

    /** The network changed under us: connect again now rather than when the old way is given up. */
    fun networkChanged() {
        if (!closed && peer != null && peer.iceConnectionState() != IceConnectionState.NEW) again()
    }

    fun close() {
        if (closed) return
        closed = true
        listOf(flush, repeating, restarting, worker).forEach { it?.cancel() }
        steps.close()
        peer?.dispose()
        microphone.dispose()
        source.dispose()
    }

    /** Bytes and level each way, for checking in a debug build that sound flows. No addresses. */
    suspend fun soundNumbers(): String =
        suspendCancellableCoroutine { done ->
            if (closed || peer == null) return@suspendCancellableCoroutine done.resume("")
            peer.getStats { report ->
                val all = report.statsMap.values
                val heard = all.firstOrNull { it.type == "inbound-rtp" }?.members
                val sent = all.firstOrNull { it.type == "outbound-rtp" }?.members
                if (done.isActive) {
                    done.resume("in=${heard?.get("bytesReceived")} energy=${heard?.get("totalAudioEnergy")} out=${sent?.get("bytesSent")}")
                }
            }
        }

    // ── Descriptions ─────────────────────────────────────────────

    private fun enqueue(step: suspend () -> Unit) {
        if (!closed) steps.trySend(step)
    }

    private fun offer(iceRestart: Boolean) =
        enqueue {
            round += 1
            outgoing = JSONArray()
            // What fails here the next round mends.
            val sdp = describe(iceRestart) ?: return@enqueue
            if (!setLocal(SessionDescription.Type.OFFER, sdp)) return@enqueue
            sayOffer()
            repeating?.cancel()
            repeating =
                scope.launch {
                    while (isActive) {
                        delay(SAY_AGAIN_MS)
                        sayOffer()
                    }
                }
        }

    private fun sayOffer() {
        // As it stands now: said again, it carries the addresses found since.
        val sdp = peer?.localDescription?.description ?: return
        send(JSONObject().put("kind", "offer").put("round", round).put("sdp", sdp))
    }

    private suspend fun takeOffer(
        heard: Int,
        sdp: String,
    ) {
        // Our answer was lost on the way.
        if (heard == round && hasAnswered) peer?.localDescription?.description?.let(::sayAnswer)
        if (heard <= round) return
        round = heard
        hasAnswered = false
        outgoing = JSONArray()
        val answer = (if (setRemote(SessionDescription.Type.OFFER, sdp)) describe(iceRestart = false) else null) ?: return
        if (!setLocal(SessionDescription.Type.ANSWER, answer)) return
        hasAnswered = true
        sayAnswer(answer)
        takeEarly()
    }

    private fun sayAnswer(sdp: String) = send(JSONObject().put("kind", "answer").put("round", round).put("sdp", sdp))

    private suspend fun takeAnswer(
        heard: Int,
        sdp: String,
    ) {
        if (heard != round || peer?.signalingState() != PeerConnection.SignalingState.HAVE_LOCAL_OFFER) return
        repeating?.cancel()
        repeating = null
        if (setRemote(SessionDescription.Type.ANSWER, sdp)) takeEarly()
    }

    // ── Addresses ────────────────────────────────────────────────

    private fun take(
        candidates: JSONArray,
        heard: Int,
    ) {
        if (heard < round || peer == null) return
        if (heard > round || peer.remoteDescription == null || peer.signalingState() != PeerConnection.SignalingState.STABLE) {
            early += heard to candidates
            return
        }
        for (index in 0 until candidates.length()) {
            val item = candidates.optJSONObject(index) ?: continue
            peer.addIceCandidate(IceCandidate(item.optString("sdpMid"), item.optInt("sdpMLineIndex"), item.optString("candidate")))
        }
    }

    private fun takeEarly() {
        val waiting = early.toList()
        early.clear()
        waiting.forEach { (heard, candidates) -> take(candidates, heard) }
    }

    private fun found(candidate: IceCandidate) {
        if (closed) return
        outgoing.put(
            JSONObject()
                .put("candidate", candidate.sdp)
                .put("sdpMid", candidate.sdpMid ?: "0")
                .put("sdpMLineIndex", candidate.sdpMLineIndex),
        )
        if (flush?.isActive == true) return
        flush =
            scope.launch {
                delay(FLUSH_MS)
                val batch = outgoing
                outgoing = JSONArray()
                if (batch.length() > 0) send(JSONObject().put("kind", "ice").put("round", round).put("candidates", batch))
            }
    }

    // ── Losing it and getting it back ────────────────────────────

    private fun moved(state: IceConnectionState) {
        if (closed) return
        when (state) {
            IceConnectionState.CONNECTED, IceConnectionState.COMPLETED -> {
                restarting?.cancel()
                restarting = null
                onState(true)
            }
            IceConnectionState.DISCONNECTED, IceConnectionState.FAILED -> {
                onState(false)
                if (restarting != null) return
                restarting =
                    scope.launch {
                        // A short gap often heals by itself; after this the two connect again.
                        if (state == IceConnectionState.DISCONNECTED) delay(RESTART_AFTER_MS)
                        again()
                    }
            }
            else -> Unit
        }
    }

    private fun again() {
        if (closed) return
        if (isCaller) offer(iceRestart = true) else send(JSONObject().put("kind", "restart").put("round", round))
        val before = restarting
        restarting =
            scope.launch {
                delay(RESTART_AGAIN_MS)
                restarting = null
                if (peer?.iceConnectionState() !in setOf(IceConnectionState.CONNECTED, IceConnectionState.COMPLETED)) again()
            }
        before?.cancel()
    }

    // ── WebRTC's own steps ───────────────────────────────────────

    /** This device's next description: an offer from the one who called, an answer from the other. */
    private suspend fun describe(iceRestart: Boolean): String? =
        suspendCancellableCoroutine { done ->
            val constraints = MediaConstraints()
            if (iceRestart) constraints.mandatory.add(MediaConstraints.KeyValuePair("IceRestart", "true"))
            val made =
                object : SimpleSdpObserver() {
                    override fun onCreateSuccess(description: SessionDescription) {
                        answer(done.isActive) { done.resume(description.description) }
                    }

                    override fun onCreateFailure(error: String?) = answer(done.isActive) { done.resume(null) }
                }
            if (isCaller) peer?.createOffer(made, constraints) else peer?.createAnswer(made, constraints)
        }

    private suspend fun setLocal(
        type: SessionDescription.Type,
        sdp: String,
    ): Boolean = set { peer?.setLocalDescription(it, SessionDescription(type, sdp)) }

    private suspend fun setRemote(
        type: SessionDescription.Type,
        sdp: String,
    ): Boolean = set { peer?.setRemoteDescription(it, SessionDescription(type, sdp)) }

    private suspend fun set(put: (SdpObserver) -> Unit): Boolean =
        suspendCancellableCoroutine { done ->
            put(
                object : SimpleSdpObserver() {
                    override fun onSetSuccess() = answer(done.isActive) { done.resume(true) }

                    override fun onSetFailure(error: String?) = answer(done.isActive) { done.resume(false) }
                },
            )
        }

    /** WebRTC answers on its own thread; the main one keeps the order. */
    private fun answer(
        isWanted: Boolean,
        then: () -> Unit,
    ) {
        if (isWanted) main.post { if (!closed) then() }
    }

    private open class SimpleSdpObserver : SdpObserver {
        override fun onCreateSuccess(description: SessionDescription) = Unit

        override fun onSetSuccess() = Unit

        override fun onCreateFailure(error: String?) = Unit

        override fun onSetFailure(error: String?) = Unit
    }

    private inner class Observer : PeerConnection.Observer {
        override fun onIceCandidate(candidate: IceCandidate) {
            main.post { found(candidate) }
        }

        override fun onIceConnectionChange(state: IceConnectionState) {
            main.post { moved(state) }
        }

        override fun onSignalingChange(state: PeerConnection.SignalingState?) = Unit

        override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit

        override fun onIceGatheringChange(state: PeerConnection.IceGatheringState?) = Unit

        override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) = Unit

        override fun onAddStream(stream: MediaStream?) = Unit

        override fun onRemoveStream(stream: MediaStream?) = Unit

        override fun onDataChannel(channel: DataChannel?) = Unit

        override fun onRenegotiationNeeded() = Unit

        override fun onAddTrack(
            receiver: RtpReceiver?,
            streams: Array<out MediaStream>?,
        ) = Unit
    }

    private companion object {
        const val SAY_AGAIN_MS = 2_500L
        const val FLUSH_MS = 80L
        const val RESTART_AFTER_MS = 2_000L
        const val RESTART_AGAIN_MS = 6_000L

        private var shared: PeerConnectionFactory? = null

        /** One for the app's life: making it starts WebRTC's threads. */
        fun factory(context: Context): PeerConnectionFactory =
            shared ?: run {
                PeerConnectionFactory.initialize(
                    PeerConnectionFactory.InitializationOptions
                        .builder(context.applicationContext)
                        // Its own log would write down the descriptions and addresses.
                        .setInjectableLogger({ _, _, _ -> }, Logging.Severity.LS_NONE)
                        .createInitializationOptions(),
                )
                PeerConnectionFactory.builder().createPeerConnectionFactory().also { shared = it }
            }
    }
}
