@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.feed.reinvented

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.reinvented.ReinventedAppliedFiltersDto
import app.pantopus.android.data.pulse.ReinventedBox
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.ui.screens.feed.FeedPreferencesSheet
import app.pantopus.android.ui.screens.feed.living.LivingAskViewModel
import app.pantopus.android.ui.screens.feed.living.LivingAtlasSearchViewModel
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing
import com.google.android.gms.maps.CameraUpdateFactory
import com.google.android.gms.maps.model.LatLng
import com.google.maps.android.compose.CameraPositionState
import kotlinx.coroutines.launch

/*
 * PHASE-6 A1, A2 and PHASE-5 B on the phone: the tools over the map, held together for the layout. The lens in the top
 * line; Ask the map and Listen (one view-model, shared with the map's pins); the filters and their sheet; the rail.
 */

/** The phone's tools over the map, for one composition of the layout. */
internal class ReinventedPhoneTools(
    val lens: ReinventedLens,
    val lensActions: ReinventedLensActions,
    val ask: LivingAskViewModel,
    val filters: ReinventedFilters,
    val filtersModel: ReinventedFiltersViewModel,
    /** The Filters sheet is up. */
    val filtersOpen: MutableState<Boolean>,
    /** "What Pulse leaves out" is up, over the map or the Filters card. */
    val leftOutOpen: MutableState<Boolean>,
    val rail: ReinventedRailActions,
    /** CONTRACT 10a: what the map's last answer says it applied; null with none, or while a new read is out. */
    val applied: ReinventedAppliedFiltersDto? = null,
)

/** What the tools need of the layout: its rest, My Atlas, the map and its camera. */
@Suppress("LongParameterList")
internal class ReinventedToolsInput(
    val height: ReinventedHeight,
    val onHeight: (ReinventedHeight) -> Unit,
    val atlas: ReinventedAtlasHook,
    val mapState: ReinventedMapState,
    val mapModel: ReinventedMapViewModel,
    val camera: CameraPositionState,
    val filtersModel: ReinventedFiltersViewModel,
    /** A place picked in the lens (2026-11-29): the reach and the following list take it; the map flies here. */
    val onPlace: (ReinventedSearchedPlace) -> Unit = {},
    /** My place: the place searched goes. */
    val onLocate: () -> Unit = {},
    /** Pickers for unified 5-type Pulse autocomplete rows (businesses, posts, plans, people). */
    val pickers: ReinventedPulseLensPickers = ReinventedPulseLensPickers(),
)

