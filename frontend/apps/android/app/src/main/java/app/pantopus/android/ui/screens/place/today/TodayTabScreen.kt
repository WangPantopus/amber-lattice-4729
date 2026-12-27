package app.pantopus.android.ui.screens.place.today

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.core.perf.ReportContentShown
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.ai.AIScreenContext
import app.pantopus.android.data.api.models.aroundyou.StoryCardDto
import app.pantopus.android.data.api.models.homes.OwnershipClaimDto
import app.pantopus.android.ui.components.CreateAskButton
import app.pantopus.android.ui.components.ErrorState
import app.pantopus.android.ui.components.MessagesButton
import app.pantopus.android.ui.components.NavigationMenuButton
import app.pantopus.android.ui.components.NotificationsButton
import app.pantopus.android.ui.components.OfflineBanner
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.RefreshFailedLine
import app.pantopus.android.ui.components.RefreshNotice
import app.pantopus.android.ui.components.RefreshOnStoreChange
import app.pantopus.android.ui.components.ShopSearchButton
import app.pantopus.android.ui.components.StatusChip
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.guidance.GuidanceScreen
import app.pantopus.android.ui.guidance.GuidanceSpot
import app.pantopus.android.ui.guidance.GuidanceSpotFacts
import app.pantopus.android.ui.guidance.LocalGuidance
import app.pantopus.android.ui.screens.autopilot.ideas.IdeaChoices
import app.pantopus.android.ui.screens.autopilot.ideas.ideaAnswerOver
import app.pantopus.android.ui.screens.autopilot.ideas.rememberRightNow
import app.pantopus.android.ui.screens.crewday.mine.TodayCrewDays
import app.pantopus.android.ui.screens.crewday.mine.TodayCrewDaysActions
import app.pantopus.android.ui.screens.dispatch.WhatDoYouNeedCard
import app.pantopus.android.ui.screens.homes.HomeCopyLifecycle
import app.pantopus.android.ui.screens.homes.reviewSentence
import app.pantopus.android.ui.screens.mailbox.cards.ChristmasCardDoorsViewModel
import app.pantopus.android.ui.screens.mailbox.cards.ChristmasCountdownCard
import app.pantopus.android.ui.screens.mailbox.cards.ChristmasToday
import app.pantopus.android.ui.screens.mailbox.cards.daysToChristmas
import app.pantopus.android.ui.screens.mailbox.cards.showsChristmasCountdown
import app.pantopus.android.ui.screens.place.PlaceVerifyBanner
import app.pantopus.android.ui.screens.place.components.placeCard
import app.pantopus.android.ui.screens.place.detail.AgendaActions
import app.pantopus.android.ui.screens.place.detail.LocalPlaceDetailRetry
import app.pantopus.android.ui.screens.place.detail.PickupJourney
import app.pantopus.android.ui.screens.place.detail.PlaceTodayDetailContent
import app.pantopus.android.ui.screens.place.detail.SkySharePantopus
import app.pantopus.android.ui.screens.place.detail.TodayAlertsCheck
import app.pantopus.android.ui.screens.place.detail.TodayHouse
import app.pantopus.android.ui.screens.place.detail.TodayTabParts
import app.pantopus.android.ui.screens.place.detail.needsYouTaskIds
import app.pantopus.android.ui.screens.place.detail.placeDetailAddress
import app.pantopus.android.ui.screens.place.detail.rememberMinuteClock
import app.pantopus.android.ui.screens.place.today.magazine.TodayLocalBriefsCard
import app.pantopus.android.ui.screens.place.today.magazine.localBriefsOf
import app.pantopus.android.ui.screens.place.today.magazine.reader.StoryReaderPlaceholder
import app.pantopus.android.ui.screens.place.today.magazine.readerLink
import app.pantopus.android.ui.screens.plans.today.PlansTodayActions
import app.pantopus.android.ui.screens.plans.today.PlansTodayCards
import app.pantopus.android.ui.screens.plans.today.PlansTodayUi
import app.pantopus.android.ui.screens.plans.today.PlansTodayViewModel
import app.pantopus.android.ui.screens.root.MailBadgeViewModel
import app.pantopus.android.ui.screens.root.PullToRefreshUnderHeader
import app.pantopus.android.ui.screens.root.ScrollAwayHeaderLayout
import app.pantopus.android.ui.screens.root.ScrollAwayHeaderPage
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val PLACEHOLDER_ROWS = 3

/** Today has something to show: its content, or the card for no place or a claim in review. */
private val TodayTabUiState.showsContent: Boolean
    get() = this is TodayTabUiState.Loaded || this == TodayTabUiState.NoPlace || this is TodayTabUiState.ClaimInReview

