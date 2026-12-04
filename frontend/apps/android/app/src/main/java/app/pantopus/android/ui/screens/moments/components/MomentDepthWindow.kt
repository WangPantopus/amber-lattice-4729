@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.moments.components

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.PowerManager
import android.provider.Settings
import android.view.Choreographer
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import app.pantopus.android.data.api.models.moments.MomentDto
import app.pantopus.android.data.api.models.moments.beforeAfter
import app.pantopus.android.ui.screens.moments.compose.marks.MomentStandIn
import timber.log.Timber
import kotlin.math.abs
import kotlin.math.asin
import kotlin.math.atan2
import kotlin.math.sqrt

/*
 * "Pulse, reinvented" phase 4, depth windows on Android (PHASE-4 piece 8; the iPhone's `MomentDepthWindow.swift`, #5187):
 * on a photo Moment in the viewer, tilting the phone looks a little around it. The photo sits at the back, the author's
 * stamps, items, dots and pins in front of it, so words and notes float at their own depth. At full tilt the planes move
 * -5 dp and +10 dp; the photo is drawn 2.5% larger, so its edges never show. The picture itself is never changed.
 *
 * Only what the phone has: the gravity sensor (no permission), read only while a depth photo is on screen, measured from how
 * the phone was held when the photo appeared (18 degrees moves the planes all the way, lightly smoothed). No request, no
 * field, nothing stored. Its own frame meter goes flat for the rest of the run when frames come slow. Flat with "Remove
 * animations", in Battery Saver and on a before-and-after. With the switch off ([on] false) none of it is built.
 */

/** How far each plane moves at full tilt. */
enum class MomentDepthPlane(
    val atFull: Dp,
) {
    /** The photo, at the back. */
    Photo((-5).dp),

    /** The author's stamps, items, dots and pins, in front. */
    Notes(10.dp),
}

/** The tilt now, each axis from -1 to 1 (right and down positive); read in the draw phase only. */
@Stable
class MomentDepth internal constructor(
    val tilt: State<Offset>,
)

/** The depth window the viewer's layers are in, or null where depth is off. */
val LocalMomentDepth = staticCompositionLocalOf<MomentDepth?> { null }

/**
 * The viewer's photo in a depth window: [content] (the photo and its layers) moves as the photo plane, and each layer
 * that marks itself with [momentDepth] moves by its own plane's difference on top. [clip]: what moves stays inside this box
 * (a whole picture's frame, so its backdrop and the frame's box never move).
 */
@Composable
fun MomentDepthWindow(
    moment: MomentDto,
    on: Boolean,
    clip: Boolean = false,
    content: @Composable () -> Unit,
) {
    val context = LocalContext.current
    // Decided once per photo: from here on the picture keeps this one call site, so nothing under it is ever rebuilt.
    val wanted =
        remember(moment.id, on) {
            on && moment.kind == "photo" && moment.beforeAfter == null && !stillByChoice(context)
        }
    if (!wanted) {
        content()
        return
    }
    // Going flat (slow frames) only stills the layers and stops the reading; the stage, a motion clip and an open poll,
    // dot or fog keep their state (STUDIO-AND-20, #5335).
    var flat by remember(moment.id) { mutableStateOf(false) }
    val tilt = rememberTilt(context, moment.id, active = !flat)
    rememberFrameMeter(moment.id, active = !flat) { flat = true }
    val depth = remember(tilt) { MomentDepth(tilt) }
    CompositionLocalProvider(LocalMomentDepth provides depth) {
        Box(
            modifier =
                Modifier
                    .fillMaxSize()
                    .then(if (clip) Modifier.clipToBounds() else Modifier)
                    .graphicsLayer {
                        // Flat: the identity (the tilt is read as zero there too, so the notes sit on the photo).
                        val t = tilt.value
                        val reach = MomentDepthPlane.Photo.atFull.toPx()
                        val scale = if (flat) 1f else PHOTO_SCALE
                        translationX = t.x * reach
                        translationY = t.y * reach
                        scaleX = scale
                        scaleY = scale
                    }.testTag("moments.viewer.depth"),
        ) {
            content()
        }
    }
}

