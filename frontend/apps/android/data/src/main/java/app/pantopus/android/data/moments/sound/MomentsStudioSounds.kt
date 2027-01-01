package app.pantopus.android.data.moments.sound

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.widget.Toast
import app.pantopus.android.data.api.models.moments.MomentDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.data.pulse.StudioRepository
import dagger.hilt.android.EntryPointAccessors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File

/** One sound made in the Studio: its .m4a, how long it is, and whether it is the wind-cleaned copy. */
data class MomentsStudioRecording(
    val file: File,
    val durationMs: Long,
    val cleaned: Boolean,
    /** The samples as heard, kept on the phone until posting so "Clean the wind" can be undone. */
    val heard: MomentSoundSamples,
    /** A voice's words as the phone heard them, with their times (Voice Spark); null where it heard none. */
    val words: List<MomentSoundWordDto>? = null,
)

/**
 * The Studio's sounds waiting for their Moment (CONTRACT 7e), Voice Spark or place sound (one of the two) and whisper
 * dots' whispers: they can only go up once `POST /api/moments` has made it.
 * The Studio puts them here; the compose screen hands over the Moment it made ([send]); leaving the compose screen
 * without posting drops them ([clear]). They are sent only while the switch is on for the author and never under a
 * made-up name ("A made-up name can't carry sound: a voice tells who you are."). Nothing here is sent anywhere else.
 */
object MomentsStudioSounds {
    private val _voice = MutableStateFlow<MomentsStudioRecording?>(null)

    /** Voice Spark: the person's own voice, up to a minute, while one is kept. It replaces place sound. */
    val voice: StateFlow<MomentsStudioRecording?> = _voice.asStateFlow()

    private val _voiceWords = MutableStateFlow("")

    /** The voice's words as they will show: as the phone heard them, or as the person typed or changed them. */
    val voiceWords: StateFlow<String> = _voiceWords.asStateFlow()

    private val _place = MutableStateFlow<MomentsStudioRecording?>(null)

    /** Three seconds of place sound, while one is kept. */
    val place: StateFlow<MomentsStudioRecording?> = _place.asStateFlow()

    private val _whispers = MutableStateFlow<Map<String, MomentsStudioRecording>>(emptyMap())

    /** A whisper dot's three seconds, by the dot's id (CONTRACT 7c, 7e): a whisper dot goes out only with one. */
    val whispers: StateFlow<Map<String, MomentsStudioRecording>> = _whispers.asStateFlow()

    @Volatile private var app: Context? = null

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    fun setPlace(
        context: Context,
        recording: MomentsStudioRecording?,
    ) {
        app = context.applicationContext
        val old = _place.value
        _place.value = recording
        if (old != null && old.file != recording?.file) old.file.delete()
        // A Moment carries a voice or its place sound, one of the two.
        if (recording != null) setVoice(context, null)
    }

    /**
     * A voice recorded, its wind cleaned (or put back), or taken off. A new take's words fill in as the phone heard them;
     * the same take with the wind cleaned keeps the words already typed for it. A voice replaces place sound.
     */
    fun setVoice(
        context: Context,
        recording: MomentsStudioRecording?,
    ) {
        app = context.applicationContext
        val old = _voice.value
        _voice.value = recording
        if (old != null && old.file != recording?.file) old.file.delete()
        val sameTake = recording != null && old != null && recording.heard === old.heard
        if (!sameTake) _voiceWords.value = recording?.words?.joinToString(" ") { it.w }.orEmpty()
        if (recording != null) setPlace(context, null)
    }

    fun setVoiceWords(words: String) {
        _voiceWords.value = words.take(MomentVoiceWords.MOST_LETTERS)
    }

    fun setWhisper(
        context: Context,
        dot: String,
        recording: MomentsStudioRecording?,
    ) {
        app = context.applicationContext
        val old = _whispers.value[dot]
        _whispers.value = if (recording == null) _whispers.value - dot else _whispers.value + (dot to recording)
        if (old != null && old.file != recording?.file) old.file.delete()
    }

    /** Leaving the compose screen without posting: nothing waits any more. */
    fun clear() {
        _voice.value?.file?.delete()
        _voice.value = null
        _voiceWords.value = ""
        _place.value?.file?.delete()
        _place.value = null
        _whispers.value.values.forEach { it.file.delete() }
        _whispers.value = emptyMap()
    }