/**
 * The Today tab root (Wedge v2 D2). Four states: loading placeholders,
 * a claim prompt when there is no place yet, the Today group with the
 * address calendar (a claim in review's public view under its status),
 * and an error with retry. [onOpenPlace] opens this home's Place
 * dashboard (the Ballot P0 card's "Open your ballot").
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
@Suppress("LongParameterList", "LongMethod", "CyclomaticComplexMethod")
fun TodayTabScreen(
    onClaim: () -> Unit,
    onOpenPlace: ((homeId: String) -> Unit)? = null,
    /** "Check claim status" on a claim in review: the claim's Waiting Room, by its Home's id. */
    onCheckClaim: (homeId: String) -> Unit = {},
    plans: PlansTodayActions? = null,
    /** Crew Day beside the plan cards: a visit that needs the person or is close, else a day coming to their street. */
    crewDays: TodayCrewDaysActions? = null,
    onAsk: ((AIScreenContext) -> Unit)? = null,
    /** The side menu, on every tab (founder decision 2026-10-20); null hides the button. */
    onOpenMenu: (() -> Unit)? = null,
    /** An agenda task's existing detail page, by its Home. */
    onOpenTask: (homeId: String, taskId: String) -> Unit = { _, _ -> },
    /** The Today tab tapped again while Today is its root: back to the top. */
    scrollToTop: Flow<Unit>? = null,
    /** Place's "Next step: Add radon test information" for this Home: the setup opens on the radon question once. */
    radonHomeId: String? = null,
    /** The radon question was opened, or this Today can't open it (another place): the request ends. */
    onRadonShown: () -> Unit = {},
    /** Place's "See it in Today" for this Home: "Coming up at home" shows with the next pickup's entry lit, once. */
    pickupHomeId: String? = null,
    /** The entry was lit, or this Today can't show it (another place): the request ends. */
    onPickupShown: () -> Unit = {},
    /** The house on Today's flag and its "You have mail" row: the Mail tab, as tapping the tab does. */
    onOpenMail: () -> Unit = {},
    /** A Needs you row's link (AI assistant phase 3), opened with the deep-link router. */
    onOpenLink: (String) -> Unit = DeepLinkRouter::handle,
    /** Share's "Or share in Pantopus": the Pulse composer or a chat with today's sky; null leaves them out. */
    skyShare: SkySharePantopus? = null,
    /** The Christmas countdown's Send a Christmas card: the card flow on the Mail tab; null leaves the countdown out. */
    onSendChristmasCard: (() -> Unit)? = null,
    /** "Type my address" and "Add your address" (TABCARD §4a): Place's address-first screen, not the Add Home steps. */
    onTypeAddress: () -> Unit = onClaim,
    /** An Around you post's page (its reply threads), over Today. */
    onOpenPost: (postId: String) -> Unit = {},
    /** "Repost with your words" on an Around you post: the Pulse composer with it quoted. Null leaves it out. */
    onQuotePost: ((postId: String) -> Unit)? = null,
    /** "Reply" on an Around you card: its post page with the reply box ready to type in. */
    onReplyPost: (postId: String) -> Unit = onOpenPost,
    /** A magazine story on a phone (or a narrow window): the Story Reader, pushed over Today. */
    onOpenStory: (storyId: String) -> Unit = {},
    /**
     * The live Story Reader on the right of the 2-pane split (tablets, unfolded foldables; `CONTRACT.md` §4): the story,
     * what Prev / Next opens, and what a mute from the reader does. Null: no split, stories open pushed.
     */
    storyPane: (@Composable (storyId: String, onOpenStory: (String) -> Unit, onMutedTopic: () -> Unit, modifier: Modifier) -> Unit)? = null,
    /** "What do you need?" (Track A 2A): the ask, for the Home Today shows (or none). Null leaves it out. */
    onAskWhatYouNeed: ((homeId: String?) -> Unit)? = null,
    /** Nav simplification (spec 2.1): the At home quick strip and Needs you's live rows; null: Today as it was. */
    quick: TodayQuickActions? = null,
    /** The simpler Today (`taken_care_of`) and the pages it opens; null: Today exactly as it was. */
    simpler: SimplerTodayRoutes? = null,
    viewModel: TodayTabViewModel = hiltViewModel(),
    needsYou: NeedsYouViewModel = hiltViewModel(),
    christmasCards: ChristmasCardDoorsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val locating by viewModel.locating.collectAsStateWithLifecycle()
    val locationRefused by viewModel.locationRefused.collectAsStateWithLifecycle()
    // Only the "Use my location" tap asks the system; once allowed (now or before), one fix is read.
    val context = LocalContext.current
    val locationQuestion =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
            if (results.values.any { it }) viewModel.useMyLocation() else viewModel.locationRefused()
        }
    val useMyLocation = {
        if (hasLocationPermission(context)) {
            viewModel.useMyLocation()
        } else {
            locationQuestion.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
        }
    }
    val agendaTasks by viewModel.agendaTasks.collectAsStateWithLifecycle()
    val needsYouItems by needsYou.items.collectAsStateWithLifecycle()
    val needsYouAnswered by needsYou.answered.collectAsStateWithLifecycle()
    // The simpler Today (`taken_care_of`): one Ask bar and one thing at a time, in the server's order.
    val simplerToday = simpler?.let { rememberSimplerToday(it, viewModel.shownHomeId, state != TodayTabUiState.Loading) }
    // "Finding things" (`finding_things`), only with the simpler Today: the first visit's four choices, and one idea over
    // Around you's news. Off, nothing is asked and the page is as it was.
    val ideas = rememberTodayIdeas(simpler)
    val cardsOpen by christmasCards.open.collectAsStateWithLifecycle()
    // One Plans read serves the agenda's plan rows and today's plan cards.
    val plansViewModel: PlansTodayViewModel? = plans?.let { hiltViewModel() }
    val plansUi = plansViewModel?.ui?.collectAsStateWithLifecycle()?.value
    // The house on Today (JOURNEYS section 3), while the server's switch is on for this account: read with the profile
    // every app open reads. Mail's count is the Mail tab's badge's.
    val houseOn = LocalGuidance.current?.repository?.state?.collectAsStateWithLifecycle()?.value?.todayHouse == true
    val mailBadge: MailBadgeViewModel? = if (houseOn && LaunchFeatures.mailbox) hiltViewModel() else null
    // "What do you need?" (Track A 2A), while the server has it on for this account: the same profile read keeps it.
    val dispatchOn = LocalGuidance.current?.repository?.state?.collectAsStateWithLifecycle()?.value?.dispatch == true
    val unopenedMail = mailBadge?.unopened?.collectAsStateWithLifecycle()?.value ?: 0
    val scroll = rememberScrollState()
    // Around you (2026-11-14): Today's second half for the place shown. Without something to show there is no switch,
    // and Today is the page it was.
    val around by viewModel.around.collectAsStateWithLifecycle()
    val aroundToast by viewModel.aroundToast.collectAsStateWithLifecycle()
    val aroundPlace = state.aroundPlace
    // Read again each time Today shows, so coming back from a post's page shows its replies and reactions.
    LifecycleResumeEffect(aroundPlace) {
        viewModel.readAround(aroundPlace)
        onPauseOrDispose {}
    }
    var half by rememberSaveable { mutableStateOf(TodayHalf.Home) }
    // The answer kept for this place draws the switch in Today's first frame, before the read above has started.
    val keptAround = remember(aroundPlace) { viewModel.keptAround(aroundPlace) }
    val aroundPage = (around ?: keptAround)?.takeIf { it.showsSwitch && aroundPlace != null }
    val showsAround = half == TodayHalf.Around && aroundPage != null
    // The magazine (2026-12-02): Topics, the 2-pane selection and mutes shown at once.
    val magazine = aroundPage?.magazine?.takeIf { showsAround }
    var topicsOpen by rememberSaveable { mutableStateOf(false) }
    val selectedStory by viewModel.selectedStory.collectAsStateWithLifecycle()
    val pendingMuted by viewModel.pendingMutedTopics.collectAsStateWithLifecycle()
    // At home's "Top local briefs around you": the shown place's own edition, its lead and top row (muted topics left out,
    // those muted a moment ago too), so a saved place or an area shows its own, and they follow the pull and the mutes.
    val shownEdition = aroundPage?.magazine
    // Today's long brief (2026-12-04): in place of the summary, with its once-only question. The stories it lists aren't
    // listed again under it.
    val dayBrief by viewModel.dayBrief.collectAsStateWithLifecycle()
    val briefQuestion by viewModel.briefQuestion.collectAsStateWithLifecycle()
    val briefStoryIds by viewModel.briefStoryIds.collectAsStateWithLifecycle()
    val listedInBrief = briefStoryIds.takeIf { dayBrief?.shows == true }.orEmpty()
    val localBriefs =
        remember(shownEdition, pendingMuted, listedInBrief) {
            shownEdition?.let { localBriefsOf(it, pendingMuted, listedInBrief) }.orEmpty()
        }
    val magazineList = rememberLazyListState()
    // A reader handed its story back to the split (see TodayTabViewModel.handOverStory): Around you shows it.
    val showAround by viewModel.showAround.collectAsStateWithLifecycle()
    LaunchedEffect(showAround) {
        if (showAround) {
            half = TodayHalf.Around
            viewModel.aroundShown()
        }
    }
    // The Today tab (the side menu marks it), for the guidance cards: card 3, its third line only with the switch.
    if (onOpenMenu != null) {
        GuidanceSpot(
            GuidanceSpotFacts(
                GuidanceScreen.Today,
                ready = state != TodayTabUiState.Loading,
                showsAroundYou = aroundPage != null,
                withoutPlace = state !is TodayTabUiState.Loaded,
            ),
        )
    }
    LaunchedEffect(scrollToTop, ideas?.today) {
        scrollToTop?.collect {
            // Today's own tab leaves an idea's page, too.
            ideas?.today?.close()
            scroll.animateScrollTo(0)
        }
    }
    LaunchedEffect(radonHomeId, state) {
        val shown = state
        if (radonHomeId != null && shown != TodayTabUiState.Loading &&
            (shown as? TodayTabUiState.Loaded)?.calendarHomeId != radonHomeId
        ) {
            onRadonShown()
        }
    }
    // A schedule saved on Place a moment ago: Today reads again, so the entry to light is there.
    // The entry is chosen only from that fresh read: a copy kept from before the save may still hold the old day.
    var pickupRead by remember { mutableStateOf(false) }
    LaunchedEffect(pickupHomeId) {
        pickupRead = false
        if (pickupHomeId != null) {
            half = TodayHalf.Home
            // The tab may not have come up yet: load() marks it shown, so the forced read runs.
            viewModel.load()
            viewModel.refresh(force = true)
            viewModel.refreshing.first { !it }
            pickupRead = true
        }
    }
    LaunchedEffect(pickupHomeId, state) {
        val shown = state
        if (pickupHomeId != null && shown != TodayTabUiState.Loading &&
            (shown as? TodayTabUiState.Loaded)?.calendarHomeId != pickupHomeId
        ) {
            onPickupShown()
        }
    }
    ReportContentShown("today", state.showsContent)
    val refreshing by viewModel.refreshing.collectAsStateWithLifecycle()
    val pullFailed by viewModel.pullFailed.collectAsStateWithLifecycle()
    // Coming back keeps what's on screen; the view model reads again only once it is out of date. Needs you too.
    HomeCopyLifecycle(
        load = {
            viewModel.load()
            if (simplerToday != null) simplerToday.appeared() else needsYou.load()
        },
        pause = viewModel::suspendContent,
    )
    // The switch went off with Today on show: the older Needs you hasn't been read yet.
    val simplerOn = simplerToday != null
    var simplerWasOn by remember { mutableStateOf(simplerOn) }
    LaunchedEffect(simplerOn) {
        if (simplerWasOn && !simplerOn) needsYou.load()
        simplerWasOn = simplerOn
    }
    RefreshOnStoreChange {
        viewModel.load()
        if (simplerToday != null) simplerToday.recheck() else needsYou.load()
    }
    val pullAll: () -> Unit = {
        viewModel.pull()
        if (simplerToday != null) simplerToday.pull() else needsYou.pull()
        viewModel.readAround(aroundPlace)
        // The open Around you list (a chip's, or the earlier stories) is read again with it.
        viewModel.aroundLists?.refresh()
    }
    // Pull to refresh, like iOS's Today tab (`.refreshable`): it always reads now, with the pull indicator
    // over the content instead of placeholders. The indicator shows only for a pull, not the first load.
    var pulled by remember { mutableStateOf(false) }
    LaunchedEffect(refreshing) { if (!refreshing) pulled = false }
    val placeNow = rememberMinuteClock(todayPlaceZone(state))
    val nowMs = placeNow.toInstant().toEpochMilli()
    // The day scrolls under the title, which slides away while it scrolls down and comes back near the top (founder
    // request 2026-11-07, as on iPhone).
    val splitWindow = windowFitsStorySplit()
    val rightNow = ideas?.let { rememberRightNow(it.around, it.routes, showing = showsAround, place = aroundPlace) }
    // Turned to the news: an answer still on its way doesn't open over it.
    LaunchedEffect(showsAround) { if (showsAround) ideas?.today?.close() }
    if (ideas != null && ideaAnswerOver(ideas.today, ideas.routes)) return
    BoxWithConstraints(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).then(simplerToday?.rests ?: Modifier)) {
        // Tablets and unfolded foldables read the magazine and a story side by side (the newspaper split), by the window's
        // size: the same rule as a pushed reader's, and steady while the tab bar slides away under a scroll.
        val twoPane = magazine != null && storyPane != null && splitWindow
        val listWidth = (maxWidth * LIST_SHARE).coerceIn(LIST_MIN_WIDTH, LIST_MAX_WIDTH)
        // The story on the right: the row tapped last, else the lead (or the first story).
        val paneStory = selectedStory ?: magazine?.let { it.lead ?: it.stories.firstOrNull() ?: it.acrossState.firstOrNull() }?.id
        // Before a tap the reader on the right moves through the whole edition, top to bottom.
        LaunchedEffect(twoPane, magazine) {
            if (twoPane && magazine != null && selectedStory == null) viewModel.useEdition(magazine.allStories)
        }
        // Folding (or a narrower window) while reading a story there keeps reading it, pushed: the story the pane showed,
        // the lead too when no row was tapped.
        var wasTwoPane by rememberSaveable { mutableStateOf(twoPane) }
        LaunchedEffect(twoPane) {
            if (wasTwoPane && !twoPane && showsAround) paneStory?.let(onOpenStory)
            wasTwoPane = twoPane
        }
        val openStory: (String, StoryCardDto?, List<StoryCardDto>) -> Unit =
            { id, card, order ->
                viewModel.openStory(id, card, order)
                if (!twoPane) onOpenStory(id)
            }
        Row(modifier = Modifier.fillMaxSize()) {
            ScrollAwayHeaderLayout(
                header = {
                    TodayHeader(
                        placeNow,
                        state,
                        onOpenMenu,
                        half.takeIf { aroundPage != null },
                        onHalf = { half = it },
                        edition =
                            magazine?.let { m ->
                                TodayEditionUi(
                                    line =
                                        listOf(m.placeLabel.ifBlank { aroundPage?.area.orEmpty() }, m.dateLabel)
                                            .filter { it.isNotBlank() }
                                            .joinToString(" · "),
                                    mutedCount = (pendingMuted ?: m.mutedTopics.toSet()).size,
                                    onTopics = { topicsOpen = true },
                                )
                            },
                        placeLines = if (simplerToday != null && largestText) 2 else 1,
                        noPlace = "No address yet".takeIf { ideas != null && state == TodayTabUiState.NoPlace },
                        offlineStrip = simplerToday?.online == false && (showsAround || state !is TodayTabUiState.Loaded),
                    )
                },
                modifier =
                    (if (twoPane) Modifier.width(listWidth).fillMaxHeight() else Modifier.fillMaxSize())
                        .background(PantopusColors.appBg)
                        .testTag("todayTab"),
            ) { top ->
                PullToRefreshUnderHeader(
                    isRefreshing = pulled && refreshing,
                    onRefresh = {
                        pulled = true
                        pullAll()
                    },
                    top = top,
                    modifier = Modifier.fillMaxSize(),
                ) {
                    // Under the house and its sky: Ask Pantopus, Order & Book, Pay and Post (spec 2.1).
                    val askAboutToday = onAsk?.let { ask -> { ask(AIScreenContext.today(viewModel.shownHomeId)) } }
                    val quickStrip: (@Composable (Modifier) -> Unit)? =
                        quick?.let { actions ->
                            place@{ place ->
                                if (simplerToday != null) {
                                    // The Ask bar in the four buttons' place (founder, 2026-12-24).
                                    askAboutToday?.let { ask ->
                                        // Their city's Today, with no address yet: the four choices under the question.
                                        val choices = ideas?.takeIf { (state as? TodayTabUiState.Loaded)?.area != null }
                                        Column(place, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                            TodayAskBar(ask)
                                            simpler?.starts?.invoke()
                                            choices?.let { IdeaChoices(it.today) }
                                        }
                                    }
                                    return@place
                                }
                                TodayQuickStrip(
                                    actions,
                                    place,
                                    fallbackAsk = askAboutToday,
                                )
                            }
                        }
                    // With no sky to sit under (no place, a claim in review, Today couldn't load), they come first.
                    val liveRows = quick?.liveRows.orEmpty()
                    val withoutSky: @Composable () -> Unit = withoutSky@{
                        if (simplerToday != null) {
                            // At the largest text what needs the person comes first; then the Ask bar.
                            val side = Modifier.padding(horizontal = 16.dp).padding(bottom = 12.dp)
                            if (largestText) simplerToday.Card(side)
                            quickStrip?.invoke(side)
                            if (!largestText) simplerToday.Card(side)
                            return@withoutSky
                        }
                        quickStrip?.invoke(Modifier.padding(horizontal = 16.dp).padding(bottom = 12.dp))
                        NeedsYouCard(
                            needsYouItems,
                            onOpen = onOpenLink,
                            modifier = Modifier.padding(horizontal = 16.dp).padding(bottom = 12.dp),
                            topGap = 0.dp,
                            live = liveRows,
                        )
                    }
                    if (showsAround && aroundPage != null) {
                        TodayAroundYouHost(
                            page = aroundPage,
                            top = top,
                            nowMs = nowMs,
                            controller = viewModel.aroundCards,
                            toast = aroundToast,
                            onDismissToast = viewModel::dismissAroundToast,
                            onOpenPost = { postId ->
                                viewModel.seedAroundPost(postId)
                                onOpenPost(postId)
                            },
                            onQuotePost = onQuotePost,
                            lists = viewModel.aroundLists,
                            onReplyPost = { postId ->
                                viewModel.seedAroundPost(postId)
                                onReplyPost(postId)
                            },
                            magazineUi =
                                MagazineHostUi(
                                    selectedStoryId = paneStory.takeIf { twoPane },
                                    pendingMuted = pendingMuted,
                                    onOpenStory = openStory,
                                    onSetMutedTopics = viewModel::setMutedTopics,
                                    topicsOpen = topicsOpen,
                                    onDismissTopics = { topicsOpen = false },
                                    rightNow = rightNow,
                                ),
                            onToast = viewModel::showAroundToast,
                            magazineListState = magazineList,
                        )
                        return@PullToRefreshUnderHeader
                    }
                    when (val current = state) {
                        TodayTabUiState.Loading ->
                            if (simplerToday != null) {
                                SimplerTodayLoading(simplerToday, quickStrip, houseOn, Modifier.padding(top = top))
                            } else {
                                TodayPlaceholders(Modifier.padding(top = top))
                            }
                        TodayTabUiState.NoPlace -> {
                            ScrollAwayHeaderPage(scroll)
                            Column(modifier = Modifier.fillMaxSize().verticalScroll(scroll).padding(top = top)) {
                                if (ideas != null && simplerToday != null) {
                                    FirstVisitPage(
                                        simplerToday,
                                        ideas,
                                        locating,
                                        locationRefused,
                                        useMyLocation,
                                        onTypeAddress,
                                        starts = simpler?.starts ?: {},
                                    )
                                    crewDays?.let { TodayCrewDays(it, Modifier.padding(16.dp)) }
                                    return@Column
                                }
                                withoutSky()
                                // A visit booked from an invitation needs no home on Pantopus.
                                crewDays?.let { TodayCrewDays(it, Modifier.padding(horizontal = 16.dp).padding(bottom = 16.dp)) }
                                // No address yet and no city kept: Today starts where they are.
                                TodayAreaStartCard(
                                    locating = locating,
                                    refused = locationRefused,
                                    onUseLocation = useMyLocation,
                                    onTypeAddress = onTypeAddress,
                                )
                            }
                        }
                        is TodayTabUiState.ClaimInReview -> {
                            ScrollAwayHeaderPage(scroll)
                            Column(modifier = Modifier.fillMaxSize().verticalScroll(scroll).padding(top = top)) {
                                withoutSky()
                                crewDays?.let { TodayCrewDays(it, Modifier.padding(horizontal = 16.dp).padding(bottom = 16.dp)) }
                                ClaimInReviewCard(current.claim) { onCheckClaim(current.claim.homeId) }
                            }
                        }
                        is TodayTabUiState.Error -> {
                            ScrollAwayHeaderPage(scroll)
                            Column(modifier = Modifier.fillMaxSize().verticalScroll(scroll).padding(top = top)) {
                                if (simplerToday != null) {
                                    SimplerTodayFailed(simplerToday, quickStrip, onRetry = pullAll, retrying = refreshing)
                                } else {
                                    withoutSky()
                                    ErrorState(message = current.message, onRetry = pullAll, modifier = Modifier.padding(vertical = 48.dp))
                                }
                            }
                        }
                        is TodayTabUiState.Loaded -> {
                            ScrollAwayHeaderPage(scroll)
                            Column(
                                modifier = Modifier.fillMaxSize().verticalScroll(scroll).padding(top = top).padding(horizontal = 16.dp),
                            ) {
                                val age = nowMs - current.fetchedAt
                                // A slow refresh keeps the page and says how old it is.
                                if (simplerToday != null) TodayAgeLine(refreshing, current.fetchedAt, simplerToday.online)
                                if (current.showsRefreshFailure(pullFailed, age)) {
                                    RefreshFailedLine(RefreshNotice(current.fetchedAt, viewModel::pull), Modifier.padding(bottom = 10.dp))
                                }
                                if (current.savedAnchorMatches) {
                                    StatusChip("Saved place · Only you", modifier = Modifier.padding(bottom = 12.dp))
                                }
                                TodayClaimBanner(current.claim, onCheckClaim)
                                val homeId = current.calendarHomeId
                                val tab =
                                    TodayTabParts(
                                        tasks = agendaTasks.takeIf { homeId != null }.orEmpty(),
                                        plans = plansUi?.takeIf { it.on }?.upcoming.orEmpty(),
                                        actions =
                                            AgendaActions(
                                                onOpenTask = homeId?.let { home -> { task -> onOpenTask(home, task) } },
                                                onOpenPlan = plans?.onOpenPlan,
                                            ),
                                        // Nearby Plans (A1, A2, A5): today's plan and the day-after cards, in "Coming up at home".
                                        plansBlock = {
                                            plans?.let { actions ->
                                                plansViewModel?.let { vm ->
                                                    PlansTodayCards(
                                                        actions = actions,
                                                        title = "Your plans today",
                                                        modifier = Modifier.padding(top = 12.dp),
                                                        viewModel = vm,
                                                    )
                                                }
                                            }
                                            crewDays?.let { TodayCrewDays(it, Modifier.padding(top = 12.dp)) }
                                        },
                                        onAddHome = onClaim.takeIf { current.savedPlace != null },
                                        onAsk = onAsk?.let { ask -> { ask(AIScreenContext.today(viewModel.shownHomeId)) } },
                                        radonRequested = homeId != null && radonHomeId == homeId,
                                        onRadonShown = onRadonShown,
                                        first =
                                            simplerToday?.takeIf { largestText }?.let { simple ->
                                                {
                                                    simple.Card(Modifier)
                                                    quickStrip?.invoke(Modifier.padding(top = 8.dp, bottom = 14.dp))
                                                }
                                            },
                                        needsYouTaskIds = simplerToday?.taskIds ?: needsYouTaskIds(needsYouItems),
                                        pickupDaysAsked = simplerToday?.pickupDaysAsked == true,
                                        onPickupDaysShown = { simplerToday?.pickupDaysShown() },
                                        needsYou = needsYou@{
                                            if (simplerToday != null) {
                                                if (!largestText) simplerToday.Card(Modifier.padding(top = 14.dp))
                                                return@needsYou
                                            }
                                            NeedsYouCard(
                                                needsYouItems,
                                                onOpenLink,
                                                topGap = 16.dp,
                                                live = liveRows,
                                            )
                                        },
                                        quickStrip =
                                            quickStrip
                                                ?.takeUnless { simplerToday != null && largestText }
                                                ?.let { strip -> { strip(Modifier.padding(top = 10.dp)) } },
                                        // The top alert block already names the advisory: the hourly strip leaves out its band.
                                        dedupeAlertBand = quick != null,
                                        skyShare = skyShare,
                                        whatDoYouNeed =
                                            onAskWhatYouNeed?.takeIf { dispatchOn }?.let { ask ->
                                                { WhatDoYouNeedCard(onOpen = { ask(viewModel.homeId) }) }
                                            },
                                        christmas = christmasCountdown(cardsOpen, onSendChristmasCard),
                                        // The city's day before an address: the rest needs the street, last on the page.
                                        last = current.area?.let { { TodayAreaAddAddressCard(onAdd = onTypeAddress) } },
                                        pickup =
                                            PickupJourney(
                                                litRequested = homeId != null && pickupHomeId == homeId && pickupRead,
                                                onLitShown = onPickupShown,
                                            ),
                                        localBriefs =
                                            localBriefs.takeIf { it.isNotEmpty() }?.let { briefs ->
                                                {
                                                    TodayLocalBriefsCard(
                                                        briefs = briefs,
                                                        onOpen = { brief ->
                                                            if (DeepLinkRouter.canRoute(
                                                                    brief.readerLink,
                                                                )
                                                            ) {
                                                                DeepLinkRouter.handle(brief.readerLink)
                                                            }
                                                        },
                                                        modifier = Modifier.padding(top = 12.dp),
                                                    )
                                                }
                                            },
                                        dayBrief =
                                            dayBrief?.takeIf { it.shows }?.let { brief ->
                                                {
                                                    TodayDayBriefCard(
                                                        brief = brief,
                                                        questionUi = briefQuestion,
                                                        onReopen = viewModel::reopenBriefQuestion,
                                                        onAnswer = viewModel::answerBriefQuestion,
                                                        modifier = Modifier.padding(top = 12.dp),
                                                    )
                                                }
                                            },
                                        // For a person whose Today shows a home or a saved address.
                                        house =
                                            if (houseOn && (homeId != null || current.savedPlace != null)) {
                                                TodayHouse(
                                                    mailbox = LaunchFeatures.mailbox,
                                                    unopenedMail = unopenedMail,
                                                    onOpenMail = onOpenMail,
                                                    needsYou = needsYouItems,
                                                    onOpenLink = onOpenLink,
                                                    leadNote = simplerToday?.leadNote,
                                                    plan = firstPlanCard(plansUi, plans),
                                                    card = card@{ page ->
                                                        if (simplerToday != null) {
                                                            if (!largestText) simplerToday.Card(Modifier.padding(top = 14.dp))
                                                            return@card
                                                        }
                                                        val known = needsYouAnswered && quick?.liveRowsKnown != false
                                                        TodayHouseNeedsYouCard(
                                                            needsYouItems,
                                                            onOpenLink,
                                                            unopenedMail,
                                                            onOpenMail,
                                                            page.copy(saysQuiet = page.saysQuiet && known),
                                                            live = liveRows,
                                                        )
                                                    },
                                                )
                                            } else {
                                                null
                                            },
                                    )
                                CompositionLocalProvider(LocalPlaceDetailRetry provides viewModel::pull) {
                                    PlaceTodayDetailContent(
                                        current.intelligence,
                                        viewModel.takeIf { current.calendarHomeId != null },
                                        radonFactory = viewModel.radonFactory.takeIf { current.calendarHomeId != null },
                                        pilotEvents = viewModel.pilotEvents,
                                        radonContext = viewModel.radonContext,
                                        onOpenBallot = onOpenPlace?.let { open -> { viewModel.shownHomeId?.let(open) } },
                                        alertsCheck = alertsCheck(age, refreshing, current.refreshFailed),
                                        radonMemory = viewModel.radonMemory,
                                        tab = tab,
                                    )
                                }
                                Spacer(modifier = Modifier.height(96.dp))
                            }
                        }
                    }
                }
            }
            if (twoPane && storyPane != null) {
                Box(modifier = Modifier.width(1.dp).fillMaxHeight().background(PantopusColors.appBorder))
                if (paneStory != null) {
                    storyPane(
                        paneStory,
                        { id -> viewModel.selectStory(id) },
                        { viewModel.readAround(aroundPlace) },
                        Modifier.weight(1f).fillMaxHeight().testTag("todayStoryPane"),
                    )
                } else {
                    // An edition with nothing in it yet: a quiet note where the reader goes, never a blank half.
                    StoryReaderPlaceholder(modifier = Modifier.weight(1f).fillMaxHeight())
                }
            }
        }
        // Marked done, with Undo: clear of the bottom bar, which this page ends above.
        simplerToday?.Toasts(Modifier.align(Alignment.BottomCenter).padding(bottom = 24.dp))
    }
}