/** Moves a layer to [plane]'s depth inside a depth window; nothing outside one. */
fun Modifier.momentDepth(plane: MomentDepthPlane): Modifier =
    composed {
        val depth = LocalMomentDepth.current ?: return@composed this
        this.graphicsLayer {
            val t = depth.tilt.value
            // The window already moved everything with the photo: a layer adds its plane's difference.
            val reach = (plane.atFull - MomentDepthPlane.Photo.atFull).toPx()
            translationX = t.x * reach
            translationY = t.y * reach
        }
    }

/** "Remove animations" or Battery Saver: depth stays flat. */
private fun stillByChoice(context: Context): Boolean {
    val animations = Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f)
    val power = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
    return animations == 0f || power?.isPowerSaveMode == true
}

/** The phone's tilt from how it was held when [key] appeared, read only while composed. */
@Composable
private fun rememberTilt(
    context: Context,
    key: String,
    active: Boolean,
): State<Offset> {
    val tilt = remember(key) { mutableStateOf(Offset.Zero) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(key, lifecycle, active) {
        if (!active) {
            // Flat: nothing is read, and the planes sit where the photo is.
            tilt.value = Offset.Zero
            return@DisposableEffect onDispose {}
        }
        val sensors = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
        val sensor = sensors?.getDefaultSensor(Sensor.TYPE_GRAVITY) ?: sensors?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        val reader = if (sensors != null && sensor != null) sensors to sensor else null
        var start: Offset? = null
        var smooth = Offset.Zero
        val listener =
            object : SensorEventListener {
                override fun onSensorChanged(event: SensorEvent) {
                    val (x, y, z) = event.values
                    val length = sqrt(x * x + y * y + z * z)
                    if (length < MIN_GRAVITY) return
                    // Degrees the phone leans sideways (its x axis against level) and toward-away (turned about its x
                    // axis), from the gravity it feels: steady however it is held, upright or flat.
                    val roll = Math.toDegrees(asin((-x / length).coerceIn(-1f, 1f).toDouble())).toFloat()
                    val pitch = Math.toDegrees(atan2(z, y).toDouble()).toFloat()
                    val now = Offset(roll, pitch)
                    val held = start ?: now.also { start = it }
                    val lean = (now - held) / FULL_TILT_DEGREES
                    val target = Offset(lean.x.coerceIn(-1f, 1f), lean.y.coerceIn(-1f, 1f))
                    smooth += (target - smooth) * SMOOTHING
                    if (abs(smooth.x - tilt.value.x) > STEP || abs(smooth.y - tilt.value.y) > STEP) tilt.value = smooth
                }

                override fun onAccuracyChanged(
                    sensor: Sensor?,
                    accuracy: Int,
                ) = Unit
            }
        // Read only while the app is in front: stopped in the background, started again (from a new hold) on return.
        val watch =
            LifecycleEventObserver { _, event ->
                when (event) {
                    Lifecycle.Event.ON_RESUME -> {
                        start = null
                        reader?.let { (manager, wanted) -> manager.registerListener(listener, wanted, SensorManager.SENSOR_DELAY_GAME) }
                    }
                    Lifecycle.Event.ON_PAUSE -> sensors?.unregisterListener(listener)
                    else -> Unit
                }
            }
        lifecycle.addObserver(watch)
        onDispose {
            lifecycle.removeObserver(watch)
            sensors?.unregisterListener(listener)
        }
    }
    return tilt
}

/**
 * Times every frame while depth shows and logs a report every 1.5 s (tag `depthWindows`, on the phone only). From the
 * second report on, a mean over 1.35 frames or more than a quarter of frames over half a frame late calls [onSlow].
 */
@Composable
private fun rememberFrameMeter(
    key: String,
    active: Boolean,
    onSlow: () -> Unit,
) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(key, lifecycle, active) {
        if (!active) return@DisposableEffect onDispose {}
        @Suppress("DEPRECATION")
        val rate = (context.getSystemService(Context.WINDOW_SERVICE) as? android.view.WindowManager)?.defaultDisplay?.refreshRate ?: 60f
        val frameNs = (1_000_000_000L / rate.coerceAtLeast(1f)).toLong()
        val choreographer = Choreographer.getInstance()
        var last = 0L
        var windowStart = 0L
        var reports = 0
        val gaps = ArrayList<Long>(256)
        var running = true
        val callback =
            object : Choreographer.FrameCallback {
                override fun doFrame(now: Long) {
                    if (!running) return
                    if (last != 0L) gaps += now - last
                    if (windowStart == 0L) windowStart = now
                    last = now
                    if (now - windowStart >= REPORT_NS && gaps.isNotEmpty()) {
                        val (mean, late) = frameReport(gaps, frameNs, reports + 1)
                        reports += 1
                        val slow = reports > 1 && (mean > frameNs * SLOW_MEAN || late > SLOW_LATE)
                        if (slow && MomentStandIn.active) {
                            // A debug build on an emulator only (as the Studio's subject stand-in): an emulator draws at about
                            // 30 ms a frame however calm the Mac is, so the rule is logged and depth kept on to be seen.
                            Timber.tag(TAG).d("slow (emulator stand-in: kept on to be seen)")
                        } else if (slow) {
                            Timber.tag(TAG).d("slow: flat for the rest of this run")
                            running = false
                            onSlow()
                            return
                        }
                        gaps.clear()
                        windowStart = now
                    }
                    choreographer.postFrameCallback(this)
                }
            }
        // Timed only while the app is in front; a return starts a fresh first report (never judged).
        val watch =
            LifecycleEventObserver { _, event ->
                when (event) {
                    Lifecycle.Event.ON_RESUME ->
                        if (!running) {
                            running = true
                            last = 0L
                            windowStart = 0L
                            reports = 0
                            gaps.clear()
                            choreographer.postFrameCallback(callback)
                        }
                    Lifecycle.Event.ON_PAUSE -> {
                        running = false
                        choreographer.removeFrameCallback(callback)
                    }
                    else -> Unit
                }
            }
        running = false
        lifecycle.addObserver(watch)
        onDispose {
            lifecycle.removeObserver(watch)
            running = false
            choreographer.removeFrameCallback(callback)
        }
    }
}

/** Logs one report of [gaps] (ns between frames) against a [frameNs] frame; answers the mean gap and the late share. */
private fun frameReport(
    gaps: List<Long>,
    frameNs: Long,
    number: Int,
): Pair<Double, Float> {
    val mean = gaps.average()
    val late = gaps.count { it > frameNs * 3 / 2 }.toFloat() / gaps.size
    val sorted = gaps.sorted()
    val slowest = sorted[(sorted.size * 95 / 100).coerceAtMost(sorted.size - 1)]
    Timber.tag(TAG).d(
        "frames=${gaps.size} mean=${"%.1f".format(mean / 1e6)}ms p95=${"%.1f".format(slowest / 1e6)}ms " +
            "late=${(late * 100).toInt()}% frame=${"%.1f".format(frameNs / 1e6)}ms report=$number",
    )
    return mean to late
}

private const val TAG = "depthWindows"
private const val PHOTO_SCALE = 1.025f
private const val FULL_TILT_DEGREES = 18f
private const val SMOOTHING = 0.25f
private const val STEP = 0.002f
private const val MIN_GRAVITY = 1f
private const val REPORT_NS = 1_500_000_000L
private const val SLOW_MEAN = 1.35
private const val SLOW_LATE = 0.25f
