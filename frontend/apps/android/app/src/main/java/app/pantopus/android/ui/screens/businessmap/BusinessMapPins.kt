@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.businessmap

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.businessdiscovery.BusinessMapCell
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.ui.screens.feed.reinvented.rememberPinDrag
import app.pantopus.android.ui.theme.BusinessMapPalette
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import coil.compose.AsyncImage
import com.google.android.gms.maps.CameraUpdateFactory
import com.google.android.gms.maps.model.LatLng
import com.google.maps.android.compose.CameraPositionState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlin.math.log10
import kotlin.math.max

/*
 * The business map's pins (CONTRACT 1): a business on Pantopus is a pill in the brand colour, always above listings; a
 * listing is a 26 dp round pin coloured by its group, its icon from zoom 15 and its name from 16; the chosen one is
 * larger with a soft halo, above everything; a count bubble flies in. Like Pulse's pins they stand over Google's map and
 * move with it without recomposing, and pins that would overlap stand as one group, worked out only once the map rests
 * (several hundred stay smooth: never more pins drawn than fit on the screen).
 */

/** How much larger than drawn a mark's words may grow with the person's text size. */
private const val MARK_TEXT_MAX = 1.5f

/** Pins closer than this on screen stand as one group (Pulse's number). */
private val GROUP_RADIUS = 48.dp

/** A listing pin's size, and the chosen pin's. */
private val LISTING_PIN = 26.dp
private val CHOSEN_PIN = 36.dp

/** The chosen listing's soft halo around its pin. */
private val CHOSEN_HALO = 48.dp

/** From these zooms a listing pin wears its group's icon, then its name. */
private const val ICON_ZOOM = 15f
private const val NAME_ZOOM = 16f

/** A group's tap brings the map this much closer, as Pulse's. */
private const val GROUP_ZOOM_STEP = 2f
private const val GROUP_ZOOM_MS = 450

/** What stands on the map at one place once grouped. */
private sealed interface Drawn {
    val key: String
    val point: ReinventedPoint

    /** True: the drawing's middle stands on the point; false: its left circle's middle (a listing with its name). */
    val centred: Boolean get() = true

    data class Lone(val pin: BusinessPin, override val point: ReinventedPoint, val chosen: Boolean) : Drawn {
        override val key: String get() = pin.key
        override val centred: Boolean get() = pin !is BusinessPin.Listing
    }

    data class Group(val lead: BusinessPin, val members: List<BusinessPin>, override val point: ReinventedPoint) : Drawn {
        override val key: String get() = "g:${lead.key}"
    }

    data class Cell(val cell: BusinessMapCell) : Drawn {
        override val key: String get() = "c:${cell.cell}"
        override val point: ReinventedPoint get() = ReinventedPoint(cell.lat, cell.lng)
    }

    data class OnPantopus(val points: List<ReinventedPoint>, override val point: ReinventedPoint) : Drawn {
        override val key: String get() = "pantopus"
    }

    data class SearchedAddress(val address: BusinessMapSearchedAddress) : Drawn {
        override val key: String get() = "searched-address"
        override val point: ReinventedPoint get() = address.point
    }
}

/**
 * The pins over [camera]'s map. [chosen] is the card's business (or the deck's card). A tap on a lone pin opens it
 * ([onPin]); a group opens up as the map comes closer; a bubble or the "on Pantopus" pill flies in.
 */