/** The first of Today's Plans cards' plans (in the cards' order): its title, and how it opens. The house's lantern. */
private fun firstPlanCard(
    ui: PlansTodayUi?,
    actions: PlansTodayActions?,
): Pair<String, () -> Unit>? {
    val open = actions?.onOpenPlan ?: return null
    val plan = ui?.takeIf { it.on }?.let { (it.hosting + it.going + it.howWasIt + it.hostAgain).firstOrNull() } ?: return null
    return plan.title to { open(plan.id) }
}

/**
 * The Christmas countdown on Today's loaded page (TABCARD §2a): while cards are open and Christmas is 1 to 45 days away
 * on the device's date ([daysToChristmas]); not on the no-place card.
 */
private fun christmasCountdown(
    cardsOpen: Boolean,
    onSend: (() -> Unit)?,
): (@Composable () -> Unit)? {
    if (!cardsOpen || onSend == null) return null
    val days = daysToChristmas(ChristmasToday.date())
    if (!showsChristmasCountdown(days)) return null
    return { ChristmasCountdownCard(days = days, onSend = onSend, modifier = Modifier.padding(top = 12.dp)) }
}

/** Around you's edition line under Today's header, and its Topics button (`CONTRACT.md` §4). */
internal data class TodayEditionUi(
    /** "Vancouver, WA · Tue, Dec 2". */
    val line: String,
    /** Muted topics: the button says "N muted" instead of "Topics". */
    val mutedCount: Int,
    val onTopics: () -> Unit,
)

