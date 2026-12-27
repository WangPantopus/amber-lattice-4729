package app.pantopus.android.ui.screens.place.today.magazine

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.aroundyou.AroundYouMagazineDto
import app.pantopus.android.data.api.models.aroundyou.MagazineTopicDto
import app.pantopus.android.data.api.models.aroundyou.StoryCardDto
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.autopilot.ideas.RightNowCard
import app.pantopus.android.ui.screens.feed.pulse.PulsePostCardContent
import app.pantopus.android.ui.screens.place.today.AroundYouLists
import app.pantopus.android.ui.screens.place.today.AroundYouListsUi
import app.pantopus.android.ui.screens.root.ScrollAwayHeaderPage
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/*
 * Around you as a local magazine (founder, 2026-12-02; `CONTRACT.md` §4): under Today's big At home | Around you
 * switch, the topic chips, the alert strip, the lead story, the "Around <Town> & <County>" rows, the Coming up and Across
 * <State> shelves, the coverage footer, then Earlier by day for as long as there are stories. A chip shows its own list;
 * a tap on a story opens the Story Reader (pushed on a phone, on the right of the 2-pane split on a tablet or an unfolded
 * foldable). Twins: iOS `AroundYouMagazineView.swift`, web `AroundYouMagazine.tsx`.
 */

// More is asked for when this many rows, or fewer, are left under the last one showing.
private const val ROWS_BEFORE_END = 4

/** A run of a list's stories under one day ("" for a list without days). */
private data class StoryDay(
    val day: String,
    val stories: List<StoryCardDto>,
)

