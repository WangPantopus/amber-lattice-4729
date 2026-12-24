@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.calls

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.telecom.DisconnectCause
import androidx.core.telecom.CallAttributesCompat
import androidx.core.telecom.CallControlScope
import androidx.core.telecom.CallEndpointCompat
import androidx.core.telecom.CallsManager
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import timber.log.Timber

/** Where a call's sound goes. */
data class CallOutput(
    val name: String,
    val kind: Kind,
    val isChosen: Boolean,
) {
    enum class Kind { EARPIECE, SPEAKER, HEADSET }
}

/**
 * The phone's own knowledge of the call (Core-Telecom): a real phone call and this one know of each other, a headset's or a
 * watch's buttons answer and hang up, and the system offers where the sound can go. A phone without it (some tablets) still
 * calls: the sound is then sent where this class says.
 */
class CallTelecom(
    private val context: Context,
    private val scope: CoroutineScope,
    /** Answered or ended from outside the app: a headset, a watch, or a phone call taken instead. */
    private val onAnswer: () -> Unit,
    private val onEnd: () -> Unit,
) {
    private val audio = context.getSystemService(AudioManager::class.java)
    private val manager = CallsManager(context)
    private var control = CompletableDeferred<CallControlScope?>()
    private var job: Job? = null
    private var endpoints: List<CallEndpointCompat> = emptyList()
    private val shown = MutableStateFlow<List<CallOutput>>(emptyList())
    val outputs: StateFlow<List<CallOutput>> = shown.asStateFlow()

    fun begin(
        name: String,
        isIncoming: Boolean,
    ) {
        if (job != null) return
        val direction = if (isIncoming) CallAttributesCompat.DIRECTION_INCOMING else CallAttributesCompat.DIRECTION_OUTGOING
        control = CompletableDeferred()
        val held = control
        job =
            scope.launch {
                runCatching {
                    manager.registerAppWithTelecom(CallsManager.CAPABILITY_BASELINE)
                    manager.addCall(
                        CallAttributesCompat(
                            displayName = name,
                            address = Uri.fromParts("pantopus", "call", null),
                            direction = direction,
                            callType = CallAttributesCompat.CALL_TYPE_AUDIO_CALL,
                            // One call at a time: a phone call taken meanwhile ends this one rather than holding it in silence.
                            callCapabilities = 0,
                        ),
                        onAnswer = { onAnswer() },
                        onDisconnect = { onEnd() },
                        onSetActive = {},
                        onSetInactive = {},
                    ) {
                        held.complete(this)
                        launch { currentCallEndpoint.collect { show(chosen = it) } }
                        launch {
                            availableEndpoints.collect {
                                endpoints = it
                                show(chosen = null)
                            }
                        }
                    }
                }.onFailure { if (it !is CancellationException) Timber.w(it, "Telecom has no part in this call") }
                if (held.complete(null)) audioByItself()
            }
    }

    private fun show(chosen: CallEndpointCompat?) {
        val now = chosen?.identifier ?: shownChoice
        shownChoice = now
        shown.value =
            endpoints.map { endpoint ->
                CallOutput(
                    name = endpoint.name.toString(),
                    kind =
                        when (endpoint.type) {
                            CallEndpointCompat.TYPE_EARPIECE -> CallOutput.Kind.EARPIECE
                            CallEndpointCompat.TYPE_SPEAKER -> CallOutput.Kind.SPEAKER
                            else -> CallOutput.Kind.HEADSET
                        },
                    isChosen = endpoint.identifier == now,
                )
            }
    }

    private var shownChoice: android.os.ParcelUuid? = null

    /** The person answered in the app. */
    fun answered() {
        scope.launch { control.await()?.answer(CallAttributesCompat.CALL_TYPE_AUDIO_CALL) }
    }

    /** A call made here was answered. */
    fun active() {
        scope.launch { control.await()?.setActive() }
    }

    fun choose(output: CallOutput) {
        scope.launch {
            val held = control.await()
            if (held == null) {
                speakerByItself(output.kind == CallOutput.Kind.SPEAKER)
            } else {
                endpoints.firstOrNull { it.name.toString() == output.name }?.let { held.requestEndpointChange(it) }
            }
        }
    }

    fun end(cause: Int = DisconnectCause.LOCAL) {
        val (held, running) = control to job
        job = null
        shown.value = emptyList()
        shownChoice = null
        endpoints = emptyList()
        audio.mode = AudioManager.MODE_NORMAL
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) audio.clearCommunicationDevice()
        scope.launch {
            if (held.isCompleted) runCatching { held.await()?.disconnect(DisconnectCause(cause)) }
            running?.cancel()
        }
    }

    // ── Without Telecom ──────────────────────────────────────────

    private fun audioByItself() {
        if (job == null) return
        audio.mode = AudioManager.MODE_IN_COMMUNICATION
        speakerByItself(false)
    }

    private fun speakerByItself(isOn: Boolean) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val wanted = if (isOn) AudioDeviceInfo.TYPE_BUILTIN_SPEAKER else AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
            audio.availableCommunicationDevices.firstOrNull { it.type == wanted }?.let(audio::setCommunicationDevice)
        } else {
            @Suppress("DEPRECATION")
            audio.isSpeakerphoneOn = isOn
        }
        shown.value =
            listOf(
                CallOutput("Phone", CallOutput.Kind.EARPIECE, !isOn),
                CallOutput("Speaker", CallOutput.Kind.SPEAKER, isOn),
            )
    }
}
