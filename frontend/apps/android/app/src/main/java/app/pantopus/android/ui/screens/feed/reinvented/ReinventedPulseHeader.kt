@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.feed.reinvented

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.CreateAskEntryHolder
import app.pantopus.android.ui.components.MessagesButton
import app.pantopus.android.ui.components.NavigationMenuButton
import app.pantopus.android.ui.components.ShopSearchButton
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing

/**
 * Over the map (PHASE-6 A1): the one top line, 44 dp high: the side menu, the scope pill, Map | Atlas, the search lens and
 * the chat button, each floating on its own over the map, or in line on the page's background over a phone's full sheet
 * ([overList]). A pull down on it drops the Filters sheet ([onPullDown]). The scope pill opens the reach dial.
 */
@Composable
@Suppress("LongParameterList") // What it shows and the five choices it offers.
internal fun ReinventedPulseHeader(
    height: ReinventedHeight,
    state: ReinventedPulseState,
    onOpenMenu: () -> Unit,
    onHeight: (ReinventedHeight) -> Unit,
    onPickReach: (String, Int) -> Unit,
    atlas: Boolean = false,
    onAtlas: (Boolean) -> Unit = {},
    overList: Boolean = false,
    onPickCircle: (String, String) -> Unit = { _, _ -> },
    lens: ReinventedLens = ReinventedLens(),
    lensActions: ReinventedLensActions = ReinventedLensActions({}, {}),
    onPullDown: (() -> Unit)? = null,
    modifier: Modifier = Modifier,
    /** A place searched in the lens (2026-11-29), its pill by the scope pill; ✕ calls [onClearPlace]. */
    searched: ReinventedSearchedPlace? = null,
    onClearPlace: () -> Unit = {},
) {
    var showsDial by rememberSaveable { mutableStateOf(false) }
    val pullDown by rememberUpdatedState(onPullDown)
    // Over the full sheet on a phone (its own background, buttons in line) rather than floating over the map.
    val onList = overList
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .then(if (onPullDown != null) Modifier.pullsDown { pullDown?.invoke() } else Modifier)
                .background(if (onList) PantopusColors.appBg else Color.Transparent)
                .statusBarsPadding()
                .padding(bottom = Spacing.s2),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        // PHASE-6 A1: one row, 44 dp: the side menu, the scope pill, Map | Atlas, the lens, the chat button. The time row,
        // Ask the map and Listen live in the rail at the right edge, and the chips are the Filters sheet's kinds.
        TopLine(
            TopLineParts(height, state, atlas, onList, lens, lensActions, searched, onClearPlace),
            onOpenMenu = onOpenMenu,
            onDial = { showsDial = true },
            onHeight = onHeight,
            onAtlas = onAtlas,
        )
    }
    if (showsDial) {
        ReinventedReachDial(
            reach = state.reach,
            miles = state.miles,
            onPick = { reach, miles ->
                showsDial = false
                onPickReach(reach, miles)
            },
            onDismiss = { showsDial = false },
            circleId = state.circleId,
            onPickCircle = { id, name ->
                showsDial = false
                onPickCircle(id, name)
            },
        )
    }
}

/** What the phone's top line shows. */
private class TopLineParts(
    val height: ReinventedHeight,
    val state: ReinventedPulseState,
    val atlas: Boolean,
    /** Drawn on the page's background (the sheet is full) rather than floating over the map. */
    val onList: Boolean,
    val lens: ReinventedLens,
    val lensActions: ReinventedLensActions,
    val searched: ReinventedSearchedPlace? = null,
    val onClearPlace: () -> Unit = {},
)

