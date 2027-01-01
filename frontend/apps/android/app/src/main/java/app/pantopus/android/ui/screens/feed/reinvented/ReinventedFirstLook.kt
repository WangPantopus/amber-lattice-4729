@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.feed.reinvented

import android.graphics.RectF
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.reinvented.ReinventedNearestResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.pulse.ReinventedBox
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.rememberReduceMotion
import com.google.android.gms.maps.CameraUpdate
import com.google.android.gms.maps.CameraUpdateFactory
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.LatLng
import com.google.android.gms.maps.model.LatLngBounds
import com.google.maps.android.compose.CameraMoveStartedReason
import com.google.maps.android.compose.CameraPositionState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.log2
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.tan

/*
 * The wider first look (the founder, 2026-11-29; the web's in `ReinventedPulse.tsx`). Only Around me's first view of this
 * visit: when the following list's first page and the map's own answer for the view the map settled on are both empty, the
 * server is asked once where the nearest things are (`GET /api/reinvented/nearest`, within 25 miles, else 100, with the
 * map's time and filters). With a box the map flies there and a note says "Nothing nearby yet. Showing the closest posts,
 * about 30 miles away." for about 4 seconds; with nothing within 100 miles (and no filters on) it stays and says "No posts
 * here yet. Be the first." for about 3. Any move of the person's before the answer (a hand on the map, a search, another
 * reach, My place, a pin or a row flown to, My Atlas, the sheet at full) drops it. The note is announced politely, fades
 * only without reduced motion, and sits under the top line, clear of the rail.
 */

/** The note over the map: its words and how long it stays. */
data class ReinventedLookNote(
    val text: String,
    val ms: Long,
)

@Stable
class ReinventedFirstLook(
    private val scope: CoroutineScope,
    private val read: suspend () -> NetworkResult<ReinventedNearestResponse>,
    /** Filters (or a When other than Live and All time) are on: their own empty words say it, so no "Be the first." */
    private val filtered: () -> Boolean,
    /** Server widened time (`week` or `all`) from a quiet Live view before flying farther away. */
    private val onTime: (String) -> Unit = {},
) {
    private enum class Stage { Waiting, Asked, Done }

    private var stage = Stage.Waiting

    /** Counts the person's moves; an answer asked before one of them is dropped. */
    private var moves = 0

    private val _note = MutableStateFlow<ReinventedLookNote?>(null)
    val note: StateFlow<ReinventedLookNote?> = _note.asStateFlow()

    private val _fly = MutableSharedFlow<ReinventedBox>(extraBufferCapacity = 1)

    /** Where the map flies: the nearest group's box. */
    val fly: SharedFlow<ReinventedBox> = _fly.asSharedFlow()

    /** The person moved (or left Around me's following list): nothing is asked any more, and an answer out is dropped. */
    fun moved() {
        moves += 1
        if (stage == Stage.Waiting) stage = Stage.Done
    }

    /** The opening view's two first answers are in: with both empty the nearest is asked, once. */
    fun settled(
        listEmpty: Boolean,
        mapEmpty: Boolean,
    ) {
        if (stage != Stage.Waiting) return
        if (!listEmpty || !mapEmpty) {
            stage = Stage.Done
            return
        }
        stage = Stage.Asked
        val asked = moves
        scope.launch {
            val answer = read()
            stage = Stage.Done
            // An older server (404) or a failed read: the map stays where it opened, as before.
            val found = (answer as? NetworkResult.Success)?.data ?: return@launch
            // Pulse is off the screen (nothing to fly the map): the answer is dropped whole. Its fly was lost and its note
            // and widened time stayed, saying "Showing the closest posts" over a map that had not moved.
            if (moves != asked || _fly.subscriptionCount.value == 0) return@launch
            val box = found.box
            if (box != null) {
                found.time?.let(onTime)
                _fly.tryEmit(ReinventedBox(box.south, box.west, box.north, box.east))
                val away = lookDistance(found.miles ?: 0)
                val line =
                    when (found.time) {
                        "week" -> "Quiet in the last 24h. Showing posts from this week, $away."
                        "all" -> "Quiet right now. Showing earlier posts, $away."
                        else -> "Nothing nearby yet. Showing the closest posts, $away."
                    }
                _note.value = ReinventedLookNote(line, FOUND_MS)
            } else if (!filtered()) {
                _note.value = ReinventedLookNote("No posts here yet. Be the first.", NONE_MS)
            }
        }
    }

    /** The note's time is over. */
    fun noteDone() {
        _note.value = null
    }

    private companion object {
        const val FOUND_MS = 4_000L
        const val NONE_MS = 3_000L
    }
}