/** The title, date and address, with the side menu at the end of the title line. */
@Composable
@Suppress("LongParameterList")
internal fun TodayHeader(
    placeNow: ZonedDateTime,
    state: TodayTabUiState,
    onOpenMenu: (() -> Unit)?,
    /** At home | Around you, only where there is something around to show (null: no switch). */
    half: TodayHalf? = null,
    onHalf: (TodayHalf) -> Unit = {},
    /** Around you's magazine is showing: its edition line and Topics stand under the switch, not the date and address. */
    edition: TodayEditionUi? = null,
    offlineStrip: Boolean = false,
    /** At the largest text sizes the simpler Today never cuts the address. */
    placeLines: Int = 1,
    /** Under the title where an address would stand, for a first visit: "No address yet". */
    noPlace: String? = null,
) {
    Column(modifier = Modifier.padding(top = 10.dp, bottom = if (edition == null) 10.dp else 2.dp)) {
        TodayTitleRow(placeNow, state, onOpenMenu, showsPlace = edition == null, placeLines)
        noPlace?.let { TodayAddressText(it, Modifier.padding(start = 54.dp)) }
        if (half != null) {
            TodayHalfSwitch(half, onHalf, Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp))
        }
        edition?.let { TodayEditionRow(it) }
        // At home says how old its page is; Around you keeps the app's own line.
        if (offlineStrip) OfflineBanner()
    }
}

