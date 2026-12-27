@file:Suppress("LongMethod", "LongParameterList", "MagicNumber", "CyclomaticComplexMethod")
@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package app.pantopus.android.ui.screens.profile.sources

import android.app.Activity
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsControllerCompat
import app.pantopus.android.ui.components.CutoutBand
import app.pantopus.android.ui.components.NavigationMenuButton
import app.pantopus.android.ui.screens.moments.components.momentsRing
import app.pantopus.android.ui.screens.profile.ProfileAvatar
import app.pantopus.android.ui.screens.profile.profileLargeText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

/*
 * The profile with sources, drawn from the server's blocks (boards 1–4, 12, 13). The page's chrome (the hero, the tab
 * bar, the bars) is the app's; everything in it is the server's, in its order (contract §0). The actions under the
 * name, the sheets and the owner's extras are today's (`PublicProfileScreen`), passed in as slots, so Connect,
 * Message, the Connect sheet, Edit profile, Preview as, tips, the account list and Log out work exactly as they do.
 *
 * On a phone the header is a full-bleed hero (phone profile spec, option C): no card around it, the sky edge to edge
 * and up under the status bar and the bar's round glass controls, the bar turning solid once the sky has gone under it,
 * and the tab bar flush under the hero. The first tab's lead blocks (Says, Known for…) sit below the tab bar.
 */

/** The card the boards draw every block on (`.card`). */
internal fun Modifier.sourcesCard(shape: Shape = RoundedCornerShape(20.dp)): Modifier =
    this
        .fillMaxWidth()
        .clip(shape)
        .background(PantopusColors.appSurface)
        .border(1.dp, PantopusColors.appBorder, shape)

/** The page's insets (`.pad`): 16 dp at the sides, 12 dp between cards. */
private val PAGE_SIDE = 16.dp
private val PAGE_GAP = 12.dp

/** The bar laid over the page: 48 dp controls and a little air (its height until it is measured). */
private val BAR_HEIGHT = 52.dp

/** The sky seen under the bar (spec §2: about 76); the bar turns solid once all but the last 24 of it has gone under. */
private val SKY_BELOW_BAR = 76.dp
private val SKY_LEFT_WHEN_SOLID = 24.dp

/**
 * How much of the person's own picture shows under the bar: more than of the sky, near the shape the iPhone shows it in,
 * and on a wide window more still, or a tablet would show only a strip of it.
 */
private val COVER_BELOW_BAR = 118.dp
private val COVER_BELOW_BAR_MOST = 280.dp

private fun coverBelowBar(
    pageWidth: Dp,
    barHeight: Dp,
): Dp = (pageWidth * 0.42f - barHeight).coerceIn(COVER_BELOW_BAR, COVER_BELOW_BAR_MOST)

/** The sky in a preview, whose banner sits above the page (the web's phone band). */
private val PREVIEW_SKY = 120.dp
private val PREVIEW_COVER = 170.dp

/** The mark around the portrait: 140, 120 at the largest text sizes; the portrait is 88 of its 140. */
private val MARK = 140.dp
private val MARK_LARGE_TEXT = 120.dp
private const val PORTRAIT_RATIO = 88f / 140f

/** The bar's round glass controls over the sky (as the business page's floating controls). */
private val GLASS = 34.dp
private const val GLASS_ALPHA = 0.32f

/** Darker over a person's own picture, which can be white where a sky never is. */
private const val GLASS_ALPHA_ON_COVER = 0.55f

/** Block kinds that lead the first tab, right under the tab bar (DECISIONS 11-23, boards 1, 2, 4). */
private fun ProfileBlock.leads(): Boolean =
    when (this) {
        // The wall opens the tab; KnownForHidden stands where Known for would be (the owner's row when every line is
        // hidden).
        is ProfileBlock.Wall,
        is ProfileBlock.Says,
        is ProfileBlock.KnownFor,
        is ProfileBlock.KnownForHidden,
        is ProfileBlock.InCommon,
        is ProfileBlock.Doors,
        -> true
        else -> false
    }

/** The hero's lines: the first tab's untitled `lines` block that comes first (`key_lines`). */
private fun ProfilePageTab.keyLines(): ProfileBlock.Lines? =
    (blocks.firstOrNull { !it.waitsForOwner() } as? ProfileBlock.Lines)?.takeIf {
        it.title == null || it.id == "key_lines"
    }

/** What waits for the owner (notices, "Lines for you", cards left): drawn first on the first tab, under the tab bar. */
internal fun ProfileBlock.waitsForOwner(): Boolean =
    this is ProfileBlock.Notice || this is ProfileBlock.LinesForYou || this is ProfileBlock.Cards