@Composable
@Suppress("CyclomaticComplexMethod", "LongMethod") // One pin of each kind, its tap, and its place on the map.
internal fun BusinessMapPins(
    state: BusinessMapState,
    camera: CameraPositionState,
    chosen: String?,
    onPin: (BusinessPin) -> Unit,
    onCell: (BusinessMapCell) -> Unit,
    onPantopusGroup: (List<ReinventedPoint>) -> Unit,
) {
    val density = LocalDensity.current
    val radius = with(density) { GROUP_RADIUS.toPx() }
    var size by remember { mutableStateOf(IntSize.Zero) }
    var drawn by remember { mutableStateOf<List<Drawn>>(emptyList()) }
    val cells = state.mode == BusinessMapMode.Cells && state.searched == null
    val pins = remember(state.searched, state.list.rows, state.markers, state.listings, state.card?.pin) { state.pins }
    val addressPin = state.searchedAddress?.takeIf { it.isAddress }
    LaunchedEffect(pins, state.cells, state.markers, cells, chosen, addressPin, camera.isMoving, size) {
        if (camera.isMoving) return@LaunchedEffect
        val projection = camera.projection ?: return@LaunchedEffect
        val base =
            if (cells) {
                cellsDrawn(state)
            } else {
                grouped(pins, chosen, radius) { p ->
                    projection.toScreenLocation(LatLng(p.latitude, p.longitude)).let { it.x.toFloat() to it.y.toFloat() }
                }
            }
        drawn = if (addressPin != null) base + Drawn.SearchedAddress(addressPin) else base
    }
    // Only crossing zoom 15 or 16 recomposes the pins (icons, then names); a pan never does.
    val zoomTier by remember(camera) {
        derivedStateOf {
            val zoom = camera.position.zoom
            when {
                zoom >= NAME_ZOOM -> 2
                zoom >= ICON_ZOOM -> 1
                else -> 0
            }
        }
    }
    val scope = rememberCoroutineScope()
    // The map's marks follow the person's text size up to half again as large, so a count stays inside its mark.
    val marks = Density(density.density, density.fontScale.coerceAtMost(MARK_TEXT_MAX))
    CompositionLocalProvider(LocalDensity provides marks) {
        PinsLayout(drawn, camera, zoomTier, scope, onPin, onCell, onPantopusGroup) { size = it }
    }
}

@Composable
@Suppress("LongParameterList", "LongMethod", "CyclomaticComplexMethod") // One pin of each kind, its tap, its place on the map.
private fun PinsLayout(
    drawn: List<Drawn>,
    camera: CameraPositionState,
    zoomTier: Int,
    scope: CoroutineScope,
    onPin: (BusinessPin) -> Unit,
    onCell: (BusinessMapCell) -> Unit,
    onPantopusGroup: (List<ReinventedPoint>) -> Unit,
    onSize: (IntSize) -> Unit,
) {
    Layout(
        modifier = Modifier.fillMaxSize().onSizeChanged(onSize).testTag("businessMap.pins"),
        content = {
            drawn.forEach { item ->
                key(item.key) {
                    val tap: () -> Unit =
                        when (item) {
                            is Drawn.Lone -> {
                                { onPin(item.pin) }
                            }
                            is Drawn.Group -> {
                                {
                                    val at = LatLng(item.point.latitude, item.point.longitude)
                                    scope.launch {
                                        camera.animate(
                                            CameraUpdateFactory.newLatLngZoom(at, camera.position.zoom + GROUP_ZOOM_STEP),
                                            GROUP_ZOOM_MS,
                                        )
                                    }
                                }
                            }
                            is Drawn.Cell -> {
                                { onCell(item.cell) }
                            }
                            is Drawn.OnPantopus -> {
                                { onPantopusGroup(item.points) }
                            }
                            is Drawn.SearchedAddress -> {
                                {}
                            }
                        }
                    // A drag that starts on a pin moves the map (as on Pulse); a tap opens.
                    val handle = rememberPinDrag(camera).clickable(role = Role.Button, onClick = tap)
                    when (item) {
                        is Drawn.Lone ->
                            when (val pin = item.pin) {
                                is BusinessPin.OnPantopus -> PantopusPin(pin.business, item.chosen, handle)
                                is BusinessPin.Listing -> ListingPin(pin, item.chosen, zoomTier, handle)
                            }
                        is Drawn.Group -> GroupPin(item, handle)
                        is Drawn.Cell -> CountBubble(item.cell.count, item.cell.cell, handle)
                        is Drawn.OnPantopus -> PantopusCountPill(item.points.size, handle)
                        is Drawn.SearchedAddress -> SearchedAddressPin(item.address, rememberPinDrag(camera))
                    }
                }
            }
        },
    ) { measurables, constraints ->
        val placeables = measurables.map { it.measure(Constraints()) }
        layout(constraints.maxWidth, constraints.maxHeight) {
            // Reading the camera here moves the pins with the map, without recomposing them.
            camera.position
            val projection = camera.projection ?: return@layout
            val half = LISTING_PIN.roundToPx() / 2
            val chosenHalf = CHOSEN_HALO.roundToPx() / 2
            placeables.forEachIndexed { index, placeable ->
                val item = drawn.getOrNull(index) ?: return@forEachIndexed
                val at = projection.toScreenLocation(LatLng(item.point.latitude, item.point.longitude))
                if (at.x < -placeable.width || at.x > constraints.maxWidth + placeable.width) return@forEachIndexed
                if (at.y < -placeable.height || at.y > constraints.maxHeight + placeable.height) return@forEachIndexed
                val x =
                    when {
                        item.centred -> at.x - placeable.width / 2
                        (item as? Drawn.Lone)?.chosen == true -> at.x - chosenHalf
                        else -> at.x - half
                    }
                placeable.place(IntOffset(x, at.y - placeable.height / 2), zIndex = item.layer())
            }
        }
    }
}