/**
 * Around you's place and date, and Topics, in a row of their own under the switch, as on iPhone: beside 🔍, + and the
 * chat button the line was cut after the town. The switch stays where it is in both halves.
 */
@Composable
private fun TodayEditionRow(edition: TodayEditionUi) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // Two lines at large text on a small phone, so the date is never lost.
        TodayAddressText(edition.line, Modifier.weight(1f).testTag("aroundYouEdition"), maxLines = 2)
        TopicsButton(edition)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TodayTitleRow(
    placeNow: ZonedDateTime,
    state: TodayTabUiState,
    onOpenMenu: (() -> Unit)?,
    /** The date and the address; Around you's edition line says both itself. */
    showsPlace: Boolean,
    placeLines: Int,
) {
    // ☰ first, the chat button last (founder decisions 2026-10-20 and 2026-11-08).
    Row(modifier = Modifier.padding(start = 4.dp, end = 6.dp)) {
        onOpenMenu?.let { NavigationMenuButton(onClick = it, testTag = "today.menu", modifier = Modifier.offset(y = (-10).dp)) }
        Column(modifier = Modifier.weight(1f).padding(start = if (onOpenMenu != null) 2.dp else 14.dp)) {
            // The date stands beside the title; where large text leaves it no room there, whole on the next line.
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Today", fontSize = 22.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.4).sp, color = PantopusColors.appText)
                // The date beside the title (the f1-today-tab design); it turns over at midnight.
                if (showsPlace) {
                    Text(
                        placeNow.format(DateTimeFormatter.ofPattern("EEE, MMM d", Locale.getDefault())),
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = PantopusColors.appTextMuted,
                        modifier = Modifier.align(Alignment.Bottom).padding(bottom = 3.dp),
                    )
                }
            }
            if (showsPlace) {
                (state as? TodayTabUiState.Loaded)?.let { loaded ->
                    // A city kept before an address shows its name ("Vancouver, WA") where an address would.
                    val area = loaded.area
                    if (area != null) {
                        TodayAddressText(area.label ?: loaded.intelligence.place.label, maxLines = placeLines)
                    } else {
                        TodayAddressText(placeDetailAddress(loaded.intelligence.place), maxLines = placeLines)
                    }
                }
            }
        }
        // 🔍 Order, book & shop and + Create or ask, beside the chat button (nav simplification spec 2.1): no extra height.
        if (onOpenMenu != null) {
            ShopSearchButton(testTag = "today.shop", modifier = Modifier.offset(y = (-10).dp), size = 40.dp)
            CreateAskButton(testTag = "today.create", modifier = Modifier.offset(y = (-10).dp), size = 40.dp)
            NotificationsButton(testTag = "today.notifications", modifier = Modifier.offset(y = (-10).dp))
        }
        if (onOpenMenu != null) MessagesButton(testTag = "today.chat", modifier = Modifier.offset(y = (-10).dp))
    }
}