    /**
     * The Moment was made: its sounds go up now, in the background (the person is already on their way). Called by
     * the compose screen with the Moment it made, whether the author posts under a made-up name ([madeUp]) and whether
     * the switch reads on for them ([on]); either one stops every sound (and drops it).
     */
    fun send(
        moment: MomentDto,
        madeUp: Boolean,
        on: Boolean,
    ) {
        // Only whispers whose dot went out with the Moment (the server keeps the app's dot ids).
        val sent = moment.dots.orEmpty().map { it.id }.toSet()
        val whispers = _whispers.value
        whispers.filterKeys { it !in sent }.values.forEach { it.file.delete() }
        val sends =
            buildList {
                _voice.value?.let { add(SoundSend("Your voice", MomentSoundDto.VOICE, it, words = wordsOut(it, _voiceWords.value))) }
                _place.value?.let { add(SoundSend("Your place sound", MomentSoundDto.PLACE, it)) }
                whispers.filterKeys { it in sent }.forEach { (dot, sound) ->
                    add(SoundSend("Your whisper", MomentSoundDto.WHISPER, sound, dot))
                }
            }
        _voice.value = null
        _voiceWords.value = ""
        _place.value = null
        _whispers.value = emptyMap()
        val context = app
        if (sends.isEmpty()) return
        if (!on || madeUp || context == null) {
            sends.forEach { it.recording.file.delete() }
            return
        }
        val entry = EntryPointAccessors.fromApplication(context, MomentSoundEntryPoint::class.java)
        scope.launch { sendAll(entry, context, moment.id, sends) }
    }
}

/** One sound going up for a Moment just made; [what] names it to its author if it isn't added. */
private class SoundSend(
    val what: String,
    val kind: String,
    val recording: MomentsStudioRecording,
    val dot: String? = null,
    val words: List<MomentSoundWordDto>? = null,
)

/** Sends each sound in turn; one note tells the author what wasn't added, and why. */
private suspend fun sendAll(
    entry: MomentSoundEntryPoint,
    context: Context,
    momentId: String,
    sends: List<SoundSend>,
) {
    val refused = mutableListOf<Pair<String, String>>()
    sends.forEach { send ->
        upload(entry, momentId, send)?.let { refused += send.what to it }
        send.recording.file.delete()
    }
    val first = refused.firstOrNull() ?: return
    val what = if (refused.size == 1) "${first.first} wasn't added." else "Some of your sound wasn't added."
    tell(context, "$what ${first.second}")
}

/**
 * A voice's words as they go out: as the phone heard them, with their times; or, once the person typed or changed
 * them, spread evenly over the voice. None when there are no words.
 */
private fun wordsOut(
    voice: MomentsStudioRecording,
    typed: String,
): List<MomentSoundWordDto>? {
    val text = typed.trim().split(Regex("\\s+")).filter { it.isNotBlank() }.joinToString(" ")
    val heard = voice.words
    if (heard != null && heard.joinToString(" ") { it.w } == text) return heard
    return MomentVoiceWords.spread(text, voice.durationMs)
}

/** One sound's upload, tried once more on a lost connection or a busy server; the server's words when it says no. */
private suspend fun upload(
    entry: MomentSoundEntryPoint,
    momentId: String,
    send: SoundSend,
): String? {
    var answer = once(entry, momentId, send)
    if (answer is NetworkResult.Failure && answer.error.passing()) {
        delay(RETRY_MS)
        answer = once(entry, momentId, send)
    }
    val error = (answer as? NetworkResult.Failure)?.error ?: return null
    if (error.serverCode == StudioRepository.SWITCH_OFF) entry.pulseReinvented().refusedOff()
    return when (error.serverCode) {
        "PEN_NAME_NO_SOUND" -> "A made-up name can't carry sound: a voice tells who you are."
        "MOMENT_ENDED" -> "The Moment had already ended."
        StudioRepository.SWITCH_OFF -> "Sound isn't available on your account right now."
        else -> error.message
    }
}

private suspend fun once(
    entry: MomentSoundEntryPoint,
    momentId: String,
    send: SoundSend,
): NetworkResult<*> =
    safeApiCall {
        val text = "text/plain".toMediaType()
        val recording = send.recording
        entry.soundApi().upload(
            id = momentId,
            file = MultipartBody.Part.createFormData("file", "sound.m4a", recording.file.asRequestBody("audio/mp4".toMediaType())),
            kind = send.kind.toRequestBody(text),
            durationMs = recording.durationMs.toString().toRequestBody(text),
            cleaned = if (recording.cleaned) "true".toRequestBody(text) else null,
            dot = send.dot?.toRequestBody(text),
            words = send.words?.takeIf { it.isNotEmpty() }?.let { MomentVoiceWords.json(it).toRequestBody(text) },
        )
    }

private fun NetworkError.passing(): Boolean =
    this is NetworkError.Transport || this is NetworkError.Server || this == NetworkError.RetriesExhausted || code == HTTP_TIMEOUT

private fun tell(
    context: Context,
    words: String,
) {
    Handler(Looper.getMainLooper()).post { Toast.makeText(context, words, Toast.LENGTH_LONG).show() }
}

private const val RETRY_MS = 1_500L
private const val HTTP_TIMEOUT = 408
