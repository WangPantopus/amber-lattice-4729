@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.feed.reinvented

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Point
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import app.pantopus.android.R
import app.pantopus.android.data.pulse.ReinventedBox
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.ui.screens.feed.living.LivingBeamsLayer
import app.pantopus.android.ui.screens.feed.living.LivingLight
import app.pantopus.android.ui.screens.feed.living.LivingPin
import app.pantopus.android.ui.screens.feed.living.livingBox
import app.pantopus.android.ui.screens.feed.living.livingMapStyle
import app.pantopus.android.ui.screens.feed.living.rememberLivingLight
import app.pantopus.android.ui.screens.feed.pulse.PulseIntent
import app.pantopus.android.ui.screens.feed.reinvented.window.LocalWindowOrigin
import app.pantopus.android.ui.screens.feed.reinvented.window.openFrom
import app.pantopus.android.ui.screens.feed.reinvented.window.windowOriginFocus
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import com.google.android.gms.maps.CameraUpdate
import com.google.android.gms.maps.CameraUpdateFactory
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.LatLng
import com.google.maps.android.compose.CameraPositionState
import com.google.maps.android.compose.GoogleMap
import com.google.maps.android.compose.MapProperties
import com.google.maps.android.compose.MapUiSettings
import com.google.maps.android.compose.rememberCameraPositionState
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.roundToInt

/** The zoom the map opens at: a town and what's around it (also where a place searched in the lens is shown). */
internal const val OPEN_ZOOM = 12.5f
private const val BACK_MS = 600

/**
 * The one map (PHASE-1 §2 piece 7, flat first: board B4): a ring is a Moment (today's ring pin), a mark on the ground is
 * a post that stays (a kept Moment too), a ticket is a plan. A Heads-up is red, pulsing and always on top. A tap on a
 * pin opens it ([onOpen], with the pins it stands for: a group's, its lead first). [padding] is the part of the map the
 * list covers: the map keeps its middle clear of it.
 */
@Composable
internal fun ReinventedPulseMap(
    state: ReinventedMapState,
    camera: CameraPositionState,
    focused: String?,
    padding: PaddingValues,
    onMoved: (ReinventedBox) -> Unit,
    onOpen: (ReinventedMapItem, List<ReinventedMapItem>) -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    var ready by remember { mutableStateOf(false) }
    val light = rememberLivingLight(state, camera)
    val center = state.center
    // The map opens on the phone's place (or the home) once it is known, and never jumps there again: kept with the
    // camera's own saved place, so coming back from a post (or a place searched in the lens) stays where the map was.
    var centered by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(center, ready) {
        if (center == null || centered || !ready) return@LaunchedEffect
        centered = true
        camera.move(CameraUpdateFactory.newLatLngZoom(LatLng(center.latitude, center.longitude), OPEN_ZOOM))
    }
    // No place from the phone and no home (a newcomer, 2026-11-30): the map follows from where it opened, far out,
    // rather than wait for a place that isn't coming; the list shows what is there, then "Alive elsewhere".
    LaunchedEffect(state.placeless, ready) { if (state.placeless && ready && !centered) centered = true }
    // Each box is read once the map is still: the whole map the screen shows, under the top line and the sheet too
    // (founder, 2026-11-30). The visible region stops at the map's padding, so a pin standing just under the sheet's
    // edge, its picture above it, was never read nor drawn.
    var mapSize by remember { mutableStateOf(IntSize.Zero) }
    LaunchedEffect(camera.isMoving, ready, centered, mapSize) {
        if (camera.isMoving || !ready || !centered) return@LaunchedEffect
        val whole = mapSize.takeIf { it.width > 0 && it.height > 0 }?.let { camera.boxIn(0f, 0f, it.width.toFloat(), it.height.toFloat()) }
        val bounds = camera.projection?.visibleRegion?.latLngBounds ?: return@LaunchedEffect
        onMoved(whole ?: bounds.livingBox())
    }
    val properties =
        remember(context, light.dark) {
            MapProperties(
                isMyLocationEnabled = locationAllowed(context),
                mapStyleOptions = livingMapStyle(context, light.dark, R.raw.nearby_map_style),
            )
        }
    val uiSettings =
        remember {
            MapUiSettings(myLocationButtonEnabled = false, zoomControlsEnabled = false, compassEnabled = false, mapToolbarEnabled = false)
        }
    Box(modifier = modifier.fillMaxSize().onSizeChanged { mapSize = it }.testTag("reinventedPulse.map")) {
        GoogleMap(
            modifier = Modifier.fillMaxSize().semantics { contentDescription = "Map of Pulse near you" },
            cameraPositionState = camera,
            properties = properties,
            uiSettings = uiSettings,
            contentPadding = padding,
            onMapLoaded = { ready = true },
        )
        // Live beams (phase 4); never on My Atlas, the person's own private map.
        if (ready && !state.atlas) LivingBeamsLayer(camera, state.time, light.dark)
        if (ready) ReinventedMapPins(state.drawOrder, focused, camera, light, onOpen)
    }
}