/** What the page around the blocks needs from today's screen. */
internal class SourcesFrameSlots(
    /** Above the page, when it has no [bar]: a preview's banner. */
    val topBar: @Composable () -> Unit,
    /** Under the name: today's actions for this relationship, the owner's Edit profile + Preview as, or a preview's note. */
    val headerActions: @Composable () -> Unit,
    /**
     * What only the owner sees (their tips), as the web's `afterHeader`: on the first tab, after its lead blocks (Says,
     * Known for…); nothing for anyone else.
     */
    val afterHeader: @Composable () -> Unit = {},
    /** The pinned posts row (today's), where the `pinned_posts` block stands. */
    val pinnedPosts: @Composable () -> Unit,
    /** After the last block of the first tab: the owner's "Your account" and Log out; nothing for anyone else. */
    val pageEnd: @Composable () -> Unit = {},
    /**
     * The owner's own Work tools after Work's blocks ("Add or remove pieces", where today's Work tab had Add portfolio
     * item). With it, the owner always has a Work tab, as today; null for anyone else.
     */
    val workEnd: (@Composable () -> Unit)? = null,
    /**
     * Phase 2: the owner's way in at the top of Work (their offers and "Add a piece", board 10). With it, too, the
     * owner always has a Work tab; null for anyone else.
     */
    val workStart: (@Composable () -> Unit)? = null,
    /**
     * The owner's own Record: what they saved (`SavedRecordCard`), after the chart and before the record's lines. With it
     * the owner always has a Record tab; null for anyone else.
     */
    val recordSaved: (@Composable () -> Unit)? = null,
    /** Share this page; null leaves it out. (The top bar carries it; Work and Record keep that bar.) */
    val onShare: (() -> Unit)?,
    val onBack: () -> Unit,
    /**
     * A tap on the top of the page: the picture there on the whole screen or, on your own page without one, setting it
     * up. Null where there is nothing to open.
     */
    val onOpenCover: ((ProfileCoverTop) -> Unit)? = null,
    /**
     * The bar laid over the page on every tab (spec §9): your own page's ☰ (or ✕, Back) and a visitor's Back, then
     * Shake hands, Share and ⋯. Null in a preview, whose banner ([topBar]) sits above the page instead.
     */
    val bar: SourcesBar? = null,
)

/** What the bar over the page carries (spec §5, §9), each control left out when null. */
internal class SourcesBar(
    /** ☰, the side menu (your own page on the bar's Profile tab); null puts Back, or ✕ with [closes], there. */
    val onMenu: (() -> Unit)?,
    val onBack: () -> Unit,
    /** ✕ rather than Back: your own page opened as a cover. */
    val closes: Boolean = false,
    val backTag: String,
    /** Shake hands, while the page's actions offer it, and what TalkBack calls it. */
    val onShakeHands: (() -> Unit)? = null,
    val shakeHandsLabel: String = "Shake hands",
    val onShare: (() -> Unit)? = null,
    val shareLabel: String = "Share",
    val shareTag: String = "profileSources.share",
    /** ⋯: follow, block, report and the rest. */
    val onMore: (() -> Unit)? = null,
    val tag: String? = null,
)

/**
 * The page. [selectedTab] is a tab key; an unknown or missing one falls back to the first tab. [month] is the month
 * opened on the Record chart (its lit year and wedge).
 */