/** "Topics ⚙" (or "2 muted"): the magazine's Topics sheet. */
@Composable
private fun TopicsButton(
    edition: TodayEditionUi,
    modifier: Modifier = Modifier,
) {
    val label = if (edition.mutedCount > 0) "${edition.mutedCount} muted" else "Topics"
    val shape = RoundedCornerShape(Radii.pill)
    Row(
        modifier =
            modifier
                .heightIn(min = 48.dp)
                .clip(shape)
                .clickable(role = Role.Button, onClickLabel = "Choose Around you topics", onClick = edition.onTopics)
                .padding(horizontal = 4.dp, vertical = 6.dp)
                .testTag("aroundYouTopicsButton")
                .semantics(mergeDescendants = true) { contentDescription = "Topics. $label" },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            modifier =
                Modifier
                    .clip(shape)
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorder, shape)
                    .padding(horizontal = 12.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(label, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextStrong, maxLines = 1)
            PantopusIconImage(icon = PantopusIcon.Settings, contentDescription = null, size = 14.dp, tint = PantopusColors.appTextMuted)
        }
    }
}

/** The 2-pane split starts at this width (tablets, unfolded foldables, a wide window); narrower, stories open pushed. */
internal val TWO_PANE_MIN_WIDTH = 640.dp

/** …and this height (a phone in landscape stays single-pane). */
internal val TWO_PANE_MIN_HEIGHT = 480.dp