@Composable
internal fun rememberPhoneTools(input: ReinventedToolsInput): ReinventedPhoneTools {
    val scope = rememberCoroutineScope()
    val lens = rememberReinventedLens()
    val ask: LivingAskViewModel = hiltViewModel()
    val atlasSearch: LivingAtlasSearchViewModel = hiltViewModel()
    val pulse: ReinventedPulseViewModel = hiltViewModel()
    ReinventedAskLifetime(ask)
    val fallbackBox = input.mapState.answered ?: defaultPulseBox(input.mapState.center)
    LaunchedEffect(fallbackBox, input.mapState.time, input.mapState.items) {
        ask.seedAreaIfUnset(fallbackBox, input.mapState.time, input.mapState.items)
    }
    val atlas = input.atlas
    val lensActions =
        ReinventedLensActions(
            onAsk = { words ->
                if (atlas.on) atlas.onToggle(false)
                ask.ask(words)
                if (input.height == ReinventedHeight.List) input.onHeight(ReinventedHeight.Middle)
            },
            onSearchAtlas = { words ->
                if (!atlas.on) atlas.onToggle(true)
                atlasSearch.search(words)
                if (input.height == ReinventedHeight.Map) input.onHeight(ReinventedHeight.Middle)
            },
            // A place picked: lit words clear, the map flies there at the zoom it opens at, and the list follows it.
            onPlace = { place ->
                ask.clear()
                if (atlas.on) atlas.onToggle(false)
                input.onPlace(place)
                if (input.height == ReinventedHeight.List) input.onHeight(ReinventedHeight.Middle)
                scope.launch {
                    val zoom = if (place.isAddress) ADDRESS_PLACE_ZOOM else OPEN_ZOOM
                    input.camera.animate(CameraUpdateFactory.newLatLngZoom(LatLng(place.latitude, place.longitude), zoom), MY_PLACE_MS)
                }
            },
            pickers = input.pickers,
            // A town followed: Explore, while it shows, reads again so its items come in.
            onFollowed = { if (pulse.state.value.reach == ReinventedPulseViewModel.EXPLORE) pulse.refresh() },
        )
    val filters by input.filtersModel.filters.collectAsStateWithLifecycle()
    val filtersOpen = rememberSaveable { mutableStateOf(false) }
    val leftOutOpen = rememberSaveable { mutableStateOf(false) }
    val time = input.mapState.time
    val rail =
        ReinventedRailActions(
            time = time,
            onPickTime = input.mapModel::pickTime,
            atlas = atlas.on,
            filterCount = filters.count(time),
            // The rail's button opens Filters and, on a wide window where the card floats beside it, puts it away again.
            onFilters = { filtersOpen.value = !filtersOpen.value },
            // Where the person is now (the phone's fix, else the place the map opened on), not where the phone was when the
            // tab was made; with neither yet, a fix is asked for instead of doing nothing ([ReinventedMapViewModel.flyHere]).
            onMyPlace = {
                input.onLocate()
                input.mapModel.flyHere(zoomIn = false)
            },
        )
    return ReinventedPhoneTools(lens, lensActions, ask, filters, input.filtersModel, filtersOpen, leftOutOpen, rail, input.mapState.applied)
}

/** Clears every filter and puts the time back to the default, All time (the pill's ✕, the sheet's Clear). */
internal fun ReinventedPhoneTools.clearFilters(mapModel: ReinventedMapViewModel) {
    filtersModel.clear(ReinventedMapState.DEFAULT_TIME)
    mapModel.pickTime(ReinventedMapState.DEFAULT_TIME)
}

/** The Filters sheet while it is up (a phone; a wide window floats the card instead, [ReinventedFiltersCard]). */
@Composable
internal fun ReinventedFiltersHost(
    tools: ReinventedPhoneTools,
    time: String,
    mapModel: ReinventedMapViewModel,
    wide: Boolean = false,
) {
    if (wide || !tools.filtersOpen.value) return
    // The kinds most used first, ordered as the card opens, so nothing moves under the finger while it is up.
    val kinds = remember { tools.filtersModel.kindsMostUsed() }
    ReinventedFiltersSheet(
        filters = tools.filters,
        time = time,
        canFresh = tools.filtersModel.since != null,
        onFilters = { tools.filtersModel.set(it, time) },
        onTime = mapModel::pickTime,
        onClear = { tools.clearFilters(mapModel) },
        onDismiss = { tools.filtersOpen.value = false },
        kinds = kinds,
        onUsed = tools.filtersModel::usedKind,
        // One sheet at a time: Filters goes as this one comes.
        onLeftOut = {
            tools.filtersOpen.value = false
            tools.leftOutOpen.value = true
        },
    )
}

/**
 * What Pulse leaves out every day: deals, safety alerts, political posts and muted topics. The server keeps to them on the
 * new Pulse too, so they are changed here; [onChanged] reads the list again.
 */
@Composable
internal fun ReinventedLeftOutHost(
    tools: ReinventedPhoneTools,
    onChanged: () -> Unit,
) {
    if (!tools.leftOutOpen.value) return
    FeedPreferencesSheet(onClose = { tools.leftOutOpen.value = false }, onPrefsChanged = onChanged, onTopicUnmuted = { onChanged() })
}