/** Listings under Pantopus businesses, groups between, the chosen one above everything. */
private fun Drawn.layer(): Float =
    when (this) {
        is Drawn.Lone ->
            if (chosen) {
                4f
            } else if (pin is BusinessPin.OnPantopus) {
                2f
            } else {
                0f
            }
        is Drawn.Group -> if (lead is BusinessPin.OnPantopus) 2f else 1f
        is Drawn.Cell -> 0f
        is Drawn.OnPantopus -> 3f
        is Drawn.SearchedAddress -> 5f
    }

/** The wide view: one bubble per cell, and the businesses on Pantopus gathered into one pill. */
private fun cellsDrawn(state: BusinessMapState): List<Drawn> {
    val bubbles = state.cells.map { Drawn.Cell(it) }
    val points = state.markers.mapNotNull { it.asPantopus().point }
    if (points.isEmpty()) return bubbles
    val mid = ReinventedPoint(points.map { it.latitude }.average(), points.map { it.longitude }.average())
    return bubbles + Drawn.OnPantopus(points, mid)
}

/**
 * Pins closer than [radius] stand as one group, Pantopus businesses apart from listings, the best first (Pantopus,
 * then the server's order). The chosen pin always stands alone.
 */
private fun grouped(
    pins: List<BusinessPin>,
    chosen: String?,
    radius: Float,
    screen: (ReinventedPoint) -> Pair<Float, Float>,
): List<Drawn> {
    class Gathering(val lead: BusinessPin, val point: ReinventedPoint, val x: Float, val y: Float) {
        val members = mutableListOf(lead)
    }
    val ordered = pins.filter { it is BusinessPin.OnPantopus } + pins.filter { it is BusinessPin.Listing }
    val lone = mutableListOf<Drawn>()
    val groups = mutableListOf<Gathering>()
    val r2 = radius * radius
    for (pin in ordered) {
        val point = pin.point ?: continue
        if (pin.key == chosen) {
            lone += Drawn.Lone(pin, point, chosen = true)
        } else {
            val (x, y) = screen(point)
            val near =
                groups.firstOrNull { g ->
                    val sameKind = (g.lead is BusinessPin.OnPantopus) == (pin is BusinessPin.OnPantopus)
                    sameKind && (g.x - x) * (g.x - x) + (g.y - y) * (g.y - y) < r2
                }
            if (near != null) near.members += pin else groups += Gathering(pin, point, x, y)
        }
    }
    return groups.map { g ->
        if (g.members.size == 1) Drawn.Lone(g.lead, g.point, chosen = false) else Drawn.Group(g.lead, g.members.toList(), g.point)
    } + lone
}