@Composable
internal fun ProfileSourcesFrame(
    page: ProfilePage,
    selectedTab: String?,
    onSelectTab: (String) -> Unit,
    slots: SourcesFrameSlots,
    actions: SourcesBlockActions,
    month: RecordMonth? = null,
    /** The bar's Profile tab tapped again (your own page): back to the top of the page; the open tab stays, as on iPhone. */
    scrollToTop: Flow<Unit>? = null,
    /** Something is open over the page (a piece, an editor): the status bar is the app's own again. */
    covered: Boolean = false,
) {
    val ownerWork = slots.workEnd != null || slots.workStart != null
    val ownerRecord = slots.recordSaved != null
    val tabs = remember(page.tabs, ownerWork, ownerRecord) { tabsWithOwnerRecord(page, tabsWithOwnerWork(page, ownerWork), ownerRecord) }
    val tab = tabs.firstOrNull { it.key == selectedTab } ?: tabs.firstOrNull()
    val first = tab == null || tab == tabs.firstOrNull()
    val scroll = rememberScrollState()
    val density = LocalDensity.current
    val bar = slots.bar
    val place = page.header.place
    val cover = page.header.cover
    val hasTop = place != null || cover != null
    var pageWidthPx by remember { mutableIntStateOf(0) }
    val pageWidth = with(density) { pageWidthPx.toDp() }
    // The bar lies over the page: the sky runs on under it, and the tabs pin under it. Its height once laid out.
    var barHeightPx by remember { mutableIntStateOf(with(density) { BAR_HEIGHT.roundToPx() }) }
    val overBar = if (bar != null) barHeightPx else 0
    val barHeight = with(density) { overBar.toDp() }
    // Where the tab bar sits in the page: once it scrolls under the top bar, a copy stays there (as on iPhone).
    var tabBarY by remember { mutableIntStateOf(-1) }
    // The bottoms of the name and of the bar on screen: the small picture and name show in the bar once the name is under it.
    var nameBottom by remember { mutableFloatStateOf(Float.MAX_VALUE) }
    var barBottom by remember { mutableFloatStateOf(0f) }
    // A tab picked here (the tab bar, "On record") brings the tab bar to the top, as the web and iPhone do.
    var picked by remember { mutableStateOf(false) }
    val select: (String) -> Unit = { key ->
        picked = true
        onSelectTab(key)
    }
    LaunchedEffect(tab?.key) {
        if (picked || !first) {
            val y = snapshotFlow { tabBarY }.first { it >= 0 }
            val under = if (bar != null) barHeightPx else 0
            scroll.scrollTo(minOf((y - under).coerceAtLeast(0), scroll.maxValue))
        }
        picked = false
    }
    LaunchedEffect(scrollToTop) {
        scrollToTop?.collect { scroll.animateScrollTo(0) }
    }
    val belowBar = if (cover != null) coverBelowBar(pageWidth, barHeight) else SKY_BELOW_BAR
    val solidAfterPx = with(density) { (belowBar - SKY_LEFT_WHEN_SOLID).toPx() }
    // The picture or the sky is under the bar until it has scrolled away beneath it (as on iPhone); with neither the bar is always solid.
    val onSky by remember(hasTop, solidAfterPx) { derivedStateOf { hasTop && scroll.value < solidAfterPx } }
    val scrolled by remember { derivedStateOf { scroll.value > 0 } }
    val headerGone by remember { derivedStateOf { nameBottom < barBottom } }
    val tabBarPassed by remember(overBar) { derivedStateOf { tabBarY >= 0 && scroll.value > tabBarY - overBar } }
    // How the top stands here, for framing a picture to it; the shape a picture has it in, also while the sky is there.
    val large = profileLargeText()
    val coverHeight = if (bar != null) barHeight + coverBelowBar(pageWidth, barHeight) else PREVIEW_COVER
    val coverTop =
        ProfileCoverTop(
            shape = if (pageWidthPx == 0) 2.4f else pageWidth / coverHeight,
            mark = if (pageWidthPx == 0) 0.34f else (if (large) MARK_LARGE_TEXT else MARK) / pageWidth,
        )
    val coverTone = rememberCoverTone(cover.takeIf { bar != null }, coverTop.shape)
    if (bar != null && hasTop) {
        val tone = if (cover != null) coverTone else place?.let { profileSky(it.sky).colors.top }
        SkyUnderStatusBar(
            color = tone.takeIf { onSky && !covered },
            // A bright picture keeps the clock dark; the sky's own colours are all deep enough for a light one.
            darkIcons = cover != null && tone != null && tone.luminance() > 0.4f,
        )
    }
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .background(PantopusColors.appBg)
                .onSizeChanged { pageWidthPx = it.width }
                .testTag("profileSources"),
    ) {
        // A preview's banner sits above the page; the bar on your own page and on someone else's lies over it.
        if (bar == null) slots.topBar()
        Box(Modifier.fillMaxSize()) {
            Column(
                modifier =
                    Modifier
                        .fillMaxSize()
                        .verticalScroll(scroll),
            ) {
                PageTop(
                    page = page,
                    tab = tab,
                    tabs = tabs,
                    onSelectTab = select,
                    slots = slots,
                    actions = actions,
                    barHeight = barHeight,
                    coverTop = coverTop,
                    coverHeight = coverHeight,
                    onNamePlaced = { nameBottom = it },
                    onTabBarPlaced = { tabBarY = it },
                )
                TabBody(page = page, tab = tab, first = first, tabs = tabs, slots = slots, actions = actions, month = month)
                Spacer(Modifier.height(40.dp))
            }
            if (tabs.size > 1 && tabBarPassed) {
                SourcesTabBar(
                    tabs = tabs,
                    selected = tab?.key,
                    onSelect = select,
                    modifier = Modifier.align(Alignment.TopCenter).offset(y = barHeight),
                )
            }
            if (bar != null) {
                SourcesTopBar(
                    bar = bar,
                    header = page.header,
                    onSky = onSky,
                    glassAlpha = if (cover != null) GLASS_ALPHA_ON_COVER else GLASS_ALPHA,
                    // The pinned tabs draw their own line under the bar.
                    hairline = !onSky && scrolled && !(tabs.size > 1 && tabBarPassed),
                    showTitle = headerGone,
                    modifier =
                        Modifier
                            .align(Alignment.TopCenter)
                            .onSizeChanged { barHeightPx = it.height }
                            .onGloballyPositioned { barBottom = it.boundsInRoot().bottom },
                )
            }
        }
    }
}

private const val WORK_TAB = "work"
private const val RECORD_TAB = "record"

/** The same, plus an empty Record tab at the end for an owner whose page has none yet: what they saved is there. */
private fun tabsWithOwnerRecord(
    page: ProfilePage,
    tabs: List<ProfilePageTab>,
    ownerRecord: Boolean,
): List<ProfilePageTab> =
    if (!ownerRecord || page.tabs.isEmpty() || tabs.any { it.key == RECORD_TAB }) {
        tabs
    } else {
        tabs + ProfilePageTab(RECORD_TAB, "Record", emptyList())
    }