/** The phone's top line, one row 44 dp high; while the lens is open, its field takes the row. */
@Composable
private fun TopLine(
    parts: TopLineParts,
    onOpenMenu: () -> Unit,
    onDial: () -> Unit,
    onHeight: (ReinventedHeight) -> Unit,
    onAtlas: (Boolean) -> Unit,
) {
    BoxWithConstraints(Modifier.fillMaxWidth().padding(horizontal = Spacing.s2).testTag("reinventedPulse.topLine")) {
        // On a narrow phone the switch shows its two icons only, so the town's name keeps room.
        // With Order, book & shop and Create or ask on the line too (nav simplification), that is below 440 dp.
        val narrow = maxWidth < if (CreateAskEntryHolder.current != null) 440.dp else 380.dp
        Row(
            modifier = Modifier.fillMaxWidth().height(44.dp),
            verticalAlignment = Alignment.CenterVertically,
            // As on iPhone, the room between the round buttons goes to the town's name too.
            horizontalArrangement = Arrangement.spacedBy(if (narrow) 2.dp else Spacing.s1),
        ) {
            if (parts.lens.open) {
                ReinventedLensField(parts.lens, parts.lensActions)
                return@Row
            }
            Floating(!parts.onList) {
                NavigationMenuButton(onClick = onOpenMenu, testTag = "reinventedPulse.menu", modifier = Modifier.size(44.dp))
            }
            // A place searched: its pill by the scope pill, which keeps its icon (the line has room for one name).
            val searched = parts.searched?.takeIf { !parts.atlas && parts.state.reach == ReinventedPulseViewModel.AROUND }
            if (searched != null) {
                ScopePill(parts.state, onClick = onDial, compact = true, iconOnly = true, narrow = narrow)
                // Its pin is the one beside it on a phone, so the name and its ✕ have the room.
                ReinventedPlacePill(searched, parts.onClearPlace, Modifier.weight(1f, fill = false), showsPin = !narrow)
                Spacer(Modifier.weight(0.001f))
            } else {
                ScopePill(parts.state, onClick = onDial, modifier = Modifier.weight(1f), compact = true, narrow = narrow)
            }
            SmallSwitch(parts.height, parts.atlas, narrow, onHeight, onAtlas)
            ReinventedLensButton(parts.lens, floating = !parts.onList)
            // Order, book & shop beside the chat button (nav simplification spec 2.1, lead's ruling Q5): a shopping bag, so
            // it is never taken for the map's own search; the new Pulse's + is its own + button, with the N3 rows.
            Floating(!parts.onList) { ShopSearchButton(testTag = "reinventedPulse.shop", size = 40.dp, icon = PantopusIcon.ShoppingBag) }
            Floating(!parts.onList) { MessagesButton(testTag = "reinventedPulse.chat", modifier = Modifier.size(44.dp)) }
        }
    }
}

/**
 * Map | Atlas, small, in the top line (PHASE-6 A1). Map leaves My Atlas and, when the sheet is full, lowers it to half so
 * the map shows; Atlas shows the person's own kept Moments in the sheet.
 */
@Composable
private fun SmallSwitch(
    height: ReinventedHeight,
    atlas: Boolean,
    narrow: Boolean,
    onHeight: (ReinventedHeight) -> Unit,
    onAtlas: (Boolean) -> Unit,
) {
    val shape = RoundedCornerShape(percent = 50)
    Row(
        modifier =
            Modifier
                .height(36.dp)
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(2.dp),
        horizontalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        SmallSwitchButton("Map", PantopusIcon.Map, on = !atlas, narrow) {
            onAtlas(false)
            if (height == ReinventedHeight.List) onHeight(ReinventedHeight.Middle)
        }
        SmallSwitchButton("Atlas", PantopusIcon.Layers, on = atlas, narrow) {
            onAtlas(true)
            if (height == ReinventedHeight.Map) onHeight(ReinventedHeight.Middle)
        }
    }
}

@Composable
private fun SmallSwitchButton(
    title: String,
    icon: PantopusIcon,
    on: Boolean,
    narrow: Boolean,
    onClick: () -> Unit,
) {
    val color = if (on) Color.White else PantopusColors.appText
    Box(
        modifier =
            Modifier
                .fillMaxHeight()
                .clip(CircleShape)
                .background(if (on) PantopusColors.primary600 else Color.Transparent)
                .selectable(selected = on, role = Role.Tab, onClick = onClick)
                .semantics { contentDescription = title }
                .padding(horizontal = if (narrow) 8.dp else 10.dp)
                .testTag("reinventedPulse.view.${title.lowercase()}"),
        contentAlignment = Alignment.Center,
    ) {
        if (narrow) {
            PantopusIconImage(icon = icon, contentDescription = null, size = 16.dp, strokeWidth = 2.2f, tint = color)
        } else {
            Text(title, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = color)
        }
    }
}

/** Pulling down on the top line drops the Filters sheet (PHASE-6 A3); a tap still goes to the control under the finger. */
private fun Modifier.pullsDown(onPull: () -> Unit): Modifier =
    // Keyed on nothing: a redraw never restarts the gesture under the finger (the header hands it the latest action).
    pointerInput(Unit) {
        var pulled = 0f
        detectVerticalDragGestures(onDragStart = { pulled = 0f }) { change, dy ->
            pulled += dy
            if (pulled > PULL_PX * density) {
                pulled = Float.NEGATIVE_INFINITY
                change.consume()
                onPull()
            }
        }
    }

/** How far down the top line is pulled before the Filters sheet drops, in dp. */
private const val PULL_PX = 40f

