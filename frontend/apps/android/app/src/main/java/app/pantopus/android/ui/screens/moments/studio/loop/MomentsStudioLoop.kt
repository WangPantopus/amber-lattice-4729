package app.pantopus.android.ui.screens.moments.studio.loop

import android.content.Context
import androidx.annotation.OptIn
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import app.pantopus.android.data.api.models.moments.MomentLoopBody
import app.pantopus.android.data.moments.MomentLoopMaker
import app.pantopus.android.data.moments.MomentMedia
import app.pantopus.android.data.moments.MomentMediaFile
import app.pantopus.android.data.moments.MomentMotionClip
import app.pantopus.android.ui.screens.feed.reinvented.after.keepsSheetStill
import app.pantopus.android.ui.screens.moments.compose.MomentsComposeUiState
import app.pantopus.android.ui.screens.moments.compose.MomentsComposeViewModel
import app.pantopus.android.ui.screens.moments.studio.MomentsStudioGateViewModel
import app.pantopus.android.ui.screens.moments.studio.RailTool
import app.pantopus.android.ui.screens.moments.studio.StudioMotionViewModel
import app.pantopus.android.ui.screens.moments.studio.studioPair
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File
import java.util.Locale
import javax.inject.Inject

/*
 * "Pulse, reinvented"'s Studio, Loop (phase 0 step 5, DESIGN row 7; CONTRACT 7j; iPhone's `MomentsStudioLoop.swift`): a
 * short piece of a video that plays over and over, silently. On the phone the file itself becomes the loop
 * ([MomentLoopMaker]): the part the person picks, with the sound taken out and, with Bounce, played back again after it.
 * It takes the video's place on the sheet and posts as today's video Moment with `loop: { "bounce" }`, so the new viewers
 * repeat it and today's play it once as a short, silent video. Only a video that goes out as one Moment, only while the
 * switch is on; taking the loop off, or the Studio giving way to today's Post screen, puts the video back as it was.
 */

/** What a loop is made from: the video on the sheet, or a motion photo's clip (PHASE-5 C, "Make it a loop"). */
data class StudioLoopSource(
    val file: File,
    val durationMs: Long,
    /** A motion photo's clip (a copy of its own once the loop is made); the loop then takes the photo's place. */
    val motion: Boolean = false,
)

/** The loop made in the Studio, what it was made from, and what the sheet showed before (put back when it comes off). */
data class StudioLoopMade(
    val original: MomentMediaFile,
    val originalTrim: LongRange?,
    val source: StudioLoopSource,
    val file: File,
    val durationMs: Long,
    val startMs: Long,
    val lengthMs: Long,
    val bounce: Boolean,
)

/** Where the view model's Post finds the loop ([sentLoop]). */
internal object StudioLoop {
    @Volatile internal var made: StudioLoopMade? = null

    /** The composer shows the Studio ([MomentsStudioGateViewModel.studio]: read when it opened, off after a refusal). */
    @Volatile internal var switchOn: Boolean = false

    /** The video on the sheet is the loop's own file (the Studio's other tools, such as Trim, give way to it). */
    fun on(state: MomentsComposeUiState): Boolean {
        val loop = made ?: return false
        return (state.media as? MomentMediaFile.Video)?.file == loop.file
    }
}

/** CONTRACT 7j's `loop` on the create request: only the Studio's loop on its own file, with the switch on; else left out. */
internal val MomentsComposeUiState.sentLoop: MomentLoopBody?
    get() = StudioLoop.made?.takeIf { StudioLoop.switchOn && StudioLoop.on(this) }?.let { MomentLoopBody(bounce = it.bounce) }

