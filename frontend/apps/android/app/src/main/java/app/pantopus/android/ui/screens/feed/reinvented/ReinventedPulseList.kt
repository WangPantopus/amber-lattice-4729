@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.feed.reinvented

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.moments.MomentDto
import app.pantopus.android.data.api.models.reinvented.shownConvergence
import app.pantopus.android.data.api.models.reinvented.shownPinboard
import app.pantopus.android.data.api.models.reinvented.shownRetake
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.screens.feed.living.LivingFollowedPlaces
import app.pantopus.android.ui.screens.feed.living.LivingWindowsRow
import app.pantopus.android.ui.screens.feed.pulse.PulsePostCard
import app.pantopus.android.ui.screens.feed.pulse.PulsePostCardContent
import app.pantopus.android.ui.screens.feed.reinvented.after.EyesOnNearSection
import app.pantopus.android.ui.screens.feed.reinvented.after.MomentYourDayCard
import app.pantopus.android.ui.screens.feed.reinvented.after.PulsePassItOn
import app.pantopus.android.ui.screens.feed.reinvented.after.PulseTravelLine
import app.pantopus.android.ui.screens.feed.reinvented.after.ReinventedTownFilmCard
import app.pantopus.android.ui.screens.feed.reinvented.after.RelicsNearSection
import app.pantopus.android.ui.screens.feed.reinvented.window.LocalWindowOrigin
import app.pantopus.android.ui.screens.feed.reinvented.window.openFrom
import app.pantopus.android.ui.screens.feed.reinvented.window.windowOriginFocus
import app.pantopus.android.ui.screens.moments.components.MomentCardBackground
import app.pantopus.android.ui.screens.moments.components.MomentImages
import app.pantopus.android.ui.screens.moments.components.momentCardGradient
import app.pantopus.android.ui.screens.moments.components.rememberMomentImage
import app.pantopus.android.ui.screens.profile.profilePostHasOptions
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage

/**
 * The new Pulse's list (PHASE-1 §2 pieces 3 and 4): two looks for two lifetimes. A Moment that fades is a borderless
 * tile, two to a row, with its time left (`ReinventedMomentTiles.kt`); a post that stays is today's Pulse card
 * ([PulsePostCard], its reactions, Save, Repost and the post menu as everywhere) under a line that says what it is and
 * how it stands ("Question · 3 answers", "Lost · claimed", "Plan · 4 going"), in a border. The band's label where the distance band changes ("Your
 * street", "Camas", "2 mi"), and the server's end line ("Caught up around you. Keep exploring?"). [top] is what the
 * strip draws over the rows. [below] is how much of the list lies under the screen where it is drawn (Pulse's sheet at
 * half): its end scrolls clear of that.
 */
@Composable
@Suppress("LongParameterList") // What the rows show and do, the list's own scroll state, and where it is drawn.
internal fun ReinventedPulseList(
    state: ReinventedPulseState,
    cards: List<PulsePostCardContent>,
    nowMs: Long,
    listState: LazyListState,
    actions: ReinventedListActions,
    modifier: Modifier = Modifier,
    top: (@Composable () -> Unit)? = null,
    below: Dp = 0.dp,
) {
    KeepListPlace(state, cards, listState)
    val still = modifier.padding(bottom = below)
    when (val load = state.load) {
        ReinventedPulseState.Load.Loading -> LoadingRows(still)
        is ReinventedPulseState.Load.Failed ->
            Column(modifier = still.padding(top = Spacing.s5), verticalArrangement = Arrangement.spacedBy(Spacing.s5)) {
                // A Moment that wasn't posted waits here too: without a connection this is all that shows.
                UnsentMomentCard()
                EmptyState(
                    icon = PantopusIcon.AlertTriangle,
                    headline = "Pulse didn't load",
                    subcopy = load.message,
                    ctaTitle = "Try again",
                    onCta = actions.onRefresh,
                )
            }
        ReinventedPulseState.Load.NeedsPlace ->
            EmptyState(
                icon = PantopusIcon.MapPin,
                headline = "Where should Pulse look?",
                subcopy = "Turn on location for Pantopus in Settings, or add your home in Place, to see what's around you.",
                ctaTitle = "Show my circle instead",
                onCta = actions.onShowCircle,
                modifier = still.padding(top = Spacing.s5),
            )
        ReinventedPulseState.Load.Loaded -> LoadedRows(state, cards, nowMs, listState, actions, modifier, top, below)
    }
}