@Composable
@Suppress("LongParameterList", "LongMethod", "CyclomaticComplexMethod")
internal fun AroundYouMagazine(
    magazine: AroundYouMagazineDto,
    top: Dp,
    nowMs: Long,
    cards: List<PulsePostCardContent>,
    lists: AroundYouListsUi?,
    /** The topics muted a moment ago (shown at once while the server saves them); null: the magazine's own. */
    pendingMuted: Set<String>?,
    /** The story the 2-pane reader shows (its row is highlighted); null on a phone. */
    selectedStoryId: String?,
    actions: MagazineActions,
    modifier: Modifier = Modifier,
    listState: LazyListState = rememberLazyListState(),
    rightNow: RightNowCard? = null,
) {
    ScrollAwayHeaderPage(listState)
    val muted = pendingMuted ?: magazine.mutedTopics.toSet()
    val visible: (StoryCardDto) -> Boolean = { story -> story.topic !in muted }
    val chips = remember(magazine.topics, muted) { magazine.topics.filter { !it.muted && it.id !in muted } }
    val state = lists?.state ?: AroundYouLists.State()
    val offered = chips.any { it.id == state.id }
    val selected = if (offered) state.id else AroundYouLists.ALL
    // A chip the place no longer offers (a muted topic, another place) falls back to All.
    LaunchedEffect(offered, state.id) {
        if (!offered && state.id != AroundYouLists.ALL) lists?.onSelect?.invoke(AroundYouLists.ALL)
    }
    val all = selected == AroundYouLists.ALL
    // Another chip is another list: it starts at its top, under the chips.
    var showing by remember { mutableStateOf(selected) }
    LaunchedEffect(selected) {
        if (showing != selected) {
            showing = selected
            listState.scrollToItem(0)
        }
    }
    val byPost = remember(cards) { cards.associateBy { it.id } }
    val counts: (StoryCardDto) -> StoryCounts = { story -> countsOf(story, byPost[story.postId ?: story.post?.id]) }
    val lead = magazine.lead?.takeIf(visible)
    val rows = remember(magazine.stories, muted) { magazine.stories.filter(visible) }
    val stateStories = remember(magazine.acrossState, muted) { magazine.acrossState.filter(visible) }
    val shownIds = remember(lead, rows, stateStories) { (listOfNotNull(lead) + rows + stateStories).map { it.id }.toSet() }
    val dated = selected != AroundYouLists.EVENTS && selected != AroundYouLists.TALKED
    val days =
        remember(state.stories, shownIds, selected, muted, nowMs / DAY_MS) {
            val out = mutableListOf<StoryDay>()
            for (story in state.stories.filter { visible(it) && !(all && it.id in shownIds) }) {
                val day = if (dated) dayHeading(story.publishedAt, nowMs) else ""
                val last = out.lastOrNull()
                if (last != null && last.day == day) {
                    out[out.lastIndex] = last.copy(stories = last.stories + story)
                } else {
                    out += StoryDay(day, listOf(story))
                }
            }
            out.toList()
        }
    val listed = days.sumOf { it.stories.size }
    // The order the reader moves through: what this list shows, top to bottom.
    val order =
        remember(lead, rows, stateStories, days, all) {
            (if (all) listOfNotNull(lead) + rows + stateStories else emptyList()) + days.flatMap { it.stories }
        }
    val open: (StoryCardDto) -> Unit = { story -> actions.onOpenStory(story, order) }
    val canAsk = chips.isNotEmpty() && lists != null
    val nearEnd by remember {
        derivedStateOf {
            val info = listState.layoutInfo
            (info.visibleItemsInfo.lastOrNull()?.index ?: -1) >= info.totalItemsCount - 1 - ROWS_BEFORE_END
        }
    }
    LaunchedEffect(nearEnd, selected, state.pages, state.canReadMore, canAsk) {
        if (canAsk && nearEnd && state.canReadMore) lists?.onMore?.invoke()
    }
    val town = magazine.placeLabel.substringBefore(',').trim()
    val frontEmpty = lead == null && rows.isEmpty() && stateStories.isEmpty() && magazine.upcoming.isEmpty()
    // A place whose own sources have nothing yet still has its area's and state's: say so above them.
    val nothingLocal = !frontEmpty && lead?.isLocal() != true && rows.none { it.isLocal() }
    val narrow = LocalConfiguration.current.screenWidthDp < SHELF_FULL_WIDTH_DP
    LazyColumn(
        state = listState,
        modifier = modifier.fillMaxSize().background(PantopusColors.appBg).testTag("aroundYouMagazine"),
        contentPadding = PaddingValues(top = top, bottom = 48.dp),
    ) {
        // Its place is always there, empty without a card: the list holds on to its first item, so one added over it later
        // would stand out of sight. With nothing over the list (a tablet) an empty item counts as gone, so it keeps a hair.
        item(key = "rightNow") {
            if (rightNow != null) {
                Box(Modifier.fillMaxWidth().heightIn(min = 1.dp)) {
                    rightNow.takeUnless { it.below }?.content?.invoke(
                        Modifier.padding(horizontal = 16.dp).padding(top = 4.dp, bottom = 14.dp),
                    )
                }
            }
        }
        if (chips.size > 1) {
            item(key = "chips") { MagazineChips(chips, selected) { id -> lists?.onSelect?.invoke(id) } }
        }
        if (all) {
            magazine.alert?.let { alert ->
                item(key = "alert") {
                    val opens = alert.storyId != null || !alert.url.isNullOrBlank()
                    MagazineAlertStrip(
                        alert,
                        onOpen = { actions.onOpenAlert(alert) }.takeIf { opens },
                        modifier = Modifier.padding(top = Spacing.s4),
                    )
                }
            }
            if (nothingLocal) {
                item(key = "nothingLocal") {
                    MagazineNothingLocal(
                        town = town.ifBlank { "you" },
                        wider = widerPhrase(lead, rows, stateStories, magazine.stateLabel),
                        modifier = Modifier.padding(top = Spacing.s4),
                    )
                }
            }
            if (lead != null) {
                item(key = "leadHeading") {
                    MagazineSectionHeading(
                        title = "Lead story · ${lead.placeLabel.ifBlank { magazine.placeLabel }}",
                        trailing = lead.updatedLabel(nowMs),
                        trailingColor = PantopusColors.primary600,
                        modifier = Modifier.padding(top = Spacing.s5, bottom = Spacing.s2),
                    )
                }
                item(key = "lead_${lead.id}") {
                    MagazineLeadCard(
                        lead,
                        counts(lead),
                        selected = lead.id == selectedStoryId,
                        onOpen = { open(lead) },
                        menu = actions.menu,
                    )
                }
            }
            if (rows.isNotEmpty()) {
                item(key = "rowsHeading") {
                    MagazineSectionHeading(
                        title = aroundHeading(town.ifBlank { "you" }, magazine, rows),
                        modifier = Modifier.padding(top = Spacing.s6, bottom = Spacing.s2),
                    )
                }
                storyRows("rows", rows, nowMs, counts, selectedStoryId, open, actions.menu)
            }
            // It came while someone was reading: under the first stories, so nothing moves.
            val late = rightNow?.takeIf { it.below }?.content
            val storiesFirst = lead != null || rows.isNotEmpty()
            if (storiesFirst) lateRightNow(late)
            if (magazine.upcoming.isNotEmpty()) {
                item(key = "upcoming") {
                    Column(modifier = Modifier.padding(top = Spacing.s6), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                        MagazineSectionHeading(title = "Coming up around ${town.ifBlank { "you" }}", trailing = "Local calendars")
                        LazyRow(
                            contentPadding = PaddingValues(horizontal = Spacing.s4),
                            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
                            modifier = Modifier.testTag("aroundYouComingUp"),
                        ) {
                            items(magazine.upcoming, key = { it.id }) { item ->
                                MagazineUpcomingCard(
                                    item = item,
                                    onOpen = { actions.onOpenUpcoming(item) }.takeIf { item.storyId != null || !item.url.isNullOrBlank() },
                                    onAddToCalendar = { actions.onAddToCalendar(item) },
                                )
                            }
                        }
                    }
                }
            }
            // No stories yet: what comes up is what they are reading.
            if (!storiesFirst) lateRightNow(late)
            if (stateStories.isNotEmpty()) {
                item(key = "acrossState") {
                    Column(modifier = Modifier.padding(top = Spacing.s6), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                        MagazineSectionHeading(title = "Across ${magazine.stateLabel?.takeIf { it.isNotBlank() } ?: "the state"}")
                        if (stateStories.size == 1 || !narrow) {
                            Column(
                                modifier = Modifier.padding(horizontal = Spacing.s4),
                                verticalArrangement = Arrangement.spacedBy(Spacing.s3),
                            ) {
                                stateStories.forEach { story ->
                                    MagazineStateCard(
                                        story,
                                        selected = story.id == selectedStoryId,
                                        onOpen = { open(story) },
                                        modifier = Modifier.fillMaxWidth(),
                                    )
                                }
                            }
                        } else {
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = Spacing.s4),
                                horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
                                modifier = Modifier.testTag("aroundYouAcrossState"),
                            ) {
                                items(stateStories, key = { it.id }) { story ->
                                    MagazineStateCard(
                                        story,
                                        selected = story.id == selectedStoryId,
                                        onOpen = { open(story) },
                                        modifier = Modifier.width(300.dp),
                                    )
                                }
                            }
                        }
                    }
                }
            }
            // Nothing on the front page: say so, also above older stories (web parity), which follow under Earlier.
            if (frontEmpty) {
                item(key = "empty") {
                    MagazineEmpty(
                        modifier = Modifier.testTag("aroundYouEmpty"),
                        title =
                            if (muted.isNotEmpty()) {
                                "Nothing new outside your muted topics"
                            } else {
                                "Nothing new around ${town.ifBlank { "you" }} yet"
                            },
                        body =
                            if (muted.isNotEmpty()) {
                                "Muted topics stay hidden here and in your Morning and Evening Briefings. Change them in Topics."
                            } else {
                                "Local stories show here as outlets and public agencies publish them. Pull down to check again."
                            },
                    )
                }
            }
            if (magazine.coverage.isNotEmpty()) {
                item(key = "coverage") { MagazineCoverageFooter(magazine.coverage, modifier = Modifier.padding(top = Spacing.s6)) }
            }
        }
        days.forEachIndexed { index, day ->
            val heading =
                when {
                    all && day.day.isNotEmpty() -> "Earlier · ${day.day}"
                    all -> "Earlier"
                    else -> day.day
                }
            if (heading.isNotEmpty()) {
                item(key = "day_${selected}_$index") {
                    MagazineSectionHeading(
                        heading,
                        modifier = Modifier.padding(top = Spacing.s6, bottom = Spacing.s2).testTag("aroundYouDay_$index"),
                    )
                }
            } else if (index == 0) {
                item(key = "top_$selected") { Box(Modifier.height(Spacing.s4)) }
            }
            storyRows("day_${selected}_$index", day.stories, nowMs, counts, selectedStoryId, open, actions.menu)
        }
        if (canAsk) magazineFoot(selected, chips, state, listed, onRetry = { lists?.onMore?.invoke() })
    }
}