/** Where the map starts before it knows the place: the whole country, until the place comes. */
@Composable
internal fun rememberReinventedCamera(): CameraPositionState = rememberCameraPositionState { position = START }

private val START = CameraPosition.fromLatLngZoom(LatLng(39.5, -98.35), 3.5f)

/**
 * Leaving Explore (for Around me, Close circle or a circle) brings the map back to where it was before Explore, or to
 * [home] (the phone's place, else the home) when that is not known (decided at 22:55 for the three apps: Explore can fly
 * the map far away, and Around me's list follows the map).
 */
@Composable
internal fun ReinventedMapBackFromExplore(
    reach: String,
    camera: CameraPositionState,
    home: ReinventedPoint?,
) {
    val explore = reach == ReinventedPulseViewModel.EXPLORE
    var before by rememberSaveable { mutableStateOf<CameraPosition?>(null) }
    var inExplore by rememberSaveable { mutableStateOf(explore) }
    LaunchedEffect(explore) {
        if (explore == inExplore) return@LaunchedEffect
        inExplore = explore
        if (explore) {
            // The starting view is not a place the person was looking at.
            before = camera.position.takeUnless { it == START }
            return@LaunchedEffect
        }
        val back =
            before?.let(CameraUpdateFactory::newCameraPosition)
                ?: home?.let { CameraUpdateFactory.newLatLngZoom(LatLng(it.latitude, it.longitude), OPEN_ZOOM) }
        before = null
        if (back != null) camera.animate(back, BACK_MS)
    }
}

/**
 * The pins over the map, each standing on its point, moved with the camera without recomposing. Pins that would overlap
 * stand as one group (PHASE-6 L), worked out only when the map rests: nothing is rebuilt under a moving finger.
 */