@Composable
private fun LoadingRows(modifier: Modifier) {
    ReinventedTilesSkeleton(modifier.semantics { contentDescription = "Loading Pulse" })
}

@Composable
@Suppress("LongParameterList") // What the rows show and do, the list's own scroll state, and what goes over them.
private fun LoadedRows(
    state: ReinventedPulseState,
    cards: List<PulsePostCardContent>,
    nowMs: Long,
    listState: LazyListState,
    actions: ReinventedListActions,
    modifier: Modifier,
    top: (@Composable () -> Unit)?,
    below: Dp,
) {
    val rows = remember(state.items, state.bands, state.reach, state.pickedCount, cards) { state.rows(cards) }
    // Fading Moments two to a row, the odd one of a run with a row to itself. More pages come by themselves except where
    // Explore pauses; at the largest text sizes every Moment has a row to itself.
    val growing = state.growing
    val single = reinventedSingleRows()
    val lines = remember(rows, growing, single) { reinventedLines(rows, growing, single) }
    val hooks =
        remember(nowMs, state.here, actions, state.standsOut) {
            ReinventedTileHooks(
                nowMs,
                state.here,
                actions.onShowOnMap,
                actions.onOpenMoment,
                actions.onOpenAuthor,
                standsOut = state.standsOut,
            )
        }
    RestoreWindowListPosition(lines, listState, state.noPlaceRowAtEnd)
    // More is read as the end of what shows nears, never while a read is out.
    val nearEnd by remember(listState) {
        derivedStateOf {
            val info = listState.layoutInfo
            (info.visibleItemsInfo.lastOrNull()?.index ?: -1) >= info.totalItemsCount - ROWS_BEFORE_END
        }
    }
    LaunchedEffect(nearEnd, state.cursor) { if (nearEnd && state.cursor != null) actions.onLoadMore() }
    // Drawn at half, even the last row can come up to the list's top (a pin's); a finger that raises the sheet still stops
    // where an open sheet's list ends.
    val more = if (below > 0.dp) below + LAST_ROW_UP else 0.dp
    val morePx = with(LocalDensity.current) { more.toPx() }
    val raise = LocalReinventedSheetRaise.current
    SideEffect { raise?.room = { if (morePx > 0f) listState.roomLeft(morePx) else Float.POSITIVE_INFINITY } }
    LazyColumn(
        state = listState,
        modifier = modifier.fillMaxSize().testTag("reinventedPulse.list").raisesReinventedSheet(),
        contentPadding = PaddingValues(bottom = LIST_END + more),
    ) {
        state.sections().forEach { section ->
            item(key = section.key) {
                Box(Modifier.gapUnlessEmpty(first = section == ReinventedSection.Top)) { SectionRow(section, state, actions, top) }
            }
        }
        items(lines, key = { it.key }) { line -> Box(Modifier.gapUnlessEmpty()) { LineRow(line, hooks, actions) } }
        // After the last placed item: the reader's people's posts and Moments without a place (2026-11-29).
        if (state.noPlaceRowAtEnd) {
            item(key = "noPlace") {
                Box(Modifier.gapUnlessEmpty()) {
                    ReinventedNoPlaceRow(state, actions.onOpenNoPlace, Modifier.padding(horizontal = Spacing.s3))
                }
            }
        }
        item(key = "end") { EndLine(state, actions) }
    }
}

/**
 * The room under a row; none under a part that draws nothing just now, so that no hole is left above the posts. The list
 * takes a row without any height at its top for one it has scrolled past, and what comes there later would grow above
 * the edge, unseen: the [first] row keeps one pixel, and the parts after it come in place.
 */
private fun Modifier.gapUnlessEmpty(first: Boolean = false): Modifier =
    layout { measurable, constraints ->
        val row = measurable.measure(constraints)
        val height =
            when {
                row.height > 0 -> row.height + Spacing.s3.roundToPx()
                first -> 1
                else -> 0
            }
        layout(row.width, height) { row.place(0, 0) }
    }