/** Making a loop, and the one made. */
@HiltViewModel
class StudioLoopViewModel
    @Inject
    constructor(
        @ApplicationContext private val context: Context,
    ) : ViewModel() {
        /**
         * The composer shows the Studio: the composer's own switch ([MomentsStudioGateViewModel.studio]), which a re-read
         * of the server's switch never changes while the composer is open; only a refusal of one of the Studio's requests
         * takes it back to today's Post screen. Set by the Studio's screen ([StudioLoopKeeper]).
         */
        private val studio = MutableStateFlow(false)

        private val _made = MutableStateFlow<StudioLoopMade?>(null)
        val made: StateFlow<StudioLoopMade?> = _made.asStateFlow()

        private val _making = MutableStateFlow(false)
        val making: StateFlow<Boolean> = _making.asStateFlow()

        private val _failed = MutableStateFlow(false)
        val failed: StateFlow<Boolean> = _failed.asStateFlow()

        private var job: Job? = null
        private var following = false

        /** The composer shows the Studio ([on]), or today's Post screen took the Moment from it. */
        fun setStudio(on: Boolean) {
            studio.value = on
            StudioLoop.switchOn = on
        }

        /**
         * What a loop is made from: what the one on the sheet was made from while it is on, else the video on the sheet, else
         * [clip], a motion photo's clip, while nothing is on that photo yet ([motionLoopFits]).
         */
        fun sourceOf(
            state: MomentsComposeUiState,
            clip: MomentMotionClip? = null,
        ): StudioLoopSource? {
            val loop = _made.value
            return when (val media = state.media) {
                is MomentMediaFile.Video ->
                    if (loop != null && media.file == loop.file) loop.source else StudioLoopSource(media.file, media.durationMs)
                is MomentMediaFile.Photo ->
                    clip?.takeIf { state.motionLoopFits }?.let { StudioLoopSource(it.file, it.durationMs, motion = true) }
                null -> null
            }
        }

        /**
         * Follows the sheet. Once the video on it is neither the loop nor the video it was made from (it posted, the next one
         * picked took the sheet, or a retake), the video kept to put back goes; the loop's file then belongs to today's Post
         * (it uploads, or today's screens let it go as any video they had). And once today's Post screen has taken the Moment
         * from the Studio (the switch is off for the person), the video goes back as it was, with its sound, as soon as no
         * tool is open: today's Post never sends a loop.
         */
        fun follow(compose: MomentsComposeViewModel) {
            if (following) return
            following = true
            viewModelScope.launch {
                combine(compose.state, studio) { now, on -> now to on }.collect { (now, on) ->
                    val loop = _made.value ?: return@collect
                    val file = now.media?.file
                    val free = !now.posting && !now.done && now.marking == null
                    when {
                        file != loop.file && file != loop.original.file -> forget(deleteOriginal = true)
                        !on && file == loop.file && free -> takeOff(compose)
                    }
                }
            }
        }

        /** Makes the loop and puts it in the video's place, keeping the marks and the Studio's other tools. */
        fun make(
            compose: MomentsComposeViewModel,
            source: StudioLoopSource,
            startMs: Long,
            lengthMs: Long,
            bounce: Boolean,
        ) {
            val state = compose.state.value
            val shown = state.media ?: return
            if (state.posting || _making.value) return
            job?.cancel()
            _making.value = true
            _failed.value = false
            job =
                viewModelScope.launch {
                    val before = _made.value
                    // A motion photo's clip goes when the photo leaves the sheet: the loop keeps a copy to make it again.
                    val from = if (source.motion && before?.source != source) copyOf(source) else source
                    val owned = from !== source
                    val file = from?.let { madeFrom(it, startMs, lengthMs, bounce, dropOnStop = owned) }
                    _making.value = false
                    // The person moved on while it was made (another picture, a retake, Post): it isn't wanted.
                    val now = compose.state.value
                    val wanted = !now.posting && now.media == shown
                    if (file == null || from == null || !wanted) {
                        withContext(Dispatchers.IO) {
                            file?.file?.delete()
                            if (owned) from?.file?.delete()
                        }
                        if (file == null) _failed.value = true
                        return@launch
                    }
                    val next =
                        StudioLoopMade(
                            before?.original ?: shown,
                            if (before == null) compose.state.value.trim else before.originalTrim,
                            from,
                            file.file,
                            file.durationMs,
                            startMs,
                            lengthMs,
                            bounce,
                        )
                    if (!takes(compose, shown, next)) {
                        // The sheet didn't take it (a tool was open): as it was before.
                        set(before)
                        file.file.delete()
                        if (owned) from.file.delete()
                        _failed.value = true
                        return@launch
                    }
                    before?.file?.takeIf { it != file.file }?.delete()
                }
        }

        /** The loop's file, or null when it couldn't be made (said in the sheet). */
        @Suppress("TooGenericExceptionCaught") // Whatever stops the loop being made, what the sheet shows stays as it was and it says so.
        private suspend fun madeFrom(
            source: StudioLoopSource,
            startMs: Long,
            lengthMs: Long,
            bounce: Boolean,
            dropOnStop: Boolean,
        ): app.pantopus.android.data.moments.MomentLoopFile? =
            try {
                // A loop that is never written (a stuck encoder) says it couldn't be made instead of waiting.
                withTimeoutOrNull(LONGEST_MAKE_MS) { MomentLoopMaker.make(context, source.file, startMs, lengthMs, bounce) }
            } catch (cancelled: CancellationException) {
                _making.value = false
                if (dropOnStop) source.file.delete()
                throw cancelled
            } catch (failure: Exception) {
                timber.log.Timber.tag("Moments").w(failure, "couldn't make the loop")
                null
            }

        /** [next] takes the sheet's place: the video's, or (Make it a loop) the photo's. False when the sheet didn't take it. */
        private fun takes(
            compose: MomentsComposeViewModel,
            shown: MomentMediaFile,
            next: StudioLoopMade,
        ): Boolean {
            set(next)
            // A file made here at about 720p H.264 uploads as it is when nothing is drawn on it.
            val video = MomentMediaFile.Video(next.file, next.durationMs, recordedHere = true)
            if (shown is MomentMediaFile.Photo) compose.useStudioLoopKind(video) else compose.useStudioVideo(video, trim = null)
            return (compose.state.value.media as? MomentMediaFile.Video)?.file == next.file
        }

        /** A copy of a motion photo's clip that stays while the loop made from it is on. */
        private suspend fun copyOf(source: StudioLoopSource): StudioLoopSource? =
            withContext(Dispatchers.IO) {
                runCatching {
                    val copy = MomentMedia.newFile(context, "mp4")
                    source.file.copyTo(copy, overwrite = true)
                    source.copy(file = copy)
                }.getOrNull()
            }

        /** "Take the loop off": the video as it was, with its sound. */
        fun takeOff(compose: MomentsComposeViewModel) {
            val loop = _made.value ?: return
            job?.cancel()
            _making.value = false
            _failed.value = false
            val media = compose.state.value.media as? MomentMediaFile.Video
            if (media?.file != loop.file) return forget(deleteOriginal = false)
            when (val original = loop.original) {
                // "Make it a loop": the motion photo as it came, "Keep the motion" with it again.
                is MomentMediaFile.Photo -> compose.useStudioLoopKind(original)
                is MomentMediaFile.Video -> {
                    // Taking the loop off in Studio restores its trim. Today's composer gets the whole original video.
                    compose.useStudioVideo(original, trim = loop.originalTrim.takeIf { studio.value })
                }
            }
            if (compose.state.value.media?.file == loop.original.file) {
                set(null)
                loop.file.delete()
                if (loop.source.file != loop.original.file) loop.source.file.delete()
            }
        }

        private fun set(next: StudioLoopMade?) {
            _made.value = next
            StudioLoop.made = next
        }

        private fun forget(deleteOriginal: Boolean) {
            val loop = _made.value ?: return
            set(null)
            viewModelScope.launch(Dispatchers.IO) {
                if (deleteOriginal) loop.original.file.delete()
                if (loop.source.file != loop.original.file) loop.source.file.delete()
            }
        }

        override fun onCleared() {
            job?.cancel()
            // Posted with the loop, or the composer closed: the video kept to put back isn't needed (today's composer
            // lets go of the one on the sheet as it does any video).
            _made.value?.let { loop ->
                runCatching { loop.original.file.delete() }
                runCatching { loop.source.file.delete() }
            }
            if (StudioLoop.made === _made.value) StudioLoop.made = null
            _made.value = null
            super.onCleared()
        }
    }