/**
 * Feeds the first look what the screen knows: the person's moves (a hand on the map is a camera move started by a
 * gesture), and the opening view's two answers once the camera rests with the following list's first page read inside
 * the map's own answered box. Flies the map when the answer has a box, into the part the sheet and the top line leave open.
 */
@Composable
internal fun ReinventedFirstLookHooks(
    look: ReinventedFirstLook,
    camera: CameraPositionState,
    following: Boolean,
    follow: ReinventedFollowState,
    map: ReinventedMapState,
    /** The map leaves for the closest posts. */
    onTakeOff: () -> Unit,
    open: () -> RectF?,
) {
    LaunchedEffect(look, camera) {
        snapshotFlow { camera.isMoving && camera.cameraMoveStartedReason == CameraMoveStartedReason.GESTURE }
            .filter { it }
            .collect { look.moved() }
    }
    // Away from Around me's following list (Close circle, Explore, My Atlas, the sheet at full): not this visit's look. A Pulse
    // that opened with its list open has not left it: with nothing near it comes down, and its opening view gets its look
    // (2026-12-22, `OpensSmallWithNothingNear`).
    var followed by remember { mutableStateOf(false) }
    LaunchedEffect(following) {
        if (followed && !following) look.moved()
        followed = following
    }
    val box = follow.box
    val answered = map.answered
    val ready =
        following && box != null && answered != null && !follow.stale && !camera.isMoving &&
            follow.list.load == ReinventedPulseState.Load.Loaded && box.inside(answered)
    LaunchedEffect(ready, box, answered) {
        // Explore's "Alive elsewhere" shelf after a thin list (2026-11-30) isn't anything nearby: the look looks past it.
        val listEmpty = follow.list.items.all { it.band == ReinventedPulseViewModel.ELSEWHERE_BAND }
        // Only check pins inside the visible open part above the sheet, never pins hidden underneath the sheet.
        val openMapEmpty =
            box != null && map.items.none { it.latitude in box.south..box.north && it.longitude in box.west..box.east }
        if (ready) look.settled(listEmpty = listEmpty, mapEmpty = openMapEmpty)
    }
    val density = LocalDensity.current.density
    val openNow by rememberUpdatedState(open)
    val takeOff by rememberUpdatedState(onTakeOff)
    LaunchedEffect(look, camera) {
        look.fly.collect { to ->
            val update = lookCamera(to, camera, openNow(), density) ?: CameraUpdateFactory.newLatLngBounds(to.bounds(), 0)
            takeOff()
            camera.animate(update, LOOK_FLY_MS)
        }
    }
}

/** The note, under the top line ([top]) and clear of the rail at the right; [left] past a wide window's list panel. */
@Composable
internal fun BoxScope.ReinventedFirstLookNote(
    look: ReinventedFirstLook,
    top: Dp,
    left: Dp = 0.dp,
) {
    val note by look.note.collectAsStateWithLifecycle()
    val still = rememberReduceMotion()
    LaunchedEffect(note) {
        val shown = note ?: return@LaunchedEffect
        delay(shown.ms)
        look.noteDone()
    }
    val shape = RoundedCornerShape(16.dp)
    AnimatedVisibility(
        visible = note != null,
        enter = if (still) fadeIn(initialAlpha = 1f) else fadeIn(),
        exit = if (still) fadeOut(targetAlpha = 1f) else fadeOut(),
        modifier =
            Modifier
                .align(Alignment.TopStart)
                .fillMaxWidth()
                .padding(top = top + REINVENTED_RAIL_GAP, start = left + NOTE_SIDE, end = NOTE_SIDE)
                .wrapContentWidth(Alignment.CenterHorizontally),
    ) {
        Box(
            modifier =
                Modifier
                    .widthIn(max = 420.dp)
                    .shadow(6.dp, shape)
                    .clip(shape)
                    .background(PantopusColors.appSurface.copy(alpha = 0.94f))
                    .border(1.dp, PantopusColors.appBorder.copy(alpha = 0.7f), shape)
                    .semantics { liveRegion = LiveRegionMode.Polite }
                    .padding(horizontal = 14.dp, vertical = 8.dp)
                    .testTag("reinventedPulse.firstLook"),
        ) {
            Text(
                note?.text.orEmpty(),
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
                textAlign = TextAlign.Center,
            )
        }
    }
}