@Composable
private fun LineRow(
    line: ReinventedLine,
    hooks: ReinventedTileHooks,
    actions: ReinventedListActions,
) {
    when (line) {
        is ReinventedLine.Whole -> WholeRow(line.row, hooks, actions)
        is ReinventedLine.Two ->
            TileRow {
                ReinventedMomentTile(line.first, hooks, Modifier.weight(1f))
                ReinventedMomentTile(line.second, hooks, Modifier.weight(1f))
            }
        is ReinventedLine.Lead -> ReinventedMomentLead(line.cell, hooks, Modifier.padding(horizontal = Spacing.s3))
        is ReinventedLine.Waiting ->
            TileRow {
                ReinventedMomentTile(line.cell, hooks, Modifier.weight(1f))
                ReinventedTilePlaceholder(Modifier.weight(1f))
            }
    }
}

/** What the list draws over its rows, in this order, an item each: a row's place in the list counts them. */
internal enum class ReinventedSection(
    val key: String,
) {
    /**
     * Alive right now. Always the first slot, empty until the strip comes: the strip then grows in place at the top
     * instead of landing above the row the list keeps in view.
     */
    Top("top"),

    /** A Moment that couldn't be sent before the app was closed ([UnsentMomentCard]). */
    Unsent("unsent"),
    NearMe("nearMe"),

    /** Eyes on near you (CONTRACT 8f): only once Questions is selected, never beside what opens the tab. */
    EyesOn("eyesOn"),

    /** Relics near you (8g): only once Spots is selected. */
    Relics("relics"),

    /** "Your day" (8k): from 8 pm, the person's own picked photos, private until shared. */
    YourDay("yourDay"),

    /** Tonight in <town> (8k): in the evening, on Around me's whole list, read once the list has come. */
    TownFilm("townFilm"),

    /** Places you follow (phase 4, `feed/living/LivingPlaces.kt`), at the top of Explore only. */
    Followed("followed"),

    /** Windows (phase 4, `feed/living/LivingWindows.kt`), at the top of Close circle only. */
    Windows("windows"),

    /** Nothing of the reader's own area: no item, or only Explore's "Alive elsewhere" shelf after it (2026-11-30). */
    Empty("empty"),
}

internal fun ReinventedPulseState.sections(): List<ReinventedSection> {
    val around = reach == ReinventedPulseViewModel.AROUND
    return ReinventedSection.entries.filter { section ->
        when (section) {
            ReinventedSection.Top, ReinventedSection.Unsent -> true
            ReinventedSection.NearMe -> around
            ReinventedSection.EyesOn -> hasKindFilter(ASK_CHIP)
            ReinventedSection.Relics -> hasKindFilter(SPOTS_CHIP)
            ReinventedSection.YourDay, ReinventedSection.TownFilm -> around && chip == ReinventedPulseViewModel.ALL
            ReinventedSection.Followed -> reach == ReinventedPulseViewModel.EXPLORE
            ReinventedSection.Windows -> reach == ReinventedPulseViewModel.CLOSE
            // Not over posts from other towns while no place of the person's is known: nothing is "around here" yet.
            ReinventedSection.Empty ->
                items.all { it.band == ReinventedPulseViewModel.ELSEWHERE_BAND } && !(needsPlace && items.isNotEmpty())
        }
    }
}

@Composable
private fun SectionRow(
    section: ReinventedSection,
    state: ReinventedPulseState,
    actions: ReinventedListActions,
    top: (@Composable () -> Unit)?,
) {
    when (section) {
        ReinventedSection.Top -> top?.invoke()
        ReinventedSection.Unsent -> UnsentMomentCard()
        // "See what's near me" (2026-11-30), on Around me only: no Home and no location shared yet; asked on a tap.
        ReinventedSection.NearMe -> ReinventedNearMeChip(actions.onNearMe)
        ReinventedSection.EyesOn -> EyesOnNearSection(actions.viewer)
        ReinventedSection.Relics -> RelicsNearSection()
        ReinventedSection.YourDay -> MomentYourDayCard(actions.viewer)
        ReinventedSection.TownFilm -> ReinventedTownFilmCard(actions.onOpenRun)
        ReinventedSection.Followed -> LivingFollowedPlaces(state.followed, actions.onRefresh, actions.onOpenMoment)
        ReinventedSection.Windows -> LivingWindowsRow()
        ReinventedSection.Empty ->
            Column {
                EmptyNote(state.reach, state.following, state.plansHere, actions)
                ReinventedNoPlaceRow(state, actions.onOpenNoPlace, Modifier.padding(horizontal = Spacing.s5).padding(top = Spacing.s3))
            }
    }
}