/** The server's tabs, plus an empty Work tab right after the first one for an owner whose page has none yet. */
private fun tabsWithOwnerWork(
    page: ProfilePage,
    ownerWork: Boolean,
): List<ProfilePageTab> {
    if (!ownerWork || page.tabs.any { it.key == WORK_TAB } || page.tabs.isEmpty()) return page.tabs
    return listOf(page.tabs.first(), ProfilePageTab(WORK_TAB, "Work", emptyList())) + page.tabs.drop(1)
}

/** The first tab's lead blocks, split off once: the hero's key lines, the notices, the lead blocks, the rest. */
private class FirstTabParts(
    tab: ProfilePageTab?,
) {
    val keyLines = tab?.keyLines()

    // Notices (things waiting for the owner that this app can't show yet) come first on the first tab.
    val notices = tab?.blocks.orEmpty().filter { it.waitsForOwner() }
    private val rest = tab?.blocks.orEmpty().filterNot { it.waitsForOwner() }.let { if (keyLines != null) it.drop(1) else it }
    val leading = rest.takeWhile { it.leads() }
    val after = rest.drop(leading.size)
}

/** What stays over every tab: the hero, then the tab bar flush under it (spec §8). */
@Composable
private fun PageTop(
    page: ProfilePage,
    tab: ProfilePageTab?,
    tabs: List<ProfilePageTab>,
    onSelectTab: (String) -> Unit,
    slots: SourcesFrameSlots,
    actions: SourcesBlockActions,
    /** The bar laid over the page (0 with a preview's banner above it instead). */
    barHeight: Dp,
    coverTop: ProfileCoverTop,
    coverHeight: Dp,
    onNamePlaced: (Float) -> Unit,
    onTabBarPlaced: (Int) -> Unit,
) {
    val parts = remember(tabs.firstOrNull()) { FirstTabParts(tabs.firstOrNull()) }
    val record = tabs.firstOrNull { it.key == "record" }
    Hero(
        page = page,
        keyLines = parts.keyLines,
        onOpenRecord = record?.let { { onSelectTab(it.key) } },
        headerActions = slots.headerActions,
        actions = actions,
        barHeight = barHeight,
        coverHeight = coverHeight,
        onOpenCover = slots.onOpenCover?.let { open -> { open(coverTop) } },
        onNamePlaced = onNamePlaced,
    )
    if (tabs.size > 1) {
        SourcesTabBar(
            tabs = tabs,
            selected = tab?.key,
            onSelect = onSelectTab,
            modifier = Modifier.onGloballyPositioned { onTabBarPlaced(it.positionInParent().y.toInt()) },
        )
    }
}

/**
 * The picked tab's blocks, the page's footer, then the owner's account list. The first tab opens with what waits for
 * the owner, its lead blocks (Says, Known for…) and the owner's tips, then the rest of its blocks (spec §8).
 */
@Composable
private fun TabBody(
    page: ProfilePage,
    tab: ProfilePageTab?,
    first: Boolean,
    tabs: List<ProfilePageTab>,
    slots: SourcesFrameSlots,
    actions: SourcesBlockActions,
    month: RecordMonth?,
) {
    val parts = remember(tabs.firstOrNull()) { FirstTabParts(tabs.firstOrNull()) }
    Column(
        modifier = Modifier.fillMaxWidth().padding(start = PAGE_SIDE, end = PAGE_SIDE, top = PAGE_GAP),
        verticalArrangement = Arrangement.spacedBy(PAGE_GAP),
    ) {
        if (first) {
            SourcesBlocks(blocks = parts.notices, page = page, actions = actions, slots = slots)
            SourcesBlocks(blocks = parts.leading, page = page, actions = actions, slots = slots)
            slots.afterHeader()
            SourcesBlocks(blocks = parts.after, page = page, actions = actions, slots = slots)
        } else if (tab != null) {
            if (tab.key == WORK_TAB) slots.workStart?.invoke()
            val saved = slots.recordSaved.takeIf { tab.key == RECORD_TAB }
            // What the owner saved comes after the chart, before the record's lines.
            val (opening, rest) = tab.blocks.partition { saved != null && it is ProfileBlock.RecordChart }
            SourcesBlocks(blocks = opening, page = page, actions = actions, slots = slots, month = month)
            saved?.invoke()
            SourcesBlocks(blocks = rest, page = page, actions = actions, slots = slots, month = month)
            if (tab.key == WORK_TAB) slots.workEnd?.invoke()
            // Board 12 ends the record with how to read its lines.
            if (tab.blocks.any { it is ProfileBlock.RecordChart }) HowToReadLines(firstName = page.header.firstName)
        }
        page.footer?.let { FooterLine(it) }
    }
    Spacer(Modifier.height(28.dp))
    // After the page, whichever tab is open (the web's `afterPage`, iPhone's own-page parts).
    slots.pageEnd()
}