/**
 * Loop on the Studio's rail, for a video ([media]) while the switch is on: "Loop", or "Loop on" with one made. It opens
 * the Loop sheet. It also puts the video back as it was when the Studio gives way to today's Post screen.
 */
@Composable
fun MomentsStudioLoopTool(
    media: MomentMediaFile.Video,
    enabled: Boolean,
    compose: MomentsComposeViewModel = hiltViewModel(),
    loop: StudioLoopViewModel = hiltViewModel(),
    gate: MomentsStudioGateViewModel = hiltViewModel(),
) {
    val on by gate.studio.collectAsStateWithLifecycle()
    val made by loop.made.collectAsStateWithLifecycle()
    var open by rememberSaveable { mutableStateOf(false) }
    StudioLoopKeeper(compose, loop, gate)
    if (!on) return
    val isOn = made?.file == media.file
    RailTool(
        label = if (isOn) "Loop on" else "Loop",
        spoken = if (isOn) "Loop on: this part plays over and over. Opens it" else "Loop: a short part that plays over and over",
        enabled = enabled,
        tag = "loop",
        onClick = { open = true },
    ) {
        PantopusIconImage(icon = PantopusIcon.ArrowsRepeat, contentDescription = null, size = 20.dp, strokeWidth = 2.2f, tint = Color.White)
    }
    if (open) StudioLoopSheet(compose, loop, onDone = { open = false })
}