/** How far the list may still go up before it ends as an open sheet's list does, [morePx] sooner than it could here. */
private fun LazyListState.roomLeft(morePx: Float): Float {
    val info = layoutInfo
    val last = info.visibleItemsInfo.lastOrNull() ?: return 0f
    if (last.index < info.totalItemsCount - 1) return Float.POSITIVE_INFINITY
    val end = last.offset + last.size + info.afterContentPadding - morePx
    return (end - info.viewportEndOffset).coerceAtLeast(0f)
}

/** Under the last row: clear of + and today's tab bar. */
private val LIST_END = 120.dp

/** Drawn at half, how much further than its last row the list can go: that row can then stand at the list's top. */
private val LAST_ROW_UP = 240.dp

/** Account for the optional sections above the rows, and the No place row and end line below them. */
@Composable
private fun RestoreWindowListPosition(
    lines: List<ReinventedLine>,
    list: LazyListState,
    noPlaceAtEnd: Boolean,
) {
    val wanted = LocalWindowOrigin.current?.returning ?: return
    LaunchedEffect(list, wanted, lines, noPlaceAtEnd) {
        val layout = list.layoutInfo
        val index =
            if (wanted.startsWith("reinventedPulse.alive.")) {
                0
            } else {
                val line = lines.indexOfFirst { it.key == wanted || (it is ReinventedLine.Two && it.second.key == wanted) }
                if (line < 0) return@LaunchedEffect
                val footerCount = if (noPlaceAtEnd) 2 else 1
                layout.totalItemsCount - footerCount - lines.size + line
            }
        if (index in 0 until layout.totalItemsCount && layout.visibleItemsInfo.none { it.index == index }) {
            list.scrollToItem(index)
        }
    }
}

/** Two tiles side by side, at the list's edges. */
@Composable
private fun TileRow(content: @Composable RowScope.() -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s3),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        content = content,
    )
}

/** A row with the list's width to itself: a band's label, a heading, a post that stays, a kept Moment. */
@Composable
private fun WholeRow(
    row: ReinventedRow,
    hooks: ReinventedTileHooks,
    actions: ReinventedListActions,
) {
    when (row) {
        is ReinventedRow.Band -> BandLine(row)
        is ReinventedRow.Moment -> {
            // A fading Moment reaches here only as a line of its own (`reinventedLines`); this is the kept one's card.
            val cell = ReinventedCell(row.moment)
            if (row.kept) KeptCard(cell, hooks) else ReinventedMomentLead(cell, hooks, Modifier.padding(horizontal = Spacing.s3))
        }
        is ReinventedRow.Post -> PostThatStays(row, actions, standsOut = hooks.standsOut == row.key)
        is ReinventedRow.Heading -> Heading(row.words)
        is ReinventedRow.Why -> WhyLine(row.words)
    }
}

@Composable
private fun EndLine(
    state: ReinventedPulseState,
    actions: ReinventedListActions,
) {
    val pause = state.pause
    if (state.pausedForMore && pause != null) {
        // Explore pauses: more only when asked.
        Text(
            text = pause,
            fontSize = 15.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.primary600,
            textAlign = TextAlign.Center,
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clickable(role = Role.Button, onClick = actions.onKeepExploring)
                    .padding(vertical = Spacing.s4)
                    .testTag("reinventedPulse.keepExploring"),
        )
        return
    }
    if (state.cursor != null) {
        if (state.moreFailed) {
            // The next page didn't come: asked again from its own row, with the pages already here kept (as on iPhone).
            Text(
                text = "Couldn\u2019t load more \u00B7 Try again",
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.primary600,
                textAlign = TextAlign.Center,
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clickable(role = Role.Button, onClick = actions.onLoadMore)
                        .padding(vertical = Spacing.s4)
                        .testTag("reinventedPulse.moreFailed"),
            )
        } else {
            Box(Modifier.fillMaxWidth().padding(vertical = Spacing.s4), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(modifier = Modifier.height(24.dp), strokeWidth = 2.dp, color = PantopusColors.primary600)
            }
        }
        return
    }
    val end = state.end ?: return
    if (state.items.isEmpty()) return
    // "Caught up around you. Keep exploring?": the words open Explore.
    val opensExplore = state.reach != ReinventedPulseViewModel.EXPLORE && end.endsWith("Keep exploring?")
    Text(
        text = end,
        fontSize = 14.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.appTextSecondary,
        textAlign = TextAlign.Center,
        modifier =
            Modifier
                .fillMaxWidth()
                .then(
                    if (opensExplore) {
                        Modifier.clickable(
                            role = Role.Button,
                            onClickLabel = "Explore",
                            onClick = actions.onExplore,
                        )
                    } else {
                        Modifier
                    },
                )
                .padding(vertical = Spacing.s5, horizontal = Spacing.s3)
                .testTag("reinventedPulse.end"),
    )
}