/** Says and Known for share one card when they stand together (board 1); every other block is its own card. */
@Composable
private fun SourcesBlocks(
    blocks: List<ProfileBlock>,
    page: ProfilePage,
    actions: SourcesBlockActions,
    slots: SourcesFrameSlots,
    month: RecordMonth? = null,
) {
    var i = 0
    while (i < blocks.size) {
        val block = blocks[i]
        val next = blocks.getOrNull(i + 1)
        if (block is ProfileBlock.Says && next is ProfileBlock.KnownFor) {
            SaysAndKnownForCard(says = block, knownFor = next, actions = actions)
            i += 2
        } else if (block is ProfileBlock.WorkRings && next is ProfileBlock.Pieces && !next.pinned) {
            // Board 7: the work line and the list of pieces are one card, with the year chips and All / Did / Built.
            WorkLineCard(
                rings = block,
                list = next,
                known = page.workPieces(),
                firstName = page.header.firstName,
                open = { link -> link?.takeIf { actions.interactive }?.let { { actions.onOpenLink(it) } } },
            )
            i += 2
        } else {
            SourcesBlock(block = block, page = page, actions = actions, slots = slots, month = month)
            i += 1
        }
    }
}

/**
 * The hero (board 1, phone profile spec §1–7): one full-width surface from the top of the page to the tab bar. The
 * person's own picture, or the sky, edge to edge (up under the bar), the mark around the portrait half over it, the
 * name, the headline, the city and its clock with how this viewer sees the page, the actions, the record strip and the
 * key lines. With no picture and no place, the mark starts just under the bar.
 */
@Composable
private fun Hero(
    page: ProfilePage,
    keyLines: ProfileBlock.Lines?,
    onOpenRecord: (() -> Unit)?,
    headerActions: @Composable () -> Unit,
    actions: SourcesBlockActions,
    barHeight: Dp,
    /** The top's height with the person's own picture in it. */
    coverHeight: Dp,
    /** A tap on the top (the picture there, or setting one up). */
    onOpenCover: (() -> Unit)?,
    /** The name's bottom on screen, as the page scrolls. */
    onNamePlaced: (Float) -> Unit,
) {
    val header = page.header
    val large = profileLargeText()
    val markSize = if (large) MARK_LARGE_TEXT else MARK
    // The year the record starts: the rings' first year, or as many years back as the summary counts.
    val since = header.rings.from.takeIf { it > 0 } ?: (header.rings.now.year - page.summary.years + 1)
    Column(
        modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        val place = header.place
        val mark: @Composable () -> Unit = {
            ProfileRingMark(
                rings = header.rings,
                contentDescription = "${header.name}'s photo, in rings: on record since $since",
                size = markSize,
                portraitRatio = PORTRAIT_RATIO,
                // The mark opens the record, as the strip does; the portrait keeps its own tap (Moments).
                modifier =
                    if (onOpenRecord != null) {
                        Modifier
                            .clip(CircleShape)
                            .clickable(onClickLabel = "Open the record", role = Role.Button, onClick = onOpenRecord)
                            .testTag("profileSources.mark")
                    } else {
                        Modifier.testTag("profileSources.mark")
                    },
            ) {
                ProfileAvatar(
                    name = header.name,
                    photoUrl = header.portraitUrl,
                    seed = header.userId,
                    size = markSize * PORTRAIT_RATIO,
                    // The portrait sits inside the whole mark: the Moments ring only, no outer mark ring.
                    modifier =
                        Modifier.momentsRing(
                            header.userId.takeIf { page.previewAs == null },
                            stroke = 2.dp,
                            gap = 1.5.dp,
                            withMark = false,
                        ),
                )
            }
        }
        val cover = header.cover
        // The picture couldn't be opened: the sky stands in for it.
        var coverFailed by remember(cover?.url) { mutableStateOf(false) }
        val own = page.isOwner && page.previewAs == null
        val doorLabel =
            when {
                cover == null -> "Add a picture to the top of your profile"
                own -> "Open your picture at the top"
                else -> "Open ${header.firstName}'s picture at the top"
            }
        if (cover != null || place != null) {
            // The top runs under the bar (76 of the sky below it, more of a picture); the mark sits half over it.
            val topHeight =
                when {
                    cover != null -> coverHeight
                    barHeight <= 0.dp -> PREVIEW_SKY
                    else -> barHeight + SKY_BELOW_BAR
                }
            Box(Modifier.fillMaxWidth().height(topHeight + markSize / 2)) {
                if (cover != null && (!coverFailed || place == null)) {
                    ProfileCoverBand(
                        cover = cover,
                        height = topHeight,
                        onFail = { coverFailed = true },
                        modifier = Modifier.align(Alignment.TopCenter),
                    )
                } else if (place != null) {
                    ProfileSkyBand(
                        sky = profileSky(place.sky),
                        height = topHeight,
                        modifier = Modifier.align(Alignment.TopCenter),
                        underBar = barHeight,
                    )
                }
                if (onOpenCover != null) {
                    ProfileCoverDoor(
                        label = doorLabel,
                        add = cover == null,
                        camera = own,
                        onOpen = onOpenCover,
                        modifier = Modifier.align(Alignment.TopCenter).fillMaxWidth().height(topHeight),
                    )
                }
                Box(Modifier.align(Alignment.BottomCenter)) { mark() }
            }
        } else {
            Spacer(Modifier.height(barHeight + if (barHeight > 0.dp) 8.dp else 16.dp))
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
                mark()
                if (onOpenCover != null) ProfileCoverStart(doorLabel, onOpenCover, Modifier.align(Alignment.TopEnd).padding(end = 8.dp))
            }
        }
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .padding(start = 20.dp, end = 20.dp, top = 6.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(
                text = header.name,
                style = SourcesType.name,
                textAlign = TextAlign.Center,
                modifier =
                    Modifier
                        .semantics { heading() }
                        .testTag("profileSources.name")
                        .onGloballyPositioned { onNamePlaced(it.boundsInRoot().bottom) },
            )
            header.headline?.let {
                Text(text = it, style = SourcesType.secondary.copy(fontSize = 15.sp, lineHeight = 21.sp), textAlign = TextAlign.Center)
            }
            // The owner's own page says nothing about how it is seen; a preview says its audience's phrase.
            PlaceLine(place = place, seenAs = header.seenAs?.takeIf { !page.isOwner })
            if (page.isOwner) {
                header.accountName?.takeIf { it != header.name }?.let { account ->
                    Text(
                        text = "Your account name, $account, stays private.",
                        style = SourcesType.caption,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.padding(top = 4.dp).testTag("profileSources.accountName"),
                    )
                }
            }
        }
        Box(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 16.dp)) { headerActions() }
        if (page.summary.totalMonths > 0) {
            RecordStrip(
                summary = page.summary,
                since = since,
                onOpenRecord = onOpenRecord,
                modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 14.dp),
            )
        }
        if (keyLines != null) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 14.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                keyLines.lines.forEach { line -> InkLineRow(line = line, onOpen = line.link?.let { { actions.onOpenLink(it) } }) }
            }
        }
        Spacer(Modifier.height(16.dp))
    }
}