/** "Larkspur Coffee" in a brand-coloured pill: the logo or first letter in a white circle, a tick when verified. */
@Composable
private fun PantopusPin(
    business: PantopusBusiness,
    chosen: Boolean,
    modifier: Modifier,
) {
    val shape = RoundedCornerShape(percent = 50)
    val ring = if (chosen) 3.dp else 2.dp
    val words = "${business.name}, on Pantopus${if (business.verified) ", verified" else ""}${if (chosen) ", selected" else ""}"
    Box(
        modifier =
            Modifier
                .then(if (chosen) Modifier.background(PantopusColors.primary600.copy(alpha = 0.25f), shape).padding(5.dp) else Modifier)
                .testTag("businessMap.pin.${business.id}"),
    ) {
        // TalkBack reads one name on the pin's own button; the letter and the drawn name are not read again.
        Row(
            modifier =
                modifier
                    .semantics { contentDescription = words }
                    .height(if (chosen) 40.dp else 36.dp)
                    .widthIn(max = 200.dp)
                    .shadow(
                        if (chosen) 0.dp else 5.dp,
                        shape,
                        ambientColor = PantopusColors.primary600,
                        spotColor = PantopusColors.primary600,
                    )
                    .clip(shape)
                    .background(PantopusColors.primary600)
                    .border(ring, Color.White, shape)
                    .padding(start = 4.dp, end = if (chosen) 14.dp else 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Box(Modifier.clearAndSetSemantics {}) { BusinessLogo(business, size = if (chosen) 28.dp else 26.dp) }
            Text(
                business.name,
                color = Color.White,
                fontSize = if (chosen) 14.sp else 13.sp,
                fontWeight = if (chosen) FontWeight.Bold else FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false).clearAndSetSemantics {},
            )
            if (business.verified) {
                PantopusIconImage(icon = PantopusIcon.BadgeCheck, contentDescription = null, size = 14.dp, tint = Color.White)
            }
        }
    }
}

/** The logo, or the first letter on white, in a circle. */
@Composable
internal fun BusinessLogo(
    business: PantopusBusiness,
    size: androidx.compose.ui.unit.Dp,
    square: Boolean = false,
) {
    val shape = if (square) RoundedCornerShape(size * 0.29f) else CircleShape
    val letter = business.name.trim().firstOrNull()?.uppercaseChar()?.toString() ?: "?"
    Box(
        modifier = Modifier.size(size).clip(shape).background(if (square) PantopusColors.primary600 else Color.White),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            letter,
            color = if (square) Color.White else PantopusColors.primary600,
            fontWeight = FontWeight.Bold,
            fontSize = (size.value * if (square) 0.43f else 0.5f).sp,
        )
        if (!business.pictureUrl.isNullOrBlank()) {
            AsyncImage(
                model = business.pictureUrl,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.matchParentSize(),
            )
        }
    }
}

/** A listing: a round pin in its group's colour with a white ring; its icon from zoom 15, its name beside it from 16. */
@Composable
private fun ListingPin(
    pin: BusinessPin.Listing,
    chosen: Boolean,
    zoomTier: Int,
    modifier: Modifier,
) {
    val colour = BusinessMapPalette.group(pin.group)
    val size = if (chosen) CHOSEN_PIN else LISTING_PIN
    // One opened from a link has no name until its card is read.
    val words = "${pin.name.ifBlank { "A business" }}, listing${if (chosen) ", selected" else ""}"
    Row(
        modifier = Modifier.testTag("businessMap.pin.${pin.id}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Box(
            modifier =
                Modifier.size(
                    if (chosen) CHOSEN_HALO else size,
                ).background(if (chosen) colour.copy(alpha = 0.25f) else Color.Transparent, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            // TalkBack reads the name on the pin's own button; the drawn name beside it is not read again.
            Box(
                modifier =
                    modifier
                        .semantics { contentDescription = words }
                        .size(size)
                        .shadow(if (chosen) 0.dp else 3.dp, CircleShape)
                        .clip(CircleShape)
                        .background(colour)
                        .border(if (chosen) 3.dp else 2.dp, Color.White, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                if (zoomTier >= 1 || chosen) {
                    PantopusIconImage(
                        icon = groupIcon(pin.group),
                        contentDescription = null,
                        size = if (chosen) 17.dp else 13.dp,
                        tint = Color.White,
                    )
                }
            }
        }
        if ((zoomTier >= 2 || chosen) && pin.name.isNotBlank()) {
            Text(
                pin.name,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = BusinessMapPalette.ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier =
                    Modifier
                        .widthIn(max = 140.dp)
                        .clearAndSetSemantics {}
                        .background(PantopusColors.appSurface.copy(alpha = 0.85f), RoundedCornerShape(4.dp))
                        .padding(horizontal = 4.dp, vertical = 1.dp),
            )
        }
    }
}

/** Pins too close to tell apart: the count, in the lead's colour (Pantopus businesses as a pill). */
@Composable
private fun GroupPin(
    group: Drawn.Group,
    modifier: Modifier,
) {
    val n = group.members.size
    if (group.lead is BusinessPin.OnPantopus) {
        PantopusCountPill(n, modifier)
        return
    }
    val colour = BusinessMapPalette.group((group.lead as? BusinessPin.Listing)?.group)
    val shape = RoundedCornerShape(percent = 50)
    Box(
        modifier =
            modifier
                .sizeIn(minWidth = 32.dp, minHeight = 32.dp)
                .shadow(3.dp, shape)
                .clip(shape)
                .background(colour)
                .border(2.dp, Color.White, shape)
                .padding(horizontal = 6.dp)
                .semantics { contentDescription = "$n businesses, zoom in" }
                .testTag("businessMap.group.${(group.lead as? BusinessPin.Listing)?.id}"),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            shortCount(
                n,
            ),
            color = Color.White,
            fontSize = 12.sp,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
            modifier =
                Modifier.clearAndSetSemantics {
                },
        )
    }
}

/** "14 on Pantopus": the businesses on Pantopus gathered in a wide view. */
@Composable
private fun PantopusCountPill(
    n: Int,
    modifier: Modifier,
) {
    val shape = RoundedCornerShape(percent = 50)
    Box(
        modifier =
            modifier
                .height(34.dp)
                .shadow(5.dp, shape, ambientColor = PantopusColors.primary600, spotColor = PantopusColors.primary600)
                .clip(shape)
                .background(PantopusColors.primary600)
                .border(2.dp, Color.White, shape)
                .padding(horizontal = 12.dp)
                .semantics { contentDescription = "$n ${if (n == 1) "business" else "businesses"} on Pantopus here, zoom in" }
                .testTag("businessMap.gather"),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            "$n on Pantopus",
            color = Color.White,
            fontSize = 13.sp,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
            modifier =
                Modifier.clearAndSetSemantics {
                },
        )
    }
}