@Composable
private fun Heading(words: String) {
    Text(
        text = words,
        fontSize = 17.sp,
        fontWeight = FontWeight.Bold,
        color = PantopusColors.appText,
        modifier = Modifier.padding(horizontal = Spacing.s3).padding(top = Spacing.s2).semantics { heading() },
    )
}

/** "Why am I seeing this?", in one line: at the list's edges, or (with a [modifier]) under a tile. */
@Composable
internal fun WhyLine(
    words: String,
    modifier: Modifier = Modifier.padding(horizontal = Spacing.s3),
) {
    Row(
        modifier = modifier.semantics(mergeDescendants = true) { contentDescription = "Why you're seeing this: $words" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.Info,
            contentDescription = null,
            size = 13.dp,
            strokeWidth = 2.2f,
            tint = PantopusColors.appTextSecondary,
        )
        Text(words, fontSize = 12.5.sp, fontWeight = FontWeight.Medium, color = PantopusColors.appTextSecondary)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun EmptyNote(
    reach: String,
    following: Boolean,
    plans: Int = 0,
    actions: ReinventedListActions? = null,
) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s5).padding(top = Spacing.s5).testTag("reinventedPulse.empty"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(reinventedEmptyTitle(reach), fontSize = 17.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
        Text(
            reinventedEmptyLine(reach, following, plans),
            fontSize = 14.sp,
            color = PantopusColors.appTextSecondary,
            textAlign = TextAlign.Center,
        )
        if (reach == ReinventedPulseViewModel.AROUND && actions != null) {
            val onZoomOut = actions.onZoomOut?.takeIf { following }
            val widenLabel = actions.widenTimeLabel
            val onWidenTime = actions.onWidenTime?.takeIf { widenLabel != null }
            val onCreate = actions.onCreate
            if (onZoomOut != null || onWidenTime != null || onCreate != null) {
                FlowRow(
                    modifier = Modifier.padding(top = Spacing.s2),
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s2, Alignment.CenterHorizontally),
                    verticalArrangement = Arrangement.spacedBy(Spacing.s2),
                ) {
                    if (onZoomOut != null) {
                        EmptyActionPill("Zoom out", primary = true, tag = "reinventedPulse.empty.zoomOut", onClick = onZoomOut)
                    }
                    if (onWidenTime != null && widenLabel != null) {
                        EmptyActionPill(
                            label = widenLabel,
                            primary = onZoomOut == null,
                            tag = "reinventedPulse.empty.widenTime",
                            onClick = onWidenTime,
                        )
                    }
                    if (onCreate != null) {
                        EmptyActionPill("Post here", primary = false, tag = "reinventedPulse.empty.post", onClick = onCreate)
                    }
                }
            }
        }
    }
}

@Composable
private fun EmptyActionPill(
    label: String,
    primary: Boolean,
    tag: String,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .heightIn(min = 38.dp)
                .clip(CircleShape)
                .background(if (primary) PantopusColors.primary50 else PantopusColors.appSurface)
                .then(if (primary) Modifier else Modifier.border(1.dp, PantopusColors.appBorder, CircleShape))
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = label,
            fontSize = 13.5.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (primary) PantopusColors.primary600 else PantopusColors.appText,
        )
    }
}

/** The band's words where the distance band changes, at the list's left edge like "Alive right now". */
@Composable
private fun BandLine(row: ReinventedRow.Band) {
    Text(
        text = row.band.label,
        fontSize = 12.sp,
        fontWeight = FontWeight.Bold,
        color = PantopusColors.appTextSecondary,
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s3)
                .padding(top = Spacing.s1)
                .semantics { heading() }
                .testTag("reinventedPulse.band.${row.band.band}"),
    )
}