/** "Right now", come while someone was reading. */
private fun LazyListScope.lateRightNow(card: (@Composable (Modifier) -> Unit)?) {
    if (card == null) return
    item(key = "rightNowBelow") { card(Modifier.padding(horizontal = 16.dp).padding(top = Spacing.s6)) }
}

/** A day's (or a section's) rows in one rounded card, a hairline between rows. */
private fun LazyListScope.storyRows(
    group: String,
    stories: List<StoryCardDto>,
    nowMs: Long,
    counts: (StoryCardDto) -> StoryCounts,
    selectedStoryId: String?,
    open: (StoryCardDto) -> Unit,
    menu: StoryMenuActions,
) {
    stories.forEachIndexed { index, story ->
        item(key = "${group}_${story.id}") {
            val first = index == 0
            val last = index == stories.lastIndex
            Column(modifier = Modifier.padding(horizontal = Spacing.s4).groupedPiece(first, last)) {
                MagazineStoryRow(story, counts(story), nowMs, selected = story.id == selectedStoryId, onOpen = { open(story) }, menu = menu)
                if (!last) {
                    Box(
                        Modifier.fillMaxWidth().padding(horizontal = Spacing.s4).height(1.dp).background(PantopusColors.appBorderSubtle),
                    )
                }
            }
        }
    }
}

