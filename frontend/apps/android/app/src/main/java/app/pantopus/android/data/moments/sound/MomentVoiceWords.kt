@file:Suppress("MagicNumber")

package app.pantopus.android.data.moments.sound

import android.content.Context
import android.content.Intent
import android.media.AudioFormat
import android.os.BadParcelableException
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.speech.RecognitionListener
import android.speech.RecognitionPart
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.annotation.RequiresApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread
import kotlin.coroutines.resume

/*
 * "Pulse, reinvented" phase 2, Voice Spark's words (PHASE-2 piece 4; CONTRACT 7e), as the iPhone's
 * `MomentsSoundRecorder.swift`: the person's voice is turned into their exact words on the phone itself, with the system's
 * own on-device recognizer (Android 13 and later, where the phone has one): the samples just recorded are handed to it
 * through a pipe, nothing is sent anywhere, and no new permission is asked beyond the microphone. Where the phone gives
 * each word's time (Android 14 and later) the words keep it; otherwise, and when the person types or changes the words,
 * they are spread evenly over the voice. Where the phone can't hear words at all, the person types them.
 */
object MomentVoiceWords {
    /** The most words a voice carries (the server's limit). */
    const val MOST_WORDS = 200

    /** The most letters typed for a voice's words. */
    const val MOST_LETTERS = 1_200

    /** The recognizer is given the voice at this rate. */
    private const val HEARING_RATE = 16_000

    /** How long past the voice's own length the phone may take to hear it. */
    private const val SPARE_MS = 30_000L

    /** Whether this phone can turn speech into words on the phone itself. */
    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private fun onDevice(context: Context): Boolean = SpeechRecognizer.isOnDeviceRecognitionAvailable(context)