@Composable
private fun ReinventedMapPins(
    items: List<ReinventedMapItem>,
    focused: String?,
    camera: CameraPositionState,
    light: LivingLight,
    onOpen: (ReinventedMapItem, List<ReinventedMapItem>) -> Unit,
) {
    val density = LocalDensity.current
    val origin = LocalWindowOrigin.current
    val radius = with(density) { GROUP_RADIUS.toPx() }
    var size by remember { mutableStateOf(IntSize.Zero) }
    var groups by remember { mutableStateOf<List<ReinventedPinGroup>?>(null) }
    // A second tap must reach the same picture when a group cannot be split by zooming.
    var tappedStack by rememberSaveable { mutableStateOf<String?>(null) }
    val separateFocus = focused?.takeUnless { it == tappedStack }
    LaunchedEffect(items, focused, separateFocus, camera.isMoving, size) {
        if (focused != tappedStack) tappedStack = null
        if (camera.isMoving) return@LaunchedEffect
        val projection = camera.projection ?: return@LaunchedEffect
        groups = reinventedGroups(items, projection, Point(size.width / 2, size.height / 2), radius, separateFocus)
    }
    // Before the first rest every pin stands alone, faces only beyond the nearest.
    val shown = groups ?: items.mapIndexed { n, item -> ReinventedPinGroup(item, listOf(item), n < REINVENTED_PICTURE_PINS) }
    val scope = rememberCoroutineScope()
    val tap = { group: ReinventedPinGroup ->
        val zoom = camera.position.zoom
        // Pins at one spot never part however close the map comes, and at the closest zoom a group no longer opens up: they
        // open together, their lead first (2026-12-01: the circle said 3 and the viewer had 1), so the viewer has them all.
        val oneSpot = group.members.all { abs(it.latitude - group.lead.latitude) + abs(it.longitude - group.lead.longitude) < ONE_SPOT }
        if (group.count == 1 || oneSpot || zoom >= GROUP_MAX_ZOOM) {
            tappedStack = group.lead.id.takeIf { group.count > 1 }
            onOpen(group.lead, group.inOrder)
        } else {
            // A group opens up: the map comes closer around it.
            val at = LatLng(group.lead.latitude, group.lead.longitude)
            scope.launch { camera.animate(CameraUpdateFactory.newLatLngZoom(at, zoom + GROUP_ZOOM_STEP), GROUP_ZOOM_MS) }
        }
    }
    Layout(
        modifier = Modifier.fillMaxSize().onSizeChanged { size = it },
        content = {
            shown.forEach { group ->
                // Seeing the leading picture can promote another member. Keep the same focus target for that stack.
                key(if (origin == null) group.lead.id else group.members.minOf { it.id }) {
                    val lead = group.lead
                    // A drag that starts on a pin moves the map and is no tap (PHASE-6 D: the map owns it); a tap opens.
                    val pinKey = "pin-${lead.id}"
                    val onTap =
                        rememberPinDrag(camera)
                            .windowOriginFocus(pinKey) { wanted -> group.members.any { "pin-${it.id}" == wanted } }
                            .clickable(role = Role.Button) { origin.openFrom(pinKey) { tap(group) } }
                    LivingPin(lead, light, lead.id == focused, onTap) { tapped ->
                        ReinventedMapPin(lead, lead.id == focused, tapped, picture = group.picture, count = group.count)
                    }
                }
            }
        },
    ) { measurables, constraints ->
        val placeables = measurables.map { it.measure(Constraints()) }
        layout(constraints.maxWidth, constraints.maxHeight) {
            // Reading the camera here moves the pins with the map.
            camera.position
            val projection = camera.projection ?: return@layout
            placeables.forEachIndexed { index, placeable ->
                val item = shown.getOrNull(index)?.lead ?: return@forEachIndexed
                val point = projection.toScreenLocation(LatLng(item.latitude, item.longitude))
                if (point.x !in 0..constraints.maxWidth || point.y !in 0..constraints.maxHeight) return@forEachIndexed
                // The pin's bottom middle stands on its point.
                placeable.place(IntOffset(point.x - placeable.width / 2, point.y - placeable.height))
            }
        }
    }
}

/**
 * A drag that starts on a pin moves the map with the finger (and a fling carries on), as anywhere else on the map; it
 * consumes the moves, so the pin's tap does not fire. Each step's movement is the finger's own on the screen (the pin
 * moves with the map, so its own coordinates are not used): the speed comes from the steps added up.
 */
@Composable
private fun rememberPinDrag(camera: CameraPositionState): Modifier {
    val scope = rememberCoroutineScope()
    return remember(camera) {
        Modifier.pointerInput(camera) {
            var travelled = Offset.Zero
            val tracker = VelocityTracker()
            detectDragGestures(
                onDragStart = {
                    travelled = Offset.Zero
                    tracker.resetTracking()
                },
                onDragEnd = {
                    val speed = tracker.calculateVelocity()
                    camera.shiftedBy(speed.x * PIN_FLING_S, speed.y * PIN_FLING_S)?.let { update ->
                        scope.launch { camera.animate(update, PIN_FLING_MS) }
                    }
                },
            ) { change, amount ->
                change.consume()
                travelled += amount
                tracker.addPosition(change.uptimeMillis, travelled)
                camera.shiftedBy(amount.x, amount.y)?.let(camera::move)
            }
        }
    }
}

/** Move the visible camera target by the finger's distance, including when the list covers part of the map. */
private fun CameraPositionState.shiftedBy(
    dx: Float,
    dy: Float,
): CameraUpdate? {
    val map = projection ?: return null
    val target = map.toScreenLocation(position.target)
    val next = Point((target.x - dx).roundToInt(), (target.y - dy).roundToInt())
    return CameraUpdateFactory.newLatLng(map.fromScreenLocation(next))
}

/** A fling from a pin carries the map on for this long at the finger's speed, slowing. */
private const val PIN_FLING_S = 0.18f
private const val PIN_FLING_MS = 360

/** Pins closer than this on screen stand as one group. */
private val GROUP_RADIUS = 48.dp

/** Past this zoom a group no longer opens up: a tap opens it, its lead first. */
private const val GROUP_MAX_ZOOM = 19f
private const val GROUP_ZOOM_STEP = 2f