/** A motion photo with nothing on it yet may become a loop ("Make it a loop", PHASE-5 C): its clip is the loop's video. */
internal val MomentsComposeUiState.motionLoopFits: Boolean
    get() =
        media is MomentMediaFile.Photo && studioPair == null && marks.isEmpty && placement == null &&
            stamps.isEmpty() && dots.isEmpty() && items.isEmpty()

/**
 * "Make it a loop" (PHASE-5 C, CONTRACT 10b's last line), beside "Keep the motion" while the switch is on: a motion photo
 * with nothing on it yet becomes a loop made from its clip, posted as a video Moment with `loop` instead of a photo with
 * `motion`. Taking the loop off (the rail's "Loop on") puts the photo back as it came.
 */
@Composable
internal fun StudioMotionLoopRow(
    state: MomentsComposeUiState,
    modifier: Modifier = Modifier.padding(start = Spacing.s4, bottom = Spacing.s3),
    compose: MomentsComposeViewModel = hiltViewModel(),
    loop: StudioLoopViewModel = hiltViewModel(),
    motion: StudioMotionViewModel = hiltViewModel(),
    gate: MomentsStudioGateViewModel = hiltViewModel(),
) {
    val on by gate.studio.collectAsStateWithLifecycle()
    val clip by motion.clip.collectAsStateWithLifecycle()
    var open by rememberSaveable { mutableStateOf(false) }
    StudioLoopKeeper(compose, loop, gate)
    // Open while the loop is made: the sheet stays (with the loop playing) when the photo gives way to its loop.
    if (open) StudioLoopSheet(compose, loop, onDone = { open = false }, clip = clip)
    val offered = on && state.motionLoopFits && (clip?.durationMs ?: 0L) >= MomentLoopMaker.SHORTEST_MS
    if (!offered) return
    val words = "Make it a loop"
    Row(
        modifier =
            modifier
                .height(34.dp)
                .clip(RoundedCornerShape(17.dp))
                .background(PantopusColors.momentCaptionPill)
                .border(1.dp, PantopusColors.studioChipOutline, RoundedCornerShape(17.dp))
                .clickable(enabled = !state.posting, role = Role.Button) { open = true }
                .padding(horizontal = Spacing.s3)
                .testTag("moments.studio.motion.loop")
                .clearAndSetSemantics {
                    contentDescription = "$words: your moving photo plays over and over, without sound"
                    role = Role.Button
                },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        PantopusIconImage(icon = PantopusIcon.ArrowsRepeat, contentDescription = null, size = 16.dp, tint = Color.White)
        Text(text = words, color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
    }
}

/**
 * What every way into Loop keeps: the loop follows the sheet ([StudioLoopViewModel.follow]) and the composer's own switch.
 * When the Studio leaves the screen, the switch is read as it is then: a turn of the phone keeps the loop; today's Post
 * screen taking the Moment (a refusal: the switch is off for the person) puts the video back as it was, with its sound.
 */
@Composable
private fun StudioLoopKeeper(
    compose: MomentsComposeViewModel,
    loop: StudioLoopViewModel,
    gate: MomentsStudioGateViewModel,
) {
    val on by gate.studio.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { loop.follow(compose) }
    LaunchedEffect(on) { loop.setStudio(on) }
    DisposableEffect(loop) { onDispose { loop.setStudio(gate.studio.value) } }
}

/** The Studio's Loop sheet: where the part starts, how long it lasts, Bounce, making it, and the loop as made. */
@kotlin.OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun StudioLoopSheet(
    compose: MomentsComposeViewModel,
    loop: StudioLoopViewModel,
    onDone: () -> Unit,
    /** A motion photo's clip, for "Make it a loop" (PHASE-5 C); null for a video. */
    clip: MomentMotionClip? = null,
) {
    val state by compose.state.collectAsStateWithLifecycle()
    val made by loop.made.collectAsStateWithLifecycle()
    val making by loop.making.collectAsStateWithLifecycle()
    val failed by loop.failed.collectAsStateWithLifecycle()
    val source = loop.sourceOf(state, clip)
    val seconds = source?.durationMs ?: 0L
    val fits =
        source != null && seconds >= MomentLoopMaker.SHORTEST_MS && (source.motion || MomentMedia.parts(seconds, state.limits).size == 1)
    val loopOn = made?.takeIf { it.file == (state.media as? MomentMediaFile.Video)?.file }
    ModalBottomSheet(
        onDismissRequest = onDone,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        // Opaque (as the kind sheet, #5329): the Studio's caption and bar never show through the sheet.
        containerColor = PantopusColors.studioBar.copy(alpha = 1f),
    ) {
        Column(
            modifier =
                Modifier
                    .keepsSheetStill()
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .navigationBarsPadding()
                    .padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s5)
                    .testTag("moments.studio.loop"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Text("Loop", color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.Bold, modifier = Modifier.semantics { heading() })
            Text(
                if (source?.motion == true) MOTION_WORDS else VIDEO_WORDS,
                color = PantopusColors.studioPillSecondary,
                fontSize = 12.sp,
            )
            when {
                source == null -> Unit
                !fits ->
                    Text(
                        "A loop is one short video. Choose a video up to ${state.limits.spoken(state.limits.videoMs)} to loop it.",
                        color = Color.White,
                        fontSize = 13.sp,
                    )
                else ->
                    LoopControls(
                        source = source.file,
                        seconds = seconds,
                        loopOn = loopOn,
                        making = making,
                        onMake = { start, length, bounce -> loop.make(compose, source, start, length, bounce) },
                        onOff = { loop.takeOff(compose) },
                        onDone = onDone,
                    )
            }
            if (failed) {
                Text(
                    "Couldn't make the loop from this video. Try another part.",
                    color = PantopusColors.warmAmberBorder,
                    fontSize = 12.sp,
                    modifier = Modifier.testTag("moments.studio.loop.failed"),
                )
            }
        }
    }
}

/** Where the part starts, how long it lasts, Bounce, and making it; the loop that's on plays above them. */
@Composable
private fun LoopControls(
    source: File,
    seconds: Long,
    loopOn: StudioLoopMade?,
    making: Boolean,
    onMake: (startMs: Long, lengthMs: Long, bounce: Boolean) -> Unit,
    onOff: () -> Unit,
    onDone: () -> Unit,
) {
    // Opening it again shows the loop that's on; the first time, the first three seconds (or all of a shorter video).
    var start by remember(source) { mutableFloatStateOf((loopOn?.startMs ?: 0L).toFloat()) }
    var length by remember(source) { mutableFloatStateOf((loopOn?.lengthMs ?: minOf(FIRST_MS, seconds)).toFloat()) }
    var bounce by remember(source) { mutableStateOf(loopOn?.bounce ?: false) }
    val shortest = MomentLoopMaker.SHORTEST_MS.toFloat()
    val most = if (bounce) MomentLoopMaker.LONGEST_BOUNCE_MS else MomentLoopMaker.LONGEST_MS
    val longest = minOf(most.toFloat(), maxOf(seconds - start, shortest))
    LaunchedEffect(bounce, start, longest) { if (length > longest) length = longest }
    loopOn?.let { LoopPreview(it.file) }
    LoopSlider(
        title = "Starts at",
        value = start,
        range = 0f..maxOf(seconds - MomentLoopMaker.SHORTEST_MS, 0L).toFloat().coerceAtLeast(STEP_MS),
        enabled = !making,
        tag = "moments.studio.loop.start",
    ) { start = it }
    LoopSlider(
        title = "Lasts",
        value = length.coerceIn(shortest, longest),
        range = shortest..maxOf(longest, shortest + STEP_MS),
        enabled = !making,
        tag = "moments.studio.loop.length",
    ) { length = it }
    BounceRow(bounce, enabled = !making) { bounce = it }
    LoopActions(
        making = making,
        loopOn = loopOn != null,
        onMake = { onMake(start.toLong(), minOf(length, longest).toLong(), bounce) },
        onOff = onOff,
        onDone = onDone,
    )
}

/** The loop as made, playing over and over without sound, so the author sees it move (the Studio shows a video's still). */
@OptIn(UnstableApi::class)
@Composable
private fun LoopPreview(file: File) {
    val context = LocalContext.current
    val player =
        remember(file) {
            ExoPlayer.Builder(context).build().apply {
                volume = 0f
                repeatMode = Player.REPEAT_MODE_ONE
                setMediaItem(MediaItem.fromUri(android.net.Uri.fromFile(file)))
                prepare()
                playWhenReady = true
            }
        }
    DisposableEffect(player) { onDispose { player.release() } }
    Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        AndroidView(
            factory = { viewContext ->
                PlayerView(viewContext).apply {
                    useController = false
                    resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                    setShutterBackgroundColor(android.graphics.Color.TRANSPARENT)
                }
            },
            update = { view -> view.player = player },
            modifier =
                Modifier
                    .width(PREVIEW_WIDTH.dp)
                    .height(PREVIEW_HEIGHT.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(Color.Black)
                    .testTag("moments.studio.loop.preview")
                    .semantics { contentDescription = "Your loop, playing over and over without sound" },
        )
    }
}

@Composable
private fun LoopSlider(
    title: String,
    value: Float,
    range: ClosedFloatingPointRange<Float>,
    enabled: Boolean,
    tag: String,
    onChange: (Float) -> Unit,
) {
    val shown = String.format(Locale.US, "%.1f s", value / MS_PER_SECOND)
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(title, color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
            Text(shown, color = PantopusColors.studioPillSecondary, fontSize = 14.sp)
        }
        Slider(
            value = value.coerceIn(range.start, range.endInclusive),
            onValueChange = { onChange((it / STEP_MS).toInt() * STEP_MS) },
            valueRange = range,
            enabled = enabled,
            colors =
                SliderDefaults.colors(
                    thumbColor = Color.White,
                    activeTrackColor = PantopusColors.primary500,
                    inactiveTrackColor = PantopusColors.studioPillFill,
                ),
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 44.dp)
                    .testTag(tag)
                    .semantics {
                        contentDescription = title
                        stateDescription = String.format(Locale.US, "%.1f seconds", value / MS_PER_SECOND)
                    },
        )
    }
}