    /** The words said in [samples], with their times, or null when the phone couldn't hear any. */
    suspend fun hear(
        context: Context,
        samples: MomentSoundSamples,
    ): List<MomentSoundWordDto>? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || !onDevice(context)) return null
        return hearOnDevice(context, samples)
    }

    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private suspend fun hearOnDevice(
        context: Context,
        samples: MomentSoundSamples,
    ): List<MomentSoundWordDto>? {
        val pcm = withContext(Dispatchers.Default) { bytesAt(samples, HEARING_RATE) }
        val heard =
            withTimeoutOrNull(samples.durationMs + SPARE_MS) {
                withContext(Dispatchers.Main) { listen(context.applicationContext, pcm) }
            } ?: return null
        return heard.words(samples.durationMs)
    }

    /** [typed] as words spread evenly over [durationMs] (typed or changed words, or a phone that gave no times). */
    fun spread(
        typed: String,
        durationMs: Long,
    ): List<MomentSoundWordDto>? {
        val words = typed.split(Regex("\\s+")).filter { it.isNotBlank() }.take(MOST_WORDS)
        if (words.isEmpty() || durationMs <= 0) return null
        val step = durationMs.toDouble() / words.size
        return words.mapIndexed { index, word ->
            MomentSoundWordDto(w = word, startMs = (index * step).toLong(), endMs = ((index + 1) * step).toLong())
        }
    }

    /** The words as the server takes them: `[{ "w", "start_ms", "end_ms" }, …]`. */
    fun json(words: List<MomentSoundWordDto>): String =
        JSONArray()
            .apply {
                words.forEach { word -> put(JSONObject().put("w", word.w).put("start_ms", word.startMs).put("end_ms", word.endMs)) }
            }.toString()

    /** What the recognizer said: its lines, and each word with when it starts, where the phone gave times. */
    private class Heard(
        val lines: List<String>,
        val timed: List<Pair<String, Long>>?,
    ) {
        fun words(durationMs: Long): List<MomentSoundWordDto>? {
            val text = lines.joinToString(" ").trim()
            if (text.isEmpty()) return null
            return timed?.let { inOrder(it, durationMs) } ?: spread(text, durationMs)
        }

        /** The timed words, when their times run in order inside the voice; else null (they are spread instead). */
        private fun inOrder(
            parts: List<Pair<String, Long>>,
            durationMs: Long,
        ): List<MomentSoundWordDto>? {
            val words =
                parts
                    .flatMap { (part, at) -> part.split(Regex("\\s+")).filter { it.isNotBlank() }.map { it to at } }
                    .take(MOST_WORDS)
            if (words.isEmpty()) return null
            val ordered = words.zipWithNext().all { (a, b) -> b.second >= a.second }
            if (!ordered || words.first().second < 0 || words.last().second > durationMs) return null
            return words.mapIndexed { index, (word, start) ->
                val end = words.getOrNull(index + 1)?.second ?: durationMs
                MomentSoundWordDto(w = word, startMs = start, endMs = maxOf(start, end))
            }
        }
    }

    /** Hands [pcm] (16-bit mono at [HEARING_RATE]) to the phone's on-device recognizer and waits for what it heard. */
    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    @Suppress("LongMethod")
    private suspend fun listen(
        context: Context,
        pcm: ByteArray,
    ): Heard? =
        suspendCancellableCoroutine { waiting ->
            val pipe = runCatching { ParcelFileDescriptor.createPipe() }.getOrNull()
            val recognizer = runCatching { SpeechRecognizer.createOnDeviceSpeechRecognizer(context) }.getOrNull()
            if (pipe == null || recognizer == null) {
                pipe?.forEach { runCatching { it.close() } }
                recognizer?.destroy()
                waiting.resume(null)
                return@suspendCancellableCoroutine
            }
            val lines = mutableListOf<String>()
            val timed = mutableListOf<Pair<String, Long>>()
            var hasTimes = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
            val done = AtomicBoolean(false)
            val finish: () -> Unit = {
                if (done.compareAndSet(false, true)) {
                    recognizer.destroy()
                    runCatching { pipe[0].close() }
                    waiting.resume(Heard(lines.toList(), timed.toList().takeIf { hasTimes && it.isNotEmpty() }))
                }
            }
            val collect: (Bundle?) -> Unit = { bundle ->
                bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim()?.takeIf { it.isNotEmpty() }?.let {
                    lines += it
                    val parts = if (hasTimes && Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) partsOf(bundle) else null
                    if (parts.isNullOrEmpty()) hasTimes = false else timed += parts
                }
            }
            recognizer.setRecognitionListener(
                object : RecognitionListener {
                    override fun onSegmentResults(segmentResults: Bundle) {
                        collect(segmentResults)
                    }

                    override fun onEndOfSegmentedSession() = finish()

                    override fun onResults(results: Bundle?) {
                        collect(results)
                        finish()
                    }

                    // No match, a timeout or a busy recognizer: what was heard so far stands (nothing, if nothing was).
                    override fun onError(error: Int) = finish()

                    override fun onReadyForSpeech(params: Bundle?) = Unit

                    override fun onBeginningOfSpeech() = Unit

                    override fun onRmsChanged(rmsdB: Float) = Unit

                    override fun onBufferReceived(buffer: ByteArray?) = Unit

                    override fun onEndOfSpeech() = Unit

                    override fun onPartialResults(partialResults: Bundle?) = Unit

                    override fun onEvent(
                        eventType: Int,
                        params: Bundle?,
                    ) = Unit
                },
            )
            recognizer.startListening(intentFor(pipe[0]))
            feed(pipe[1], pcm) { done.get() }
            waiting.invokeOnCancellation { Handler(Looper.getMainLooper()).post { finish() } }
        }

    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private fun intentFor(source: ParcelFileDescriptor): Intent =
        Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, source)
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, HEARING_RATE)
            // The session lasts as long as the voice handed to it, pauses and all.
            putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_AUDIO_SOURCE)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                putExtra(RecognizerIntent.EXTRA_REQUEST_WORD_TIMING, true)
            }
        }

    /** Each word part of a result with when it starts (Android 14 and later, where the recognizer gives them). */
    @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
    private fun partsOf(bundle: Bundle): List<Pair<String, Long>>? {
        val parts =
            try {
                bundle.getParcelableArrayList(SpeechRecognizer.RECOGNITION_PARTS, RecognitionPart::class.java)
            } catch (_: BadParcelableException) {
                null
            }
        return parts?.mapNotNull { part ->
            val word = (part.formattedText ?: part.rawText).trim()
            word.takeIf { it.isNotEmpty() }?.let { it to part.timestampMillis }
        }
    }

    /** Writes [pcm] into the pipe's end on a thread of its own, then closes it (the end of the voice); stops once [stopped]. */
    private fun feed(
        end: ParcelFileDescriptor,
        pcm: ByteArray,
        stopped: () -> Boolean,
    ) {
        thread(name = "moment-voice-words", isDaemon = true) {
            try {
                ParcelFileDescriptor.AutoCloseOutputStream(end).use { out ->
                    var at = 0
                    while (at < pcm.size && !stopped()) {
                        val count = minOf(CHUNK, pcm.size - at)
                        out.write(pcm, at, count)
                        at += count
                    }
                }
            } catch (_: IOException) {
                // The recognizer stopped reading: what it heard stands.
            }
        }
    }

    /** [samples] at [rate], as little-endian 16-bit bytes (straight-line steps between the samples recorded). */
    private fun bytesAt(
        samples: MomentSoundSamples,
        rate: Int,
    ): ByteArray {
        val pcm = samples.pcm
        if (pcm.isEmpty()) return ByteArray(0)
        val count = (pcm.size.toLong() * rate / samples.rate).toInt().coerceAtLeast(1)
        val out = ByteBuffer.allocate(count * 2).order(ByteOrder.LITTLE_ENDIAN)
        val step = samples.rate.toDouble() / rate
        for (i in 0 until count) {
            val at = i * step
            val j = at.toInt().coerceAtMost(pcm.size - 1)
            val next = pcm[(j + 1).coerceAtMost(pcm.size - 1)]
            val value = pcm[j] + (next - pcm[j]) * (at - j)
            out.putShort(value.toInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort())
        }
        return out.array()
    }

    /** 100 ms of the voice at [HEARING_RATE]. */
    private const val CHUNK = HEARING_RATE / 10 * 2
}