/**
 * Under the headline, one centred line that wraps at large text: "Camas, WA · 7:32 AM" (the clock keeps running from
 * the city's time zone), and for anyone but the owner how they see the page, a small sunken pill after a "·".
 */
@Composable
private fun PlaceLine(
    place: ProfilePlace?,
    seenAs: String?,
) {
    if (place == null && seenAs == null) return
    FlowRow(
        modifier = Modifier.fillMaxWidth().padding(top = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        place?.let {
            val clock = rememberCityClock(it)
            Text(
                text = listOfNotNull(it.label, clock).joinToString(" · "),
                style = SourcesType.secondary.copy(fontWeight = FontWeight.Medium),
                textAlign = TextAlign.Center,
                modifier = Modifier.align(Alignment.CenterVertically).testTag("profileSources.place"),
            )
        }
        if (place != null && seenAs != null) {
            Text(text = "·", style = SourcesType.secondary, modifier = Modifier.align(Alignment.CenterVertically).clearAndSetSemantics { })
        }
        seenAs?.let { SeenAsPill(it, Modifier.align(Alignment.CenterVertically)) }
    }
}

/** "Seen as a connection": how this page was drawn for the viewer, a small sunken pill with the eye. */
@Composable
private fun SeenAsPill(
    text: String,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier =
            modifier
                .clip(RoundedCornerShape(50))
                .background(PantopusColors.appSurfaceSunken)
                .padding(horizontal = 8.dp, vertical = 3.dp)
                .testTag("profileSources.seenAs"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        PantopusIconImage(icon = PantopusIcon.Eye, contentDescription = null, size = 12.dp, tint = PantopusColors.appTextSecondary)
        Text(text = text, style = SourcesType.caption.copy(fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextSecondary))
    }
}

/** The city's clock, kept running from its time zone; the server's time when there is no zone. */
@Composable
private fun rememberCityClock(place: ProfilePlace): String? {
    val zone = remember(place.zone) { place.zone?.let { runCatching { ZoneId.of(it) }.getOrNull() } }
    var now by remember(zone) { mutableStateOf(zone?.let { ZonedDateTime.now(it) }) }
    LaunchedEffect(zone) {
        if (zone == null) return@LaunchedEffect
        while (true) {
            now = ZonedDateTime.now(zone)
            delay((60 - (now?.second ?: 0)) * 1_000L)
        }
    }
    return now?.format(CLOCK) ?: place.time
}

private val CLOCK = DateTimeFormatter.ofPattern("h:mm a", Locale.US)

/**
 * The record strip (spec §6): "On record since 2023" with Record › when there is a Record tab, the ink meter, and the
 * inks' months on one line. The whole strip is one button that opens the Record tab.
 */
@Composable
private fun RecordStrip(
    summary: ProfileSummary,
    since: Int,
    onOpenRecord: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    val spoken =
        (listOf("On record since $since") + summary.inkMonths().map { (ink, months) -> "${ink.word}, ${monthsInWords(months)}" })
            .joinToString(". ")
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(PantopusColors.appSurfaceSunken)
                .then(
                    if (onOpenRecord != null) {
                        Modifier.clickable(onClickLabel = "Open the record", role = Role.Button, onClick = onOpenRecord)
                    } else {
                        Modifier
                    },
                ).semantics(mergeDescendants = true) { contentDescription = spoken }
                .padding(horizontal = 12.dp, vertical = 10.dp)
                .testTag("profileSources.recordWell"),
    ) {
        // Said once, in [spoken].
        val large = profileLargeText()
        Column(Modifier.clearAndSetSemantics { }, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val sinceRow: @Composable (Modifier) -> Unit = { modifier ->
                Row(modifier, verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = "On record since $since",
                        style = SourcesType.secondary.copy(fontWeight = FontWeight.SemiBold, color = PantopusColors.appText),
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    Spacer(Modifier.width(4.dp))
                    PantopusIconImage(icon = PantopusIcon.Info, contentDescription = null, size = 13.dp, tint = PantopusColors.appTextMuted)
                }
            }
            val record: @Composable () -> Unit = {
                if (onOpenRecord != null) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Record", style = SourcesType.link.copy(fontSize = 12.sp, lineHeight = 16.sp))
                        PantopusIconImage(
                            icon = PantopusIcon.ChevronRight,
                            contentDescription = null,
                            size = 13.dp,
                            tint = PantopusColors.primary600,
                        )
                    }
                }
            }
            // At the largest text sizes "Record ›" goes under the year instead of squeezing it (as on iPhone).
            if (large) {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    sinceRow(Modifier)
                    record()
                }
            } else {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    sinceRow(Modifier.weight(1f))
                    record()
                }
            }
            InkMeter(summary, seenWidth = 4.dp)
            InkCounts(summary, stacked = large)
        }
    }
}