/** A count bubble: dark, white-ringed, larger for more ("12.4k"); a tap flies in. */
@Composable
private fun CountBubble(
    count: Int,
    cell: String,
    modifier: Modifier,
) {
    val size = bubbleSize(count)
    Box(
        modifier =
            modifier
                .size(size)
                .shadow(5.dp, CircleShape)
                .clip(CircleShape)
                .background(BusinessMapPalette.bubble)
                .border(4.dp, Color.White, CircleShape)
                .semantics { contentDescription = "${"%,d".format(count)} ${if (count == 1) "business" else "businesses"}, zoom in" }
                .testTag("businessMap.cell.$cell"),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            shortCount(count),
            color = Color.White,
            fontSize = (13 + (size.value - 46f) / 38f * 5f).coerceIn(13f, 18f).sp,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
            modifier = Modifier.clearAndSetSemantics {},
        )
    }
}

/** 46 dp for a few hundred, up to 84 dp for tens of thousands (the approved zoomed-out screen). */
private fun bubbleSize(count: Int) = (40f + (log10(max(count, 1).toFloat()) - 2.5f) * 20f).coerceIn(40f, 84f).dp

/** "640", "3.2k", "48.2k", "1.2M". */
internal fun shortCount(n: Int): String =
    when {
        n < 1_000 -> n.toString()
        n < 1_000_000 -> trimmed(n / 1_000.0) + "k"
        else -> trimmed(n / 1_000_000.0) + "M"
    }

private fun trimmed(v: Double): String = if (v >= 100) v.toInt().toString() else "%.1f".format(v).removeSuffix(".0")

/** A group's icon (CONTRACT 3's keys). */
internal fun groupIcon(group: String?): PantopusIcon =
    when (group) {
        "food_drink" -> PantopusIcon.Utensils
        "coffee" -> PantopusIcon.Coffee
        "shops" -> PantopusIcon.ShoppingBag
        "groceries" -> PantopusIcon.Store
        "home_services" -> PantopusIcon.Wrench
        "health" -> PantopusIcon.Stethoscope
        "beauty" -> PantopusIcon.Sparkles
        "auto" -> PantopusIcon.Car
        "fitness" -> PantopusIcon.Activity
        "pets" -> PantopusIcon.PawPrint
        "kids" -> PantopusIcon.Baby
        "professional" -> PantopusIcon.Briefcase
        else -> PantopusIcon.MapPin
    }