/**
 * The newspaper split's one rule (`CONTRACT.md` §4), read from the WINDOW, never from a pane's own size: Today and a
 * pushed Story Reader get the same answer (so a reader never hands its story to a Today that would push it straight
 * back), and it holds while the tab bar slides away. Tablets, unfolded foldables and wide windows read side by side; a
 * phone on its side, wide but short, keeps pushing stories, as an iPhone does.
 */
@Composable
internal fun windowFitsStorySplit(): Boolean {
    val window = LocalConfiguration.current
    return window.screenWidthDp.dp >= TWO_PANE_MIN_WIDTH && window.screenHeightDp.dp >= TWO_PANE_MIN_HEIGHT
}

private val LIST_MIN_WIDTH = 300.dp
private val LIST_MAX_WIDTH = 410.dp
private const val LIST_SHARE = 0.42f

/** "1421 SE Oak St · Portland", as iOS's Today and the Place pages show it. */
@Composable
private fun TodayAddressText(
    text: String,
    modifier: Modifier = Modifier,
    maxLines: Int = 1,
) {
    Text(
        text,
        fontSize = 13.sp,
        lineHeight = if (maxLines > 1) 17.sp else TextUnit.Unspecified,
        fontWeight = FontWeight.Medium,
        color = PantopusColors.appTextMuted,
        maxLines = maxLines,
        overflow = TextOverflow.Ellipsis,
        modifier = modifier,
    )
}