/** PHASE-6 N: the Filters card floating at the right of a wide window, in [modifier]'s place; [onClose] puts it away. */
@Composable
internal fun ReinventedFiltersCard(
    tools: ReinventedPhoneTools,
    time: String,
    mapModel: ReinventedMapViewModel,
    modifier: Modifier,
    onClose: () -> Unit,
) {
    // As the sheet: the kinds most used first, ordered as the card comes in.
    val kinds = remember { tools.filtersModel.kindsMostUsed() }
    ReinventedFloatingCard(onClose, modifier) {
        ReinventedFiltersBody(
            filters = tools.filters,
            time = time,
            canFresh = tools.filtersModel.since != null,
            onFilters = { tools.filtersModel.set(it, time) },
            onTime = mapModel::pickTime,
            onClear = { tools.clearFilters(mapModel) },
            onDismiss = onClose,
            kinds = kinds,
            onUsed = tools.filtersModel::usedKind,
            edge = Modifier,
            onLeftOut = { tools.leftOutOpen.value = true },
            onClose = onClose,
        )
    }
}

/**
 * Over the map under the top line ([top]): the pill (right of [left], the panel's edge on a wide window) and the rail (its
 * When card over the pill); neither while the lens is open.
 */
@Composable
@Suppress("LongParameterList") // The tools, where they go, and the map's state.
internal fun BoxScope.ReinventedPhoneOverMap(
    tools: ReinventedPhoneTools,
    top: Dp,
    left: Dp,
    atlas: Boolean,
    moving: Boolean,
    mapModel: ReinventedMapViewModel,
) {
    if (tools.lens.open) return
    val railTop = top + REINVENTED_RAIL_GAP
    ReinventedRailPill(
        ask = tools.ask,
        // The server's own account of what it applied (CONTRACT 10a), the phone's choice until it answers.
        filterWords = reinventedFilterLine(tools.applied, tools.filters, tools.rail.time).takeUnless { atlas },
        onClearFilters = { tools.clearFilters(mapModel) },
        modifier = Modifier.padding(start = left).reinventedPillPlace(railTop),
    )
    ReinventedRail(tools.rail, moving = moving, top = railTop, ask = tools.ask, modifier = Modifier.fillMaxWidth())
}

/**
 * What the open lens suggests, under the top line ([top]), [width] wide on a wide window. [overList]: a search starts from
 * the open list too (since 2026-12-21 Pulse opens with it open for whoever left it so); there the suggestions lie on the
 * list's own color, over its header.
 */
@Composable
internal fun ReinventedLensUnderTop(
    tools: ReinventedPhoneTools,
    top: Dp,
    mapModel: ReinventedMapViewModel,
    width: Dp? = null,
    overList: Boolean = false,
) {
    if (!tools.lens.open) return
    val mapState by mapModel.state.collectAsStateWithLifecycle()
    // A touch beside the suggestions ends here, never on the header they cover.
    val ground = Modifier.fillMaxWidth().heightIn(min = REINVENTED_SHEET_PEEK).background(PantopusColors.appBg).pointerInput(Unit) {}
    Box(Modifier.padding(top = top).then(if (overList) ground else Modifier)) {
        ReinventedLensSuggestions(
            tools.lens,
            tools.lensActions,
            Modifier
                .padding(start = Spacing.s4, top = 4.dp, end = Spacing.s4, bottom = Spacing.s2)
                .then(if (width != null) Modifier.width(width) else Modifier),
            box = mapState.answered ?: defaultPulseBox(mapState.center),
            time = tools.rail.time,
        )
    }
}

internal fun defaultPulseBox(center: ReinventedPoint?): ReinventedBox? {
    val c = center ?: return null
    return ReinventedBox(
        south = (c.latitude - FALLBACK_LAT_SPAN).coerceIn(-85.0, 85.0),
        west = (c.longitude - FALLBACK_LNG_SPAN).coerceIn(-180.0, 180.0),
        north = (c.latitude + FALLBACK_LAT_SPAN).coerceIn(-85.0, 85.0),
        east = (c.longitude + FALLBACK_LNG_SPAN).coerceIn(-180.0, 180.0),
    )
}

private const val MY_PLACE_MS = 600
private const val ADDRESS_PLACE_ZOOM = 16f
private const val FALLBACK_LAT_SPAN = 0.12
private const val FALLBACK_LNG_SPAN = 0.16