/** A post that stays: its status line over today's Pulse card, in a border. */
@Composable
private fun PostThatStays(
    row: ReinventedRow.Post,
    list: ReinventedListActions,
    standsOut: Boolean,
) {
    val card = row.card
    val actions = list.cards
    val travel = row.travel
    val origin = LocalWindowOrigin.current
    val rowKey = row.key
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier =
            Modifier
                .padding(horizontal = Spacing.s3)
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .standsOut(standsOut, shape)
                .testTag("reinventedPulse.post.${card.id}"),
    ) {
        Text(
            text = reinventedStatus(card),
            fontSize = 12.5.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.primary600,
            modifier = Modifier.padding(horizontal = Spacing.s4).padding(top = Spacing.s3).testTag("reinventedPulse.status.${card.id}"),
        )
        // Who carried it here, who passed it on, or an Eyes-on Ask's window (CONTRACT 8f).
        PulseTravelLine(travel, Modifier.padding(horizontal = Spacing.s4).padding(top = 2.dp))
        val going = { actions.onReact(card.id) }
        PulsePostCard(
            content = card,
            modifier = Modifier.windowOriginFocus(rowKey),
            onTap = { origin.openFrom(rowKey) { actions.onOpen(card.id) } },
            onPrimaryReaction = going,
            onRSVP = going.takeIf { card.attendees != null },
            onReact = { emoji -> actions.onChooseReaction(card.id, emoji) },
            onOverflow = { actions.onOptions(card.id) }.takeIf { profilePostHasOptions(card) },
            onToggleSave = { actions.onToggleSave(card.id) },
            onToggleRepost = { actions.onToggleRepost(card.id) },
            // The author's photo and name open their profile, as in today's Pulse.
            onOpenAuthor = card.authorLink?.let { link -> list.onOpenAuthor?.let { open -> { open(link) } } },
            onOpenQuoted = { id -> origin.openFrom(rowKey) { actions.onOpenQuoted(id) } },
            // The line above has said the kind.
            showsKind = false,
        )
        PulsePassItOn(card.id, travel, list.viewer)
    }
}

/** A Moment its author kept: a post that stays, in the bordered look, under "Kept · stays". */
@Composable
private fun KeptCard(
    cell: ReinventedCell,
    hooks: ReinventedTileHooks,
) {
    val moment = cell.moment
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier =
            Modifier
                .padding(horizontal = Spacing.s3)
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(bottom = Spacing.s3)
                .testTag("reinventedPulse.kept.${moment.id}"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            // A Retake's row (CONTRACT 8e) says so; it opens the whole Retake.
            text = moment.shownRetake?.tag ?: moment.shownConvergence?.tag ?: moment.shownPinboard?.tag ?: "Kept · stays",
            fontSize = 12.5.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.primary600,
            modifier = Modifier.padding(horizontal = Spacing.s3).padding(top = Spacing.s3),
        )
        ReinventedMomentLead(cell, hooks, Modifier.padding(horizontal = Spacing.s3), kept = true)
    }
}

/** A Moment's picture: a photo, a video's poster, or a text card on its background (its words smaller in a tile). */
@Composable
internal fun MomentPicture(
    moment: MomentDto,
    modifier: Modifier,
    textSize: TextUnit = 22.sp,
    textPadding: Dp = Spacing.s5,
) {
    if (moment.kind == "text") {
        Box(
            modifier = modifier.momentCardGradient(MomentCardBackground.fromWire(moment.background)).padding(textPadding),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = moment.text.orEmpty(),
                fontSize = textSize,
                fontWeight = FontWeight.Bold,
                color = Color.White,
                textAlign = TextAlign.Center,
                maxLines = 8,
                overflow = TextOverflow.Ellipsis,
            )
        }
        return
    }
    val video = moment.kind == "video"
    val url = if (video) moment.posterUrl ?: moment.mediaUrl else moment.mediaUrl
    val key = if (video) MomentImages.posterKey(moment.id) else MomentImages.mediaKey(moment.id)
    val request = rememberMomentImage(url, key)
    Box(modifier = modifier.background(PantopusColors.appSurfaceRaised)) {
        if (request != null) {
            AsyncImage(model = request, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        }
    }
}

/** The point everyone sees for a Moment; none for one with no place. */
internal fun momentPoint(moment: MomentDto): ReinventedPoint? {
    if (moment.noLocation) return null
    val lat = moment.latitude ?: return null
    val lng = moment.longitude ?: return null
    return ReinventedPoint(lat, lng)
}

private const val ROWS_BEFORE_END = 4

/** The chip whose list draws "Eyes on near you" over it. */
private const val ASK_CHIP = "ask"
private const val SPOTS_CHIP = "spots"