@Composable
private fun BounceRow(
    bounce: Boolean,
    enabled: Boolean,
    onBounce: (Boolean) -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 52.dp)
                .clickable(enabled = enabled, role = Role.Switch) { onBounce(!bounce) }
                .testTag("moments.studio.loop.bounce")
                .clearAndSetSemantics {
                    contentDescription = "Bounce: forward, then back. Up to three seconds each way."
                    role = Role.Switch
                    toggleableState = ToggleableState(bounce)
                },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text("Bounce", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Medium)
            Text("Forward, then back. Up to three seconds each way.", color = PantopusColors.studioPillSecondary, fontSize = 12.sp)
        }
        Switch(
            checked = bounce,
            onCheckedChange = null,
            enabled = enabled,
            colors =
                SwitchDefaults.colors(
                    checkedTrackColor = PantopusColors.primary600,
                    uncheckedTrackColor = PantopusColors.studioPillFill,
                    uncheckedBorderColor = PantopusColors.studioChipOutline,
                    uncheckedThumbColor = Color.White,
                ),
        )
    }
}

@Composable
private fun LoopActions(
    making: Boolean,
    loopOn: Boolean,
    onMake: () -> Unit,
    onOff: () -> Unit,
    onDone: () -> Unit,
) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        LoopButton(
            words =
                when {
                    making -> "Making the loop…"
                    loopOn -> "Make it again"
                    else -> "Make the loop"
                },
            filled = true,
            enabled = !making,
            tag = "moments.studio.loop.make",
            onClick = onMake,
        )
        if (loopOn) LoopButton("Take the loop off", filled = false, enabled = !making, tag = "moments.studio.loop.off", onClick = onOff)
        Box(modifier = Modifier.weight(1f))
        if (loopOn) LoopButton("Done", filled = false, enabled = !making, tag = "moments.studio.loop.done", onClick = onDone)
    }
}

