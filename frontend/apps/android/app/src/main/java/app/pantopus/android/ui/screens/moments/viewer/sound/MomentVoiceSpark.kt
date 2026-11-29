package app.pantopus.android.ui.screens.moments.viewer.sound

import android.media.AudioAttributes
import android.media.MediaPlayer
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import app.pantopus.android.data.api.models.moments.MomentDto
import app.pantopus.android.data.moments.sound.MomentSoundDto
import app.pantopus.android.data.moments.sound.MomentSoundWordDto
import app.pantopus.android.ui.screens.moments.components.MomentLayerHold
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import kotlinx.coroutines.delay

/*
 * "Pulse, reinvented" phase 2, Voice Spark for readers (PHASE-2 piece 4; CONTRACT 7e), as the iPhone's
 * `MomentSoundLayer.swift` `voice()`: a Moment that carries its author's voice plays it as it opens, with their exact
 * words as moving text under the header, each word lit as it is said; the Moment holds still while the voice plays, and
 * "Hear <name>" plays it again. A voice cleaned of wind says so. Only for a reader whose switch is on (the viewer draws
 * the sound layers only then, and the server sends `sound` only then); with the switch off, and on older apps, the
 * Moment is its plain picture and caption.
 */
@Composable
fun MomentVoiceSpark(moment: MomentDto) {
    val sound = moment.sound?.takeIf { it.kind == MomentSoundDto.VOICE && !it.url.isNullOrBlank() } ?: return
    val url = sound.url ?: return
    var player by remember(moment.id) { mutableStateOf<MediaPlayer?>(null) }
    var playing by remember(moment.id) { mutableStateOf(false) }
    var atMs by remember(moment.id) { mutableLongStateOf(-1L) }
    val stop = {
        player?.release()
        player = null
        playing = false
    }
    val play = {
        player?.release()
        atMs = 0L
        player =
            runCatching {
                MediaPlayer().apply {
                    setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).build())
                    setDataSource(url)
                    setOnPreparedListener {
                        playing = true
                        it.start()
                    }
                    setOnCompletionListener { playing = false }
                    setOnErrorListener { _, _, _ ->
                        playing = false
                        true
                    }
                    prepareAsync()
                }
            }.getOrNull()
    }
    // Once as the Moment opens; it stops when the Moment changes, the viewer closes or the app goes to the background.
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(moment.id, url, lifecycle) {
        play()
        val away = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_STOP) stop() }
        lifecycle.addObserver(away)
        onDispose {
            lifecycle.removeObserver(away)
            stop()
        }
    }
    // Where the voice is, for lighting the words as they are said.
    LaunchedEffect(player, playing) {
        while (playing) {
            player?.let { atMs = runCatching { it.currentPosition.toLong() }.getOrDefault(atMs) }
            delay(TICK_MS)
        }
    }
    // The Moment holds still while its voice plays.
    DisposableEffect(moment.id, playing) {
        MomentLayerHold.hold(HOLD, if (playing) moment.id else null)
        onDispose { MomentLayerHold.release(HOLD, moment.id) }
    }
    val name = moment.author.firstName?.takeIf { it.isNotBlank() } ?: moment.author.name?.takeIf { it.isNotBlank() }
    Box(modifier = Modifier.fillMaxSize()) {
        VoiceCard(
            words = sound.words.orEmpty(),
            atMs = if (playing) atMs else -1L,
            playing = playing,
            cleaned = sound.cleaned,
            name = name,
            onPlay = { if (playing) stop() else play() },
            modifier = Modifier.align(Alignment.TopStart),
        )
    }
}

/** The words, the ones said so far bright and the rest dim, and the button that plays the voice again or stops it. */
@Composable
private fun VoiceCard(
    words: List<MomentSoundWordDto>,
    atMs: Long,
    playing: Boolean,
    cleaned: Boolean,
    name: String?,
    onPlay: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier =
            modifier
                .padding(start = 12.dp, end = 12.dp, top = PILL_TOP)
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(Color.Black.copy(alpha = 0.5f))
                .padding(horizontal = 14.dp, vertical = 10.dp)
                .testTag("moments.viewer.voiceSpark"),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (words.isNotEmpty()) {
            val spoken = words.joinToString(" ") { it.w }
            Text(
                text = lit(words, atMs),
                fontSize = 18.sp,
                lineHeight = 24.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.clearAndSetSemantics { contentDescription = spoken },
            )
        }
        val hear = name?.let { "Hear $it" } ?: "Hear the voice"
        Row(
            modifier =
                Modifier
                    .heightIn(min = 44.dp)
                    .clickable(role = Role.Button, onClick = onPlay)
                    .testTag("moments.viewer.voice")
                    .clearAndSetSemantics {
                        contentDescription = (if (playing) "Stop the voice" else hear) + if (cleaned) ", wind cleaned on the phone" else ""
                        role = Role.Button
                    },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(
                modifier =
                    Modifier
                        .heightIn(min = 28.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(Color.White.copy(alpha = 0.18f))
                        .padding(horizontal = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                PantopusIconImage(
                    icon = if (playing) PantopusIcon.Pause else PantopusIcon.Play,
                    contentDescription = null,
                    size = 14.dp,
                    strokeWidth = 2.2f,
                    tint = Color.White,
                )
                Text(if (playing) "Pause" else hear, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            }
            if (cleaned) Text("Wind cleaned on the phone", color = Color.White.copy(alpha = 0.8f), fontSize = 12.sp)
        }
    }
}

/** The words with those said by [atMs] bright and the rest dim (all dim while the voice isn't playing). */
private fun lit(
    words: List<MomentSoundWordDto>,
    atMs: Long,
): AnnotatedString =
    buildAnnotatedString {
        words.forEachIndexed { index, word ->
            val said = atMs >= 0 && atMs >= word.startMs
            withStyle(SpanStyle(color = if (said) Color.White else Color.White.copy(alpha = 0.4f))) {
                append(if (index == 0) word.w else " ${word.w}")
            }
        }
    }

/** What the voice holds the viewer still for, beside a dot's card and the playable kinds. */
private const val HOLD = "voice"

/** How often the lit words follow the voice. */
private const val TICK_MS = 50L