/** The tab bar (`.tabs`): the person's first name, Work, Record, as the server sends them; 48 dp tall. */
@Composable
internal fun SourcesTabBar(
    tabs: List<ProfilePageTab>,
    selected: String?,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (tabs.size < 2) return
    Column(modifier.fillMaxWidth().background(PantopusColors.appSurface)) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
        Row(Modifier.fillMaxWidth()) {
            tabs.forEach { tab ->
                val on = tab.key == (selected ?: tabs.first().key)
                Box(
                    modifier =
                        Modifier
                            .weight(1f)
                            .heightIn(min = 48.dp)
                            .clickable(role = Role.Tab) { onSelect(tab.key) }
                            .semantics {
                                this.selected = on
                                role = Role.Tab
                            }.testTag("profileSources.tab.${tab.key}"),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = tab.title,
                        style =
                            SourcesType.rowTitle.copy(
                                color = if (on) PantopusColors.primary600 else PantopusColors.appTextSecondary,
                            ),
                        textAlign = TextAlign.Center,
                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 12.dp),
                    )
                    if (on) {
                        Box(
                            Modifier
                                .align(Alignment.BottomCenter)
                                .fillMaxWidth()
                                .height(2.dp)
                                .background(PantopusColors.profileRecordNow),
                        )
                    }
                }
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
    }
}

/** "<First name> chose what this page shows." Every page opened by a link ends with it (rule 4.3). */
@Composable
private fun FooterLine(text: String) {
    Text(
        text = text,
        style = SourcesType.caption,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).testTag("profileSources.footer"),
    )
}

/**
 * The bar laid over the page (spec §9): ☰ or Back/✕ on the left; Shake hands, Share and ⋯ on the right. While the sky is
 * under it, it is clear and its controls are round glass buttons; once the sky has gone under it, it turns solid (the
 * hero's surface, a hairline once the page moves) with plain controls, and the small portrait and name show once the
 * hero has scrolled away.
 */
@Composable
private fun SourcesTopBar(
    bar: SourcesBar,
    header: ProfilePageHeader,
    onSky: Boolean,
    /** How dark the controls' glass is over the top. */
    glassAlpha: Float,
    hairline: Boolean,
    showTitle: Boolean,
    modifier: Modifier = Modifier,
) {
    val glass by animateFloatAsState(if (onSky) 1f else 0f, tween(150), label = "profileBarGlass")
    val titleAlpha by animateFloatAsState(if (showTitle) 1f else 0f, tween(150), label = "profileBarTitle")
    val line by animateFloatAsState(if (hairline) 1f else 0f, tween(150), label = "profileBarLine")
    val tint = lerp(PantopusColors.appText, PantopusColors.appTextInverse, glass)
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .background(PantopusColors.appSurface.copy(alpha = 1f - glass))
                .then(bar.tag?.let { Modifier.testTag(it) } ?: Modifier),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().heightIn(min = BAR_HEIGHT).padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (bar.onMenu != null) {
                NavigationMenuButton(
                    onClick = bar.onMenu,
                    testTag = "profile.menu",
                    modifier = Modifier.glassBehind(glass, glassAlpha),
                    tint = tint,
                )
            } else {
                SourcesBarButton(
                    icon = if (bar.closes) PantopusIcon.X else PantopusIcon.ChevronLeft,
                    label = if (bar.closes) "Close" else "Back",
                    glass = glass,
                    glassAlpha = glassAlpha,
                    tint = tint,
                    onClick = bar.onBack,
                    testTag = bar.backTag,
                    iconSize = 22.dp,
                )
            }
            // Decorative: the page's heading says the name.
            Row(
                modifier = Modifier.weight(1f).padding(horizontal = 4.dp).alpha(titleAlpha).clearAndSetSemantics { },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
            ) {
                if (titleAlpha > 0f) {
                    ProfileAvatar(name = header.name, photoUrl = header.portraitUrl, seed = header.userId, size = 26.dp)
                    Text(
                        text = header.name,
                        style = SourcesType.title.copy(fontSize = 16.sp),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                }
            }
            bar.onShakeHands?.let {
                SourcesBarButton(
                    icon = PantopusIcon.QrCode,
                    label = bar.shakeHandsLabel,
                    glass = glass,
                    glassAlpha = glassAlpha,
                    tint = tint,
                    onClick = it,
                    testTag = "profileShakeHands",
                )
            }
            bar.onShare?.let {
                SourcesBarButton(
                    icon = PantopusIcon.Share,
                    label = bar.shareLabel,
                    glass = glass,
                    glassAlpha = glassAlpha,
                    tint = tint,
                    onClick = it,
                    testTag = bar.shareTag,
                )
            }
            bar.onMore?.let {
                SourcesBarButton(
                    icon = PantopusIcon.MoreHorizontal,
                    label = "More: share, follow, block or report",
                    glass = glass,
                    glassAlpha = glassAlpha,
                    tint = tint,
                    onClick = it,
                    testTag = "publicProfileMore",
                )
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder.copy(alpha = line)))
    }
}