@Composable
private fun LoopButton(
    words: String,
    filled: Boolean,
    enabled: Boolean,
    tag: String,
    onClick: () -> Unit,
) {
    Text(
        text = words,
        color = Color.White,
        fontSize = 13.sp,
        fontWeight = FontWeight.SemiBold,
        modifier =
            Modifier
                .heightIn(min = 44.dp)
                .alpha(if (enabled) 1f else DIMMED)
                .clip(RoundedCornerShape(22.dp))
                .background(if (filled) PantopusColors.primary600 else PantopusColors.studioPillFill)
                .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                .padding(horizontal = 14.dp, vertical = 12.dp)
                .testTag(tag)
                .semantics { role = Role.Button },
    )
}

private const val VIDEO_WORDS = "This part plays over and over, without sound. Anyone whose app doesn't loop yet sees it play once."
private const val MOTION_WORDS =
    "Your moving photo becomes a short video that plays over and over, without sound. Anyone whose app doesn't loop yet " +
        "sees it play once. Taking the loop off puts the photo back as it came."
private const val FIRST_MS = 3_000L
private const val LONGEST_MAKE_MS = 120_000L
private const val STEP_MS = 100f
private const val MS_PER_SECOND = 1_000f
private const val PREVIEW_WIDTH = 120
private const val PREVIEW_HEIGHT = 200
private const val DIMMED = 0.5f