/** Points closer than this (in degrees, about 10 m) stand at one spot. */
private const val ONE_SPOT = 0.0001
private const val GROUP_ZOOM_MS = 450

/**
 * One pin (PHASE-6 L, picture first): a Moment's ring, a post that stays and a kept Moment wear their small picture with
 * the author's face at the lower left ([picture] false: the face alone); a post keeps its kind's small mark; a group
 * shows its [count]. A plan's ticket keeps its label; a Heads-up without a picture keeps its red pulsing mark.
 */
@Composable
internal fun ReinventedMapPin(
    item: ReinventedMapItem,
    focused: Boolean,
    modifier: Modifier = Modifier,
    picture: Boolean = true,
    count: Int = 1,
) {
    val scale = if (focused) 1.18f else 1f
    Box(modifier = modifier.graphicsLayer(scaleX = scale, scaleY = scale).testTag("reinventedPulse.pin.${item.id}")) {
        val look = item.look()
        when {
            item is ReinventedMapItem.Ticket -> TicketPin(item.ticket.title.orEmpty())
            item is ReinventedMapItem.Ring ->
                ReinventedPicturePin(
                    look = requireNotNull(look),
                    picture = picture,
                    count = count,
                    mark = null,
                    seen = item.ring.moments.map { it.seen },
                    live = item.ring.liveUntil != null,
                    modifier = Modifier.semantics { contentDescription = "${item.ring.author.firstName ?: "Someone"}'s Moment" },
                )
            item is ReinventedMapItem.Mark && item.mark.headsUp && look?.preview == null -> MarkPin(null, headsUp = true)
            look != null ->
                ReinventedPicturePin(
                    look = look,
                    picture = picture,
                    count = count,
                    mark = item.pinMark(),
                    modifier = Modifier.semantics { contentDescription = item.spoken() },
                )
        }
    }
}

private fun ReinventedMapItem.spoken(): String =
    when {
        this is ReinventedMapItem.Kept -> "A kept Moment"
        headsUp -> "Heads-up"
        else -> "A post that stays"
    }

/** A post that stays: a mark on the ground with its kind; a Heads-up red and pulsing. */
@Composable
private fun MarkPin(
    intent: PulseIntent?,
    headsUp: Boolean,
    spoken: String = if (headsUp) "Heads-up" else "A post that stays",
) {
    Box(modifier = Modifier.size(46.dp).semantics { contentDescription = spoken }, contentAlignment = Alignment.Center) {
        if (headsUp) {
            val pulse = rememberInfiniteTransition(label = "headsUp")
            val grow by pulse.animateFloat(0.85f, 1.35f, infiniteRepeatable(tween(1400), RepeatMode.Restart), label = "grow")
            Box(
                Modifier
                    .size(46.dp)
                    .scale(grow)
                    .graphicsLayer(alpha = (1.35f - grow) / 0.5f)
                    .background(PantopusColors.error.copy(alpha = 0.35f), CircleShape),
            )
        }
        val shape = RoundedCornerShape(9.dp)
        Box(
            modifier =
                Modifier
                    .size(32.dp)
                    .clip(shape)
                    .background(if (headsUp) PantopusColors.error else PantopusColors.appSurface)
                    .border(if (headsUp) 0.dp else 1.dp, PantopusColors.appBorder, shape),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = if (headsUp) PantopusIcon.AlertTriangle else intent?.icon ?: PantopusIcon.Image,
                contentDescription = null,
                size = 16.dp,
                tint = if (headsUp) Color.White else PantopusColors.primary600,
            )
        }
    }
}

/** A plan: a small ticket with its title. */
@Composable
private fun TicketPin(title: String) {
    Row(
        modifier =
            Modifier
                .height(26.dp)
                .widthIn(max = 150.dp)
                .clip(RoundedCornerShape(6.dp))
                .background(PantopusColors.primary600)
                .padding(horizontal = 8.dp)
                .semantics(mergeDescendants = true) { contentDescription = "Plan: $title" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        PantopusIconImage(icon = PantopusIcon.CalendarCheck, contentDescription = null, size = 13.dp, tint = Color.White)
        Text(title, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** The blue dot shows only where the person let Pantopus see their location. */
private fun locationAllowed(context: Context): Boolean =
    listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION).any {
        ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED
    }