/** One of the bar's controls: a 48 dp target, drawn as a round glass button over the sky ([glass] 1) or plain (0). */
@Composable
private fun SourcesBarButton(
    icon: PantopusIcon,
    label: String,
    glass: Float,
    glassAlpha: Float,
    tint: Color,
    onClick: () -> Unit,
    testTag: String,
    iconSize: Dp = 19.dp,
) {
    Box(
        modifier =
            Modifier
                .size(48.dp)
                .glassBehind(glass, glassAlpha)
                .clip(CircleShape)
                .clickable(role = Role.Button, onClick = onClick)
                .semantics { contentDescription = label }
                .testTag(testTag),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = iconSize, tint = tint)
    }
}

/** The round glass behind a bar control while the sky is under the bar: the app's text colour at [alpha] (32 %). */
private fun Modifier.glassBehind(
    glass: Float,
    alpha: Float,
): Modifier =
    if (glass <= 0f) {
        this
    } else {
        drawBehind { drawCircle(PantopusColors.appText.copy(alpha = alpha * glass), radius = GLASS.toPx() / 2) }
    }

/** The page painting the band behind the status bar now: only it gives the band back (a page pushed over another paints first). */
private object SkyBandOwner {
    var token: Any? = null

    /** Paints the band in [color], with light icons unless [darkIcons], and takes it as [token]'s. */
    fun paint(
        controller: WindowInsetsControllerCompat,
        color: Color,
        darkIcons: Boolean,
        token: Any,
    ) {
        controller.isAppearanceLightStatusBars = darkIcons
        CutoutBand.color = color
        this.token = token
    }
}

/**
 * While the sky is under the status bar ([color], its top colour): light status-bar icons, and the band behind the
 * status bar in the sky's colour, so the sky runs on up to the top of the screen. Null, or leaving the page, gives the
 * app's own band and dark icons back (the app is edge to edge and always light), unless another profile page has
 * painted the band since. Something else giving the band back while the sky shows (the Moments viewer closing over the
 * page, a page above this one going away) paints it again.
 */
@Composable
internal fun SkyUnderStatusBar(
    color: Color?,
    darkIcons: Boolean = false,
) {
    val view = LocalView.current
    val controller = remember(view) { (view.context as? Activity)?.window?.let { WindowCompat.getInsetsController(it, view) } }
    val token = remember(color) { Any() }
    DisposableEffect(controller, color) {
        if (controller != null && color != null) SkyBandOwner.paint(controller, color, darkIcons, token)
        onDispose {
            if (controller != null && SkyBandOwner.token === token) {
                // A screen that has painted its own band since (the Moments viewer's black) keeps it.
                if (CutoutBand.color == color) {
                    controller.isAppearanceLightStatusBars = true
                    CutoutBand.color = null
                }
                SkyBandOwner.token = null
            }
        }
    }
    if (controller != null && color != null) {
        LaunchedEffect(controller, color) {
            snapshotFlow { CutoutBand.color }.collect { if (it == null) SkyBandOwner.paint(controller, color, darkIcons, token) }
        }
    }
}

/** A small round tile with an icon (`.tile`), in a lane's colours or the quiet grey. */
@Composable
internal fun SourcesTile(
    icon: PantopusIcon,
    background: Color,
    tint: Color,
    size: Dp = 36.dp,
) {
    Box(
        modifier = Modifier.size(size).clip(RoundedCornerShape(9.dp)).background(background).clearAndSetSemantics { },
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 18.dp, tint = tint)
    }
}

/** Says a description for TalkBack on a decorative drawing that carries meaning. */
internal fun Modifier.described(text: String): Modifier = semantics { contentDescription = text }