private fun todayPlaceZone(state: TodayTabUiState): ZoneId =
    (state as? TodayTabUiState.Loaded)?.intelligence?.homeZone ?: ZoneId.systemDefault()

/**
 * Contract §3: a failed read shows "Couldn't refresh" once the copy is past its max shown age, and at once when the
 * read was a pull or Retry ([pullFailed]).
 */
private fun TodayTabUiState.Loaded.showsRefreshFailure(
    pullFailed: Boolean,
    ageMs: Long,
): Boolean = refreshFailed && (pullFailed || ageMs > TODAY_MAX_SHOWN_AGE_MS)

/** Contract §4: an alert check past 30 minutes is never shown as "no alerts". */
private fun alertsCheck(
    ageMs: Long,
    refreshing: Boolean,
    refreshFailed: Boolean,
): TodayAlertsCheck =
    when {
        !refreshFailed && ageMs <= TODAY_ALERTS_MAX_SHOWN_AGE_MS -> TodayAlertsCheck.CURRENT
        refreshing -> TodayAlertsCheck.CHECKING
        else -> TodayAlertsCheck.UNAVAILABLE
    }

@Composable
private fun TodayPlaceholders(modifier: Modifier = Modifier) {
    Column(modifier = modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        repeat(PLACEHOLDER_ROWS) {
            Box(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .height(if (it == 0) 120.dp else 76.dp)
                        .clip(RoundedCornerShape(16.dp))
                        .background(PantopusColors.appSurfaceSunken),
            )
        }
    }
}

/**
 * A claim in review whose Home's public view can't be read (an older server, or a closed Home): the address claimed
 * and when Today fills in, with the claim's status. Words match iOS and web's Place pages.
 */
@Composable
private fun ClaimInReviewCard(
    claim: OwnershipClaimDto,
    onCheckClaim: () -> Unit,
) {
    Column(
        modifier =
            Modifier.padding(horizontal = 16.dp).fillMaxWidth().placeCard().padding(24.dp).testTag("addressTodayClaimInReview"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            modifier = Modifier.size(56.dp).clip(RoundedCornerShape(16.dp)).background(PantopusColors.homeBg),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(PantopusIcon.Clock, null, size = 28.dp, strokeWidth = 2f, tint = PantopusColors.home)
        }
        Text("Your claim is in review", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
        Text(
            claimInReviewMessage(claim),
            fontSize = 14.sp,
            lineHeight = 20.sp,
            textAlign = TextAlign.Center,
            color = PantopusColors.appTextSecondary,
        )
        PrimaryButton(title = "Check status", onClick = onCheckClaim, modifier = Modifier.fillMaxWidth())
    }
}

/**
 * A claim in review (none: nothing): My homes' words for what it waits on; [onCheckClaim] opens its Waiting Room,
 * with the steps.
 */
@Composable
private fun TodayClaimBanner(
    claim: OwnershipClaimDto?,
    onCheckClaim: (homeId: String) -> Unit,
) {
    if (claim == null) return
    PlaceVerifyBanner(
        onTap = { onCheckClaim(claim.homeId) },
        modifier = Modifier.padding(bottom = 12.dp).testTag("today.claimBanner"),
        icon = PantopusIcon.Clock,
        message = claim.reviewSentence,
        action = "Check claim status",
    )
}

/** "You claimed 901 C Street, Vancouver, WA. Today fills in here once a Pantopus reviewer approves your claim." */
internal fun claimInReviewMessage(claim: OwnershipClaimDto): String {
    val home = claim.home
    val street = home?.street
    val claimed = if (home != null && street != null) "You claimed ${listOfNotNull(street, home.locality).joinToString(", ")}. " else ""
    // An owner's claim (VERIFY2) can be approved without a reviewer.
    val approved = if (claim.owner != null) "your claim is approved" else "a Pantopus reviewer approves your claim"
    return claimed + "Today fills in here once $approved."
}