/** A round button that stands on its own over the map. */
@Composable
private fun Floating(
    over: Boolean,
    content: @Composable () -> Unit,
) {
    Box(modifier = if (over) Modifier.clip(CircleShape).background(PantopusColors.appSurface) else Modifier) { content() }
}

/** The town's name (or Close circle): it opens the reach dial. */
@Composable
private fun ScopePill(
    state: ReinventedPulseState,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    compact: Boolean = false,
    iconOnly: Boolean = false,
    /** On a phone, whose line holds Order, book & shop too: smaller margins, and the words that fit ([scopeWords]). */
    narrow: Boolean = false,
) {
    val shape = RoundedCornerShape(percent = 50)
    val side =
        when {
            narrow -> Spacing.s2
            compact -> Spacing.s3
            else -> Spacing.s4
        }
    val gap = if (narrow) Spacing.s1 else Spacing.s2
    val pin = if (narrow) 14.dp else 16.dp
    BoxWithConstraints(modifier) {
        val words =
            if (narrow && !iconOnly) {
                scopeWords(state, room = maxWidth - side * 2 - pin - gap, chevron = SCOPE_CHEVRON + gap)
            } else {
                ScopeWords(scopeTitle(state), if (compact) 14.sp else 16.sp)
            }
        Row(
            modifier =
                Modifier
                    .then(if (iconOnly) Modifier else Modifier.fillMaxWidth())
                    .height(44.dp)
                    .clip(shape)
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorder, shape)
                    .selectable(selected = false, role = Role.Button, onClick = onClick)
                    .semantics(mergeDescendants = true) { contentDescription = "Showing ${scopeTitle(state)}. Change what Pulse shows" }
                    .padding(horizontal = side)
                    .testTag("reinventedPulse.scope"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(gap),
        ) {
            val icon =
                when (state.reach) {
                    ReinventedPulseViewModel.CLOSE -> PantopusIcon.Users
                    ReinventedPulseViewModel.EXPLORE -> PantopusIcon.Globe
                    else -> PantopusIcon.MapPin
                }
            PantopusIconImage(icon = icon, contentDescription = null, size = pin, strokeWidth = 2.2f, tint = PantopusColors.primary600)
            if (!iconOnly) {
                Text(
                    text = words.text,
                    fontSize = words.size,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
            }
            if (words.chevron) {
                PantopusIconImage(
                    icon = PantopusIcon.ChevronDown,
                    contentDescription = null,
                    size = SCOPE_CHEVRON,
                    tint = PantopusColors.appText,
                )
            }
        }
    }
}

/** What the scope pill says, how large, and whether its chevron has room. */
private class ScopeWords(
    val text: String,
    val size: TextUnit,
    val chevron: Boolean = true,
)

/**
 * The pill's words on a phone, as on iPhone: the town with its reach where both fit in [room], else the town alone (the
 * reach stays in the dial the pill opens, and in what TalkBack says); on the narrowest, without the [chevron] (its icon
 * and gap) and a little smaller.
 */
@Composable
private fun scopeWords(
    state: ReinventedPulseState,
    room: Dp,
    chevron: Dp,
): ScopeWords {
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val style = LocalTextStyle.current.copy(fontSize = SCOPE_SIZE, fontWeight = FontWeight.SemiBold)

    // A dp to spare, so what was measured is never cut for a rounded pixel.
    fun width(text: String) = with(density) { measurer.measure(text, style, softWrap = false, maxLines = 1).size.width.toDp() } + 1.dp
    val full = scopeTitle(state)
    val town = if (state.reach == ReinventedPulseViewModel.AROUND) state.placeLabel ?: full else full
    return when {
        width(full) + chevron <= room -> ScopeWords(full, SCOPE_SIZE)
        width(town) + chevron <= room -> ScopeWords(town, SCOPE_SIZE)
        else -> ScopeWords(town, SCOPE_SIZE * (room / width(town)).coerceIn(SCOPE_SMALLEST, 1f), chevron = false)
    }
}

private val SCOPE_SIZE = 13.sp
private val SCOPE_CHEVRON = 16.dp
private const val SCOPE_SMALLEST = 0.85f

/** "Camas · 25 mi", "Around me" before the town is known, or "Close circle". */
internal fun scopeTitle(state: ReinventedPulseState): String =
    when (state.reach) {
        ReinventedPulseViewModel.CLOSE -> state.circleName ?: "Close circle"
        ReinventedPulseViewModel.EXPLORE -> "Explore"
        else -> state.placeLabel?.let { "$it · ${state.miles} mi" } ?: "Around me"
    }