/** "within 1 mile", "within 5 miles" up to 25 (the list's own bands), else "about 30 miles away". */
internal fun lookDistance(miles: Int): String {
    val words = if (miles == 1) "1 mile" else "$miles miles"
    return if (miles > LOOK_NEAR_MILES) "about $words away" else "within $words"
}

/**
 * This box lies within [other] but for a tenth of its own size: the following list reads half a pin past each side of the
 * open part (`ReinventedFollowArea.read`), so on a phone, where the open part is the map's whole width, its box always
 * reached past the map's own answered box and, held to a metre, the first look never asked.
 */
private fun ReinventedBox.inside(other: ReinventedBox): Boolean {
    val lat = maxOf(SLACK, (north - south) * SIDE_SLACK)
    val lng = maxOf(SLACK, (east - west) * SIDE_SLACK)
    return south >= other.south - lat && north <= other.north + lat && west >= other.west - lng && east <= other.east + lng
}

private fun ReinventedBox.bounds() = LatLngBounds(LatLng(south, west), LatLng(north, east))

/**
 * The camera that shows [box] filling the open part (less 40 dp of air each way), its middle in the open part's middle:
 * the camera's own middle sits where the map's padding (the sheet) puts it, so the target is offset by the difference.
 * Null before the map is laid out.
 */
private fun lookCamera(
    box: ReinventedBox,
    camera: CameraPositionState,
    open: RectF?,
    density: Float,
): CameraUpdate? {
    val projection = camera.projection ?: return null
    if (open == null || open.width() <= 0f || open.height() <= 0f) return null
    val middle = projection.toScreenLocation(camera.position.target)
    val dx = (open.centerX() - middle.x) / density
    val dy = (open.centerY() - middle.y) / density
    val zoom = zoomToFit(box, open.width() / density - 2 * AIR_DP, open.height() / density - 2 * AIR_DP)
    val world = TILE_DP * 2.0.pow(zoom)
    val x = (((box.west + box.east) / 2) + 180.0) / 360.0 * world - dx
    val y = (1 - (mercator(box.north) + mercator(box.south)) / 2 / PI) / 2 * world - dy
    val longitude = x / world * 360.0 - 180.0
    val latitude = Math.toDegrees(2 * atan(exp(PI * (1 - 2 * y / world))) - PI / 2)
    return CameraUpdateFactory.newCameraPosition(CameraPosition.fromLatLngZoom(LatLng(latitude, longitude), zoom.toFloat()))
}

/** The zoom at which [box] fits [width] by [height] dp, between 2 and 14. */
private fun zoomToFit(
    box: ReinventedBox,
    width: Float,
    height: Float,
): Double {
    val lngSpan = max(box.east - box.west, 1e-6)
    val ySpan = max(abs(mercator(box.north) - mercator(box.south)), 1e-6)
    val byWidth = log2(max(width, 80f) * 360.0 / (lngSpan * TILE_DP))
    val byHeight = log2(max(height, 80f) * 2 * PI / (ySpan * TILE_DP))
    return min(byWidth, byHeight).coerceIn(2.0, 14.0)
}

private fun mercator(latitude: Double): Double = ln(tan(PI / 4 + Math.toRadians(latitude) / 2))

/** The note's room at each side: the rail's width and some air, so it never comes near the rail. */
private val NOTE_SIDE = REINVENTED_RAIL_WIDTH + 12.dp

/** Up to this the note says "within", past it "about … away". */
private const val LOOK_NEAR_MILES = 25

/** The world at zoom 0, in dp. */
private const val TILE_DP = 256.0
private const val AIR_DP = 40f
private const val SLACK = 1e-5
private const val SIDE_SLACK = 0.1
private const val LOOK_FLY_MS = 900