/** What follows a list: that it is being read, that a read failed, that it is empty, or that it has ended. */
private fun LazyListScope.magazineFoot(
    selected: String,
    chips: List<MagazineTopicDto>,
    state: AroundYouLists.State,
    listed: Int,
    onRetry: () -> Unit,
) {
    val all = selected == AroundYouLists.ALL
    when {
        state.failed ->
            // Under All a failed read of the earlier stories says nothing until there are some: the page is whole.
            if (!all || listed > 0) {
                item(key = "foot_failed") {
                    FootNote(
                        if (listed > 0) "Couldn’t load more. Try again" else "Couldn’t load this list. Try again",
                        Modifier.clickable(role = Role.Button, onClick = onRetry).testTag("aroundYouRetry"),
                    )
                }
            }
        state.loading ->
            if (!all && listed == 0) {
                item(key = "foot_loading_rows") { LoadingRows() }
            } else if (listed > 0) {
                item(key = "foot_loading") { FootNote("Loading…", Modifier.testTag("aroundYouLoading")) }
            }
        !all && state.pages > 0 && listed == 0 -> {
            val (title, body) = emptyListWords(selected, chips.firstOrNull { it.id == selected }?.label.orEmpty())
            item(key = "foot_empty") { MagazineEmpty(title = title, body = body, modifier = Modifier.testTag("aroundYouListEmpty")) }
        }
        !state.hasMore && state.pages > 1 && listed > 0 ->
            item(key = "foot_end") { FootNote("That’s everything so far.", Modifier.testTag("aroundYouEnd")) }
    }
}

/** What a chip's empty list says: its title and the line under it. */
private fun emptyListWords(
    selected: String,
    label: String,
): Pair<String, String> =
    when (selected) {
        AroundYouLists.TALKED -> "No one has replied yet" to "Open a story and be the first to add a helpful local note."
        AroundYouLists.EVENTS -> "No events on the calendars this week" to "Try All, or check back later."
        else -> "Nothing in ${label.ifBlank { "this topic" }} right now" to "Try All, or check back later."
    }

/** The chips over the magazine: which list shows (only those the server sends, muted ones left out). */
@Composable
private fun MagazineChips(
    chips: List<MagazineTopicDto>,
    selected: String,
    onSelect: (String) -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(top = Spacing.s2)
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = Spacing.s4)
                .selectableGroup()
                .testTag("aroundYouLists"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        chips.forEach { chip ->
            val active = chip.id == selected
            val shape = RoundedCornerShape(Radii.pill)
            Text(
                text = chip.label,
                fontSize = 14.sp,
                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                color = if (active) PantopusColors.appTextInverse else PantopusColors.appTextStrong,
                maxLines = 1,
                modifier =
                    Modifier
                        .clip(shape)
                        .background(if (active) PantopusColors.primary600 else PantopusColors.appSurface)
                        .border(1.dp, if (active) PantopusColors.primary600 else PantopusColors.appBorder, shape)
                        .testTag("aroundYouList_${chip.id}")
                        .selectable(selected = active, role = Role.RadioButton) { onSelect(chip.id) }
                        .clearAndSetSemantics { contentDescription = chip.label }
                        .padding(horizontal = 14.dp, vertical = 9.dp),
            )
        }
    }
}

/** The calm empty state: a title and a line, in a card. */
@Composable
private fun MagazineEmpty(
    title: String,
    body: String,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(Radii.xl2)
    Column(
        modifier =
            modifier
                .padding(horizontal = Spacing.s4)
                .padding(top = Spacing.s5)
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(horizontal = Spacing.s5, vertical = Spacing.s8)
                .semantics(mergeDescendants = true) {},
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(icon = PantopusIcon.FileText, contentDescription = null, size = 28.dp, tint = PantopusColors.primary600)
        Text(
            title,
            fontFamily = EditorialSerif,
            fontSize = 20.sp,
            lineHeight = 26.sp,
            color = PantopusColors.appText,
            textAlign = TextAlign.Center,
            modifier = Modifier.semantics { heading() },
        )
        Text(body, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary, textAlign = TextAlign.Center)
    }
}

/** A story from the town or its county (not the wider metro area or the state). */
private fun StoryCardDto.isLocal(): Boolean = geoTier == "place" || geoTier == "county"

/**
 * The rows' heading (CONTRACT §7a, the web's `aroundHeading`): "Around Camas & Clark County" ("Around Clark County" when
 * the edition is the county itself). A thin edition's rows may hold no story of its own place: then they are titled by
 * what they are ("Nearby", or "Top stories across Iowa"), each row naming its place, never an "Around <Town>" with
 * nothing from the town.
 */
private fun aroundHeading(
    town: String,
    magazine: AroundYouMagazineDto,
    rows: List<StoryCardDto>,
): String {
    val state = magazine.stateLabel?.takeIf { it.isNotBlank() } ?: "the state"
    if (rows.none { it.isLocal() }) {
        return when {
            rows.all { it.geoTier == "state" } -> "Top stories across $state"
            rows.any { it.geoTier == "state" } -> "Nearby & across $state"
            else -> "Nearby"
        }
    }
    val county =
        magazine.coverage
            .firstOrNull { it.tier == "county" }
            ?.label
            ?.substringBefore(',')
            ?.trim()
            ?.takeIf { it.isNotBlank() && !it.equals(town, ignoreCase = true) }
    return if (county != null) "Around $town & $county" else "Around $town"
}

/** "Here’s what’s happening across Iowa": where a thin edition's stories come from instead (the web's `widerPhrase`). */
private fun widerPhrase(
    lead: StoryCardDto?,
    rows: List<StoryCardDto>,
    stateStories: List<StoryCardDto>,
    stateLabel: String?,
): String {
    val cards = listOfNotNull(lead) + rows
    val metro = cards.any { it.geoTier == "metro" }
    val state = stateStories.isNotEmpty() || cards.any { it.geoTier == "state" }
    val name = stateLabel?.takeIf { it.isNotBlank() } ?: "the state"
    return when {
        metro && state -> "Here’s what’s happening nearby and across $name."
        metro -> "Here’s what’s happening nearby."
        state -> "Here’s what’s happening across $name."
        else -> "Here’s what’s coming up."
    }
}

/** "Nothing new around Corning yet. Here’s what’s happening across Iowa." above a thin edition's wider stories. */
@Composable
private fun MagazineNothingLocal(
    town: String,
    wider: String,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(Radii.xl)
    Text(
        text =
            androidx.compose.ui.text.buildAnnotatedString {
                pushStyle(androidx.compose.ui.text.SpanStyle(fontWeight = FontWeight.SemiBold, color = PantopusColors.appText))
                append("Nothing new around $town yet.")
                pop()
                append(" ")
                append(wider)
            },
        fontSize = 13.sp,
        lineHeight = 19.sp,
        color = PantopusColors.appTextSecondary,
        modifier =
            modifier
                .padding(horizontal = Spacing.s4)
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
                .testTag("aroundYouNothingLocal"),
    )
}

@Composable
private fun FootNote(
    text: String,
    modifier: Modifier = Modifier,
) {
    Text(
        text = text,
        fontSize = 13.sp,
        color = PantopusColors.appTextSecondary,
        textAlign = TextAlign.Center,
        modifier = modifier.fillMaxWidth().padding(horizontal = Spacing.s5, vertical = Spacing.s4),
    )
}

/** Rows that shimmer while a chip's first page is read, the shape of what comes. */
@Composable
private fun LoadingRows() {
    val shape = RoundedCornerShape(Radii.xl2)
    Column(
        modifier =
            Modifier
                .padding(horizontal = Spacing.s4)
                .padding(top = Spacing.s4)
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(Spacing.s4)
                .semantics { contentDescription = "Loading stories" }
                .testTag("aroundYouLoadingRows"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s5),
    ) {
        repeat(LOADING_ROWS) {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                Shimmer(width = 140.dp, height = 12.dp)
                Shimmer(width = 280.dp, height = 18.dp)
                Shimmer(width = 220.dp, height = 18.dp)
                Shimmer(width = 180.dp, height = 12.dp)
            }
        }
    }
}

private const val LOADING_ROWS = 3
private const val DAY_MS = 86_400_000L

/** Below this width the Across <State> cards scroll sideways; above it they stack. */
private const val SHELF_FULL_WIDTH_DP = 600
