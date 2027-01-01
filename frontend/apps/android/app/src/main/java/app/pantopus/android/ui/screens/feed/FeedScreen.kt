@file:Suppress("MagicNumber", "LongMethod", "PackageNaming", "LongParameterList", "TooManyFunctions")

package app.pantopus.android.ui.screens.feed

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.EaseOut
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.ExperimentalMaterialApi
import androidx.compose.material.pullrefresh.PullRefreshIndicator
import androidx.compose.material.pullrefresh.pullRefresh
import androidx.compose.material.pullrefresh.rememberPullRefreshState
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.ai.AIScreenContext
import app.pantopus.android.data.analytics.Analytics
import app.pantopus.android.data.analytics.AnalyticsEvent
import app.pantopus.android.data.api.models.posts.PostReactionEmoji
import app.pantopus.android.ui.components.CreateAskButton
import app.pantopus.android.ui.components.MessagesButton
import app.pantopus.android.ui.components.NavigationMenuButton
import app.pantopus.android.ui.components.ShopSearchButton
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastAppearance
import app.pantopus.android.ui.components.firstTapClosesKeyboard
import app.pantopus.android.ui.components.rememberShareTextWithCompletion
import app.pantopus.android.ui.components.toastDurationMillis
import app.pantopus.android.ui.guidance.GuidanceScreen
import app.pantopus.android.ui.guidance.GuidanceSpot
import app.pantopus.android.ui.guidance.GuidanceSpotFacts
import app.pantopus.android.ui.guidance.GuidanceTarget
import app.pantopus.android.ui.guidance.guidanceAnchor
import app.pantopus.android.ui.screens.feed.map.FeedMapQuery
import app.pantopus.android.ui.screens.feed.map.FeedMapSection
import app.pantopus.android.ui.screens.feed.map.FeedViewMode
import app.pantopus.android.ui.screens.feed.pulse.PULSE_ACTION_TOAST_MILLIS
import app.pantopus.android.ui.screens.feed.pulse.PulseAuthorLink
import app.pantopus.android.ui.screens.feed.pulse.PulseFeedUiState
import app.pantopus.android.ui.screens.feed.pulse.PulseFeedViewModel
import app.pantopus.android.ui.screens.feed.pulse.PulseIntent
import app.pantopus.android.ui.screens.feed.pulse.PulseLaunchTopicChips
import app.pantopus.android.ui.screens.feed.pulse.PulsePostCard
import app.pantopus.android.ui.screens.feed.pulse.PulsePostCardContent
import app.pantopus.android.ui.screens.feed.pulse.PulsePostCopy
import app.pantopus.android.ui.screens.feed.pulse.PulseRepostChooserSheet
import app.pantopus.android.ui.screens.feed.pulse.PulseSportsEventModule
import app.pantopus.android.ui.screens.feed.pulse.PulseSportsMode
import app.pantopus.android.ui.screens.feed.pulse.PulseSportsStarter
import app.pantopus.android.ui.screens.feed.pulse.PulseSportsStarterRow
import app.pantopus.android.ui.screens.feed.pulse.PulseToastAction
import app.pantopus.android.ui.screens.feed.pulse.PulseTopicChipRow
import app.pantopus.android.ui.screens.feed.pulse.toastButton
import app.pantopus.android.ui.screens.inbox.items.SendInChat
import app.pantopus.android.ui.screens.pennames.PenNameChoiceViewModel
import app.pantopus.android.ui.screens.profile.ProfilePinCopy
import app.pantopus.android.ui.screens.shared.feed.FeedChipItem
import app.pantopus.android.ui.screens.shared.feed.FeedChipRow
import app.pantopus.android.ui.screens.shared.feed.FeedComposeFAB
import app.pantopus.android.ui.screens.shared.feed.FeedSkeletonCard
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import app.pantopus.android.ui.theme.rememberReduceMotion
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged

/**
 * Pulse tab — the public neighborhood feed reached from
 * Hub → pillar(.pulse). Replaces the legacy List-of-strings stub.
 *
 * The list or the map fills the page; every header item is one collapsible
 * block over it ([PulseHeaderLayout], `pulseHeader`) that slides away while the
 * person scrolls into the posts or drags the map, and back as they scroll back.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
@Suppress("CyclomaticComplexMethod")
fun FeedScreen(
    surface: FeedSurface = FeedSurface.Pulse,
    /**
     * Non-null in the bar's Pulse tab (founder decision 2026-11-07): the header opens with List | Map as the big switch
     * beside the side-menu button, which calls this, with no title. Ask, search and the preferences sit at the end of the
     * Nearby | Connections row, and the Sports chip leads the filter chips. Null elsewhere.
     */
    onOpenMenu: (() -> Unit)? = null,
    onOpenPost: (String) -> Unit = {},
    /** Opens a card's author (their profile or business page); null leaves authors plain. */
    onOpenAuthor: ((PulseAuthorLink) -> Unit)? = null,
    onCompose: (PulseIntent) -> Unit = {},
    onEmptyCta: (() -> Unit)? = null,
    onFollowing: (() -> Unit)? = null,
    onBack: (() -> Unit)? = null,
    /** Sports-lane starter tapped in the empty state — opens the composer
     *  with the prompt already in the body. */
    onComposeStarter: ((PulseSportsStarter) -> Unit)? = null,
    /** The Pulse tab's top-right menu (Connections moved here from Nearby); null keeps the plain preferences button. */
    topMenu: FeedTopMenu? = null,
    /**
     * The Pulse tab's quiet-state card (the neighborhood meter or "Set up a home"), above the Nearby posts; null while
     * there is nothing to show, and elsewhere.
     */
    quietStateCard: (@Composable () -> Unit)? = null,
    /** Re-reads what the quiet-state card shows (the meter) when the Nearby posts are pulled to refresh or retried. */
    onRefreshQuietStateCard: (() -> Unit)? = null,
    /** Ask Pantopus about posts nearby (AI assistant phase 1); null hides the button. */
    onAsk: ((AIScreenContext) -> Unit)? = null,
    /** The feed's tab tapped again on this screen: the list goes back to its top, where the header is. */
    scrollToTop: Flow<Unit>? = null,
    /** "View" on the "Saved." toast: My posts on its Saved tab. Null leaves the toast without it. */
    onOpenSavedPosts: (() -> Unit)? = null,
    /** "Repost with your words": the composer with this post quoted. Null leaves it out of the Repost chooser. */
    onQuotePost: ((String) -> Unit)? = null,
    viewModel: PulseFeedViewModel = hiltViewModel(),
    contextBarViewModel: FeedContextBarViewModel = hiltViewModel(),
) {
    val context = LocalContext.current
    app.pantopus.android.ui.components.RefreshOnStoreChange(viewModel::load)
    // Made-up names: read the person's made-up name while Pulse shows, so the first composer opens in its final shape.
    val penNamePrefetch: PenNameChoiceViewModel = hiltViewModel(key = "penNamePrefetch")
    LaunchedEffect(Unit) { penNamePrefetch.prefetch() }
    val newPostCount by viewModel.newPostCount.collectAsStateWithLifecycle()
    val state by viewModel.state.collectAsStateWithLifecycle()
    // The bar's Pulse tab (the side menu marks it), for the guidance cards: card 5 and pointers 13 and 14.
    if (onOpenMenu != null) GuidanceSpot(GuidanceSpotFacts(GuidanceScreen.Pulse, ready = state !is PulseFeedUiState.Loading))
    app.pantopus.android.core.perf.ReportContentShown(
        "pulse",
        state is PulseFeedUiState.Loaded || state is PulseFeedUiState.Empty,
    )
    val activeIntent by viewModel.activeIntent.collectAsStateWithLifecycle()
    val isRefreshing by viewModel.isRefreshing.collectAsStateWithLifecycle()
    val isLoadingMore by viewModel.isLoadingMore.collectAsStateWithLifecycle()
    val loadMoreError by viewModel.loadMoreError.collectAsStateWithLifecycle()
    val searchText by viewModel.searchText.collectAsStateWithLifecycle()
    // The VM is configured in a LaunchedEffect, so the host's `surface`
    // argument stays authoritative for the chrome that must not flash
    // (title, toggle visibility); `activeSurface` drives what the toggle
    // itself selects.
    val activeSurface by viewModel.surface.collectAsStateWithLifecycle()
    val toast by viewModel.toastMessage.collectAsStateWithLifecycle()
    val toastAction by viewModel.toastAction.collectAsStateWithLifecycle()
    val overflowPostId by viewModel.overflowPostId.collectAsStateWithLifecycle()
    val repostChooserPostId by viewModel.repostChooserPostId.collectAsStateWithLifecycle()
    val reportingPostId by viewModel.reportingPostId.collectAsStateWithLifecycle()
    val deletingPostId by viewModel.deletingPostId.collectAsStateWithLifecycle()
    val closingAskId by viewModel.closingAskId.collectAsStateWithLifecycle()
    val mutingPostId by viewModel.mutingPostId.collectAsStateWithLifecycle()
    val showsPreferences by viewModel.showsPreferences.collectAsStateWithLifecycle()
    val activeTopic by viewModel.activeTopic.collectAsStateWithLifecycle()
    val sportsMode by viewModel.sportsMode.collectAsStateWithLifecycle()
    val primarySportsEvent by viewModel.primarySportsEvent.collectAsStateWithLifecycle()
    val radiusSuggestion by viewModel.radiusSuggestion.collectAsStateWithLifecycle()
    val chosenAreaLabel by contextBarViewModel.locationLabel.collectAsStateWithLifecycle()
    val fallbackAreaLabel by viewModel.fallbackAreaLabel.collectAsStateWithLifecycle()
    // With no area chosen, the bar names the place the feed fell back to instead of "Set an area".
    val contextLabel = chosenAreaLabel ?: fallbackAreaLabel
    val contextRadius by contextBarViewModel.radiusMiles.collectAsStateWithLifecycle()
    val switcherState by contextBarViewModel.sheetState.collectAsStateWithLifecycle()
    val switcherOpen by contextBarViewModel.isSheetOpen.collectAsStateWithLifecycle()
    val switcherNotice by contextBarViewModel.sheetNotice.collectAsStateWithLifecycle()
    val switcherLocating by contextBarViewModel.isLocating.collectAsStateWithLifecycle()
    // "Use my location" asks for the permission first, as the place pickers do.
    val locationPermissionLauncher =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
            if (results.values.any { it }) contextBarViewModel.useMyLocation() else contextBarViewModel.locationPermissionDenied()
        }
    // Saved, so coming back from a post (or another tab) shows the search box with its words, as on iOS, instead of
    // hiding it while the posts stay filtered by them.
    var showsSearch by rememberSaveable { mutableStateOf(false) }
    var searchFocused by remember { mutableStateOf(false) }
    var showsIntentPicker by remember { mutableStateOf(false) }
    // List / Map segment — mirrors RN `FeedHeader.tsx:35-52`. Saved, so coming back from a post opened on the map (or
    // an activity recreation) shows the map again, as on iOS.
    var viewMode by rememberSaveable { mutableStateOf(FeedViewMode.List) }
    val mapMode = viewMode == FeedViewMode.Map && surface.supportsMapMode

    // The collapsible header. It stays in view with a screen reader on, while the search field has focus, on Beacons,
    // and while there is nothing to scroll (loading, empty, error); it comes back whenever what the page shows changes.
    val headerState = rememberPulseHeaderState()
    val reduceMotion = rememberReduceMotion()
    val touchExploration = rememberTouchExplorationEnabled()
    val headerCanHide =
        !touchExploration && !(showsSearch && searchFocused) &&
            surface != FeedSurface.Beacons && activeSurface != FeedSurface.Beacons &&
            (mapMode || state is PulseFeedUiState.Loaded)
    LaunchedEffect(headerCanHide) { headerState.canHide = headerCanHide }
    LaunchedEffect(viewMode, activeSurface, activeIntent, activeTopic, sportsMode, contextLabel, contextRadius, showsSearch) {
        headerState.show()
    }
    LifecycleResumeEffect(headerState) {
        headerState.show()
        onPauseOrDispose { }
    }
    // Over the map, the list's place doesn't count.
    LaunchedEffect(mapMode) { if (mapMode) headerState.awayFromListTop = false }
    val headerProgress =
        animateFloatAsState(
            targetValue = if (headerState.isHidden) 1f else 0f,
            animationSpec = tween(durationMillis = PULSE_HEADER_MS, easing = EaseOut),
            label = "pulseHeader",
        )
    val revealFallbackPx = revealFallbackBottomPx()
    // The quiet-state card belongs to the Nearby posts, not the Connections surface.
    val topCard = quietStateCard?.takeIf { activeSurface == FeedSurface.Pulse }
    // A pull or a retry on the Nearby posts reads the quiet-state card's meter again too, as the Nearby tab's pull did.
    val refreshFeed = {
        viewModel.refresh()
        if (activeSurface == FeedSurface.Pulse) onRefreshQuietStateCard?.invoke()
    }
    val emptyScroll = rememberScrollState()

    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(viewModel, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            viewModel.postChanges.collect { viewModel.load() }
        }
    }
    var configured by remember { mutableStateOf(false) }
    LifecycleResumeEffect(configured) {
        if (configured) viewModel.load()
        onPauseOrDispose { }
    }
    // AI assistant phase 2: Nearby posts on screen move the "since you last looked" marker (the VM keeps it to every
    // 5 minutes), on entry, on every return, and when the posts first show.
    val nearbyPostsShown = activeSurface == FeedSurface.Pulse && (state is PulseFeedUiState.Loaded || state is PulseFeedUiState.Empty)
    LifecycleResumeEffect(nearbyPostsShown) {
        if (nearbyPostsShown) viewModel.markNearbySeen()
        onPauseOrDispose { }
    }
    LaunchedEffect(Unit) {
        if (surface == FeedSurface.Pulse) {
            contextBarViewModel.onChange = { viewModel.refresh() }
            viewModel.onViewingAreaResolved = contextBarViewModel::applyCurrent
        }
        viewModel.configureSurface(surface)
        configured = true
        Analytics.track(AnalyticsEvent.ScreenPulseFeedViewed(intent = activeIntent.key))
    }

    // Keep the suggestion ladder aligned with the server-side radius.
    LaunchedEffect(contextRadius) { viewModel.setViewingRadiusMiles(contextRadius) }

    // "View" or "Undo" on the toast (contract §5–§7); "View" shows only where there is a My posts to open.
    val shownToastAction =
        toastAction
            ?.takeIf { it.action !is PulseToastAction.ViewSaved || onOpenSavedPosts != null }
            .toastButton(toast) { action ->
                when (action) {
                    PulseToastAction.ViewSaved -> {
                        viewModel.dismissToast()
                        onOpenSavedPosts?.invoke()
                    }
                    is PulseToastAction.UndoHide -> viewModel.undoHide(action.postId)
                }
            }
    LaunchedEffect(toast, toastAction) {
        if (toast != null) {
            // A toast with a button stays long enough to reach it.
            val minimum = if (shownToastAction != null) PULSE_ACTION_TOAST_MILLIS else 2_500L
            delay(toastDurationMillis(toast.orEmpty(), minimumMillis = minimum))
            viewModel.dismissToast()
        }
    }

    val shareTextWithCompletion = rememberShareTextWithCompletion()

    fun launchShareSheet(postId: String) {
        viewModel.shareExternally(postId) { url, onCompleted ->
            lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) && shareTextWithCompletion(url, onCompleted)
        }
    }

    // Clipped, so the header slides under the page's top edge, not over the status bar.
    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).clipToBounds().testTag("pulseFeed")) {
        PulseHeaderLayout(
            state = headerState,
            progress = { headerProgress.value },
            reduceMotion = reduceMotion,
            // Over the map the header can be flicked up out of the way (founder request 2026-10-22).
            flickEnabled = mapMode && headerCanHide,
            headerItems = {
                val onSearchTap = {
                    showsSearch = !showsSearch
                    if (!showsSearch) viewModel.setSearchText("")
                }
                val onAskTap = onAsk?.takeIf { surface == FeedSurface.Pulse }?.let { ask -> { ask(AIScreenContext.nearby()) } }
                // Ask, search and the preferences, at the end of the Nearby | Connections row in the Pulse tab's header.
                val headerTools: (@Composable () -> Unit)? =
                    onOpenMenu?.let {
                        {
                            HeaderTools(
                                onAskTap = onAskTap,
                                onSearchTap = onSearchTap,
                                onPreferencesTap = { viewModel.openPreferences() },
                                topMenu = topMenu,
                            )
                        }
                    }
                if (onOpenMenu != null) {
                    MapSwitchBar(active = viewMode, onSelect = { viewMode = it }, onOpenMenu = onOpenMenu)
                } else {
                    TopBar(
                        title = surface.title,
                        onBack = onBack,
                        onSearchTap = onSearchTap,
                        onFilterTap = { showsIntentPicker = true },
                        onPreferencesTap = { viewModel.openPreferences() },
                        topMenu = topMenu,
                        viewMode = viewMode.takeIf { surface.supportsMapMode },
                        onViewModeChange = { viewMode = it },
                        onAskTap = onAskTap,
                    )
                }
                if (surface == FeedSurface.Beacons) {
                    Row(modifier = Modifier.padding(horizontal = Spacing.s4)) {
                        onEmptyCta?.let { action ->
                            TextButton(onClick = action, modifier = Modifier.testTag("beacons.find")) { Text("Find Beacons") }
                        }
                        onFollowing?.let { action ->
                            TextButton(onClick = action, modifier = Modifier.testTag("beacons.following")) { Text("Following") }
                        }
                    }
                }
                if (surface in FeedSurface.toggleSurfaces) {
                    FeedSurfaceTabs(active = activeSurface, trailing = headerTools) { next ->
                        viewMode = FeedViewMode.List
                        viewModel.selectSurface(next)
                    }
                } else if (headerTools != null) {
                    // No Nearby | Connections row to sit at the end of: the tools get their own.
                    Row(modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s3), horizontalArrangement = Arrangement.End) {
                        headerTools()
                    }
                }
                if (showsSearch) {
                    OutlinedTextField(
                        value = searchText,
                        onValueChange = { viewModel.setSearchText(it) },
                        placeholder = { Text("Search posts", fontSize = 14.sp) },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false),
                        shape = RoundedCornerShape(Radii.pill),
                        trailingIcon = {
                            Box(
                                modifier =
                                    Modifier
                                        .size(32.dp)
                                        .clickable {
                                            showsSearch = false
                                            viewModel.setSearchText("")
                                        }
                                        .semantics { contentDescription = "Clear search" },
                                contentAlignment = Alignment.Center,
                            ) {
                                PantopusIconImage(
                                    icon = PantopusIcon.X,
                                    contentDescription = null,
                                    size = 14.dp,
                                    tint = PantopusColors.appTextSecondary,
                                )
                            }
                        },
                        modifier =
                            Modifier
                                .fillMaxWidth()
                                .padding(horizontal = Spacing.s4, vertical = Spacing.s1)
                                .onFocusChanged { searchFocused = it.isFocused }
                                .testTag("pulseSearchField"),
                    )
                }
                if (activeSurface == FeedSurface.Pulse) {
                    FeedContextBar(
                        label = contextLabel,
                        radiusMiles = contextRadius,
                        onOpen = { contextBarViewModel.openSwitcher() },
                    )
                }
                // In the Pulse tab's header October 13's one topic, Sports, leads the filter chips instead of taking a
                // row of its own, so it can leave the lane from either row.
                val leadingTopics = viewModel.availableTopics.takeIf { onOpenMenu != null && !LaunchFeatures.pulseRedesign }.orEmpty()
                val topicChips: (@Composable () -> Unit)? =
                    leadingTopics.takeIf { it.isNotEmpty() }?.let { topics ->
                        { PulseLaunchTopicChips(topics = topics, activeTopic = activeTopic, onSelect = { viewModel.selectTopic(it) }) }
                    }
                if (topicChips == null) {
                    PulseTopicChipRow(
                        topics = viewModel.availableTopics,
                        activeTopic = activeTopic,
                        onSelect = { viewModel.selectTopic(it) },
                    )
                }
                // Inside a topic lane the post-type row is replaced by the
                // lane's own mode chips — RN `FeedScreen.tsx:129`.
                if (viewModel.isInSportsLane) {
                    val modeChips = viewModel.sportsModeChips()
                    if (modeChips.isNotEmpty() || topicChips != null) {
                        FeedChipRow(
                            chips = modeChips.map { FeedChipItem(id = it.first.key, label = it.second) },
                            activeId = sportsMode.key,
                            onSelect = { id -> viewModel.selectSportsMode(PulseSportsMode.fromKey(id)) },
                            skeleton = state is PulseFeedUiState.Loading,
                            leading = topicChips,
                        )
                    }
                } else {
                    FeedChipRow(
                        chips = PulseIntent.filterEntries.map { FeedChipItem(id = it.key, label = it.label) },
                        activeId = activeIntent.key,
                        onSelect = { id -> viewModel.selectIntent(PulseIntent.fromKey(id)) },
                        skeleton = state is PulseFeedUiState.Loading,
                        leading = topicChips,
                    )
                }
                if (viewModel.isInSportsLane) {
                    primarySportsEvent?.let { event ->
                        PulseSportsEventModule(
                            event = event,
                            onSeeThreads = { viewModel.selectSportsEvent(event.eventKey) },
                            onStartThread = { onCompose(activeIntent) },
                        )
                    }
                }
                if (activeSurface == FeedSurface.Pulse) {
                    radiusSuggestion?.let { suggestion ->
                        FeedRadiusSuggestionBanner(
                            suggestion = suggestion,
                            onApply = {
                                contextBarViewModel.applyRadius(suggestion.suggestedRadius) { applied ->
                                    if (applied) viewModel.setViewingRadiusMiles(suggestion.suggestedRadius)
                                }
                            },
                            onDismiss = { viewModel.dismissRadiusSuggestion() },
                        )
                    }
                }
            },
            content = { headerHeight ->
                if (mapMode) {
                    FeedMapSection(
                        query = FeedMapQuery(surface = activeSurface, postType = activeIntent.postType),
                        searchText = searchText,
                        onOpenPost = onOpenPost,
                        modifier = Modifier.firstTapClosesKeyboard(),
                        topInset = { headerState.mapTopInsetPx(headerProgress.value, reduceMotion, revealFallbackPx) },
                        // Dragging the map counts as scrolling; never with a screen reader on.
                        onVerticalPan =
                            if (touchExploration) {
                                null
                            } else {
                                { contentMovedUp -> if (contentMovedUp) headerState.hide() else headerState.show() }
                            },
                    )
                } else {
                    when (val s = state) {
                        is PulseFeedUiState.Loading ->
                            Box(modifier = Modifier.padding(top = headerHeight)) { LoadingFrame() }
                        is PulseFeedUiState.Empty ->
                            // With the quiet-state card above it, the empty state scrolls with the card (large text).
                            Column(
                                modifier =
                                    Modifier
                                        .fillMaxSize()
                                        .padding(top = headerHeight)
                                        .then(if (topCard != null) Modifier.verticalScroll(emptyScroll) else Modifier),
                            ) {
                                topCard?.let { card -> Box(modifier = Modifier.padding(Spacing.s3)) { card() } }
                                Box(modifier = if (topCard != null) Modifier else Modifier.weight(1f)) {
                                    FeedEmptyState(content = s.content) {
                                        when {
                                            s.needsArea -> contextBarViewModel.openSwitcher()
                                            s.clearsTopic -> viewModel.selectTopic(null)
                                            else -> onEmptyCta?.invoke() ?: onCompose(activeIntent)
                                        }
                                    }
                                }
                                // Sports lane starter prompts — tapping one
                                // opens the composer pre-filled.
                                if (viewModel.isInSportsLane && onComposeStarter != null) {
                                    PulseSportsStarterRow(onSelect = onComposeStarter)
                                }
                            }
                        is PulseFeedUiState.Loaded ->
                            PopulatedFrame(
                                state = s,
                                header = topCard,
                                collapsingHeader = headerState,
                                scrollToTop = scrollToTop,
                                contentTop = headerHeight,
                                headerBottom = { headerState.visibleBottomPx(headerProgress.value, reduceMotion) },
                                newPostCount = newPostCount,
                                onShowNewPosts = viewModel::showNewPosts,
                                onReadingPosition = viewModel::readingPosition,
                                onTapPost = {
                                    app.pantopus.android.core.perf.ScreenTiming.navigationTapped("post")
                                    viewModel.seedPostForOpen(it)
                                    onOpenPost(it)
                                },
                                onTapReaction = viewModel::tapReaction,
                                isRefreshing = isRefreshing,
                                onRefresh = refreshFeed,
                                isLoadingMore = isLoadingMore,
                                loadMoreError = loadMoreError,
                                onRetryLoadMore = viewModel::retryLoadMore,
                                onRowAppeared = viewModel::loadMoreIfNeeded,
                                searchActive = searchText.isNotBlank(),
                                rowActions =
                                    PulseFeedRowActions(
                                        onOverflow = viewModel::openOverflow,
                                        onDismissSeeded = viewModel::dismissSeededFact,
                                        onToggleSave = viewModel::toggleSave,
                                        // ↻ opens the Repost chooser (contract §2).
                                        onToggleRepost = viewModel::openRepostChooser,
                                        onOpenAuthor = onOpenAuthor,
                                        onChooseReaction = viewModel::chooseReaction,
                                        onReport = viewModel::beginReport,
                                    ),
                            )
                        is PulseFeedUiState.Error ->
                            Box(modifier = Modifier.padding(top = headerHeight)) {
                                ErrorFrame(message = s.message, onRetry = refreshFeed)
                            }
                    }
                }
            },
        )
        // Map mode with the header hidden: the capsule that brings it back.
        PulseHeaderReveal(
            visible = mapMode && headerState.isHidden,
            label = "${surface.title} · ${activeTopic?.label ?: activeIntent.label}",
            reduceMotion = reduceMotion,
            onReveal = headerState::show,
            onMeasured = { headerState.revealBottomPx = it },
            modifier = Modifier.align(Alignment.TopCenter),
        )
        toast?.let { message ->
            Toast(
                text = message,
                appearance =
                    ToastAppearance(
                        background = PantopusColors.appText,
                        foreground = PantopusColors.appTextInverse,
                        textStyle = TextStyle(fontSize = 13.sp),
                        // Clear of the compose button beside it, so a long line ("Reposted. Your connections see
                        // it, and it's on your profile.") wraps instead of running under the button.
                        sideMargin = Spacing.s16 + Spacing.s2,
                    ),
                modifier =
                    Modifier
                        .align(Alignment.BottomCenter)
                        .padding(bottom = Spacing.s16)
                        .testTag("pulseFeedToast"),
                action = shownToastAction,
            )
        }
        if (showsIntentPicker) {
            AlertDialog(
                onDismissRequest = { showsIntentPicker = false },
                title = { Text("Filter by intent") },
                text = {
                    Column {
                        PulseIntent.filterEntries.forEach { intent ->
                            TextButton(
                                onClick = {
                                    showsIntentPicker = false
                                    viewModel.selectIntent(intent)
                                },
                                modifier =
                                    Modifier
                                        .fillMaxWidth()
                                        .testTag("pulseIntentFilter_${intent.key}"),
                            ) {
                                Text(intent.label, color = PantopusColors.appText)
                            }
                        }
                    }
                },
                confirmButton = {},
                dismissButton = {
                    TextButton(onClick = { showsIntentPicker = false }) { Text("Cancel") }
                },
            )
        }
        if (switcherOpen) {
            FeedLocationSwitcherSheet(
                state = switcherState,
                activeLabel = chosenAreaLabel,
                onSelect = { contextBarViewModel.select(it) },
                onRetry = { contextBarViewModel.openSwitcher() },
                onDismiss = { contextBarViewModel.closeSwitcher() },
                onUseMyLocation = {
                    if (hasLocationPermission(context)) {
                        contextBarViewModel.useMyLocation()
                    } else {
                        locationPermissionLauncher.launch(LOCATION_PERMISSIONS)
                    }
                },
                notice = switcherNotice,
                isLocating = switcherLocating,
            )
        }
        if (surface != FeedSurface.Beacons) {
            FeedComposeFAB(
                onClick = { onCompose(activeIntent) },
                modifier =
                    Modifier
                        .align(Alignment.BottomEnd)
                        .padding(end = Spacing.s4, bottom = Spacing.s10)
                        .guidanceAnchor(GuidanceTarget.PulsePost),
            )
        }
    }

    val loadedRows = (state as? PulseFeedUiState.Loaded)?.rows.orEmpty()
    overflowPostId?.let { id ->
        loadedRows.firstOrNull { it.id == id }?.let { row ->
            PostOverflowSheet(
                row = row,
                onToggleProfilePin = {
                    viewModel.dismissOverflow()
                    viewModel.toggleProfilePin(row.id)
                },
                onDismiss = { viewModel.dismissOverflow() },
                onToggleSave = {
                    viewModel.dismissOverflow()
                    viewModel.toggleSave(row.id)
                },
                // The menu's one Repost item opens the same chooser as ↻ (contract §2).
                onToggleRepost = { viewModel.openRepostChooser(row.id) },
                onSendInChat = {
                    viewModel.dismissOverflow()
                    SendInChat.open("post", row.id)
                },
                onShare = {
                    viewModel.dismissOverflow()
                    launchShareSheet(row.id)
                },
                onHide = {
                    viewModel.dismissOverflow()
                    viewModel.hidePost(row.id)
                },
                onNotHelpful = {
                    viewModel.dismissOverflow()
                    viewModel.markNotHelpful(row.id)
                },
                onMuteAuthor = { viewModel.beginMuteAuthor(row.id) },
                onMuteTopic = {
                    viewModel.dismissOverflow()
                    viewModel.muteTopic(row.id)
                },
                onMuteThisTopic = {
                    viewModel.dismissOverflow()
                    viewModel.muteThisTopic(row.id)
                },
                onMarkSolved = {
                    viewModel.dismissOverflow()
                    viewModel.markSolved(row.id)
                },
                onKeepOpen = { viewModel.keepOpen(row.id) },
                onCloseAsk = { viewModel.beginCloseAsk(row.id) },
                onReport = { viewModel.beginReport(row.id) },
                onDelete = { viewModel.beginDelete(row.id) },
                onOpenPlan = {
                    viewModel.dismissOverflow()
                    DeepLinkRouter.handle("/plans/${row.id}")
                },
            )
        }
    }

    repostChooserPostId?.let { id ->
        loadedRows.firstOrNull { it.id == id }?.let { row ->
            PulseRepostChooserSheet(
                isReposted = row.actions.isReposted,
                onToggleRepost = { viewModel.toggleRepost(row.id) },
                onQuote =
                    onQuotePost?.let { quote ->
                        {
                            viewModel.prepareQuote(row.id)
                            quote(row.id)
                        }
                    },
                onDismiss = { viewModel.dismissRepostChooser() },
            )
        }
    }

    closingAskId?.let { id ->
        AlertDialog(
            onDismissRequest = { viewModel.cancelCloseAsk() },
            title = { Text("Close this question?") },
            text = { Text("It leaves Pulse. You can restore it from My posts.") },
            confirmButton = {
                TextButton(
                    onClick = { viewModel.closeAsk(id) },
                    modifier = Modifier.testTag("pulseAskCloseConfirm"),
                ) {
                    Text("Close", color = PantopusColors.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { viewModel.cancelCloseAsk() }) { Text("Cancel") }
            },
        )
    }

    reportingPostId?.let { id ->
        AlertDialog(
            onDismissRequest = { viewModel.cancelReport() },
            title = { Text("Report this post?") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                    Text(
                        text =
                            "Reports are reviewed by the Pantopus team. " +
                                "The author isn't told who reported.",
                        fontSize = 13.sp,
                        color = PantopusColors.appTextSecondary,
                    )
                    pulseReportReasons.forEach { (key, label) ->
                        TextButton(
                            onClick = { viewModel.reportPost(id, key) },
                            modifier =
                                Modifier
                                    .fillMaxWidth()
                                    .testTag("pulseFeedReportReason_$key"),
                        ) {
                            Text(label, color = PantopusColors.appText)
                        }
                    }
                }
            },
            confirmButton = {},
            dismissButton = {
                TextButton(onClick = { viewModel.cancelReport() }) { Text("Cancel") }
            },
        )
    }

    deletingPostId?.let { id ->
        AlertDialog(
            onDismissRequest = { viewModel.cancelDelete() },
            title = { Text("Delete post?") },
            text = { Text("This will permanently remove your post.") },
            confirmButton = {
                TextButton(
                    onClick = { viewModel.deletePost(id) },
                    modifier = Modifier.testTag("pulseFeedDeleteConfirm"),
                ) {
                    Text("Delete", color = PantopusColors.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { viewModel.cancelDelete() }) { Text("Cancel") }
            },
        )
    }

    mutingPostId?.let { id ->
        val name = loadedRows.firstOrNull { it.id == id }?.actions?.muteEntityName ?: "this author"
        AlertDialog(
            onDismissRequest = { viewModel.cancelMuteAuthor() },
            title = { Text("Mute $name?") },
            text = { Text("You won't see their posts in any feed. You can undo this in Settings → Blocked users.") },
            confirmButton = {
                TextButton(
                    onClick = { viewModel.muteAuthor(id) },
                    modifier = Modifier.testTag("pulseFeedMuteConfirm"),
                ) {
                    Text("Mute", color = PantopusColors.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { viewModel.cancelMuteAuthor() }) { Text("Cancel") }
            },
        )
    }

    if (showsPreferences) {
        FeedPreferencesSheet(
            onClose = { viewModel.dismissPreferences() },
            onPrefsChanged = { viewModel.refresh() },
            onTopicUnmuted = viewModel::topicUnmuted,
        )
    }
}

/** Report reasons accepted by `reportPostSchema` (`backend/routes/posts.js:3168`). */
internal val pulseReportReasons =
    listOf(
        "spam" to "Spam",
        "harassment" to "Harassment",
        "inappropriate" to "Inappropriate content",
        "misinformation" to "Misinformation",
        "safety" to "Safety concern",
        "other" to "Other",
    )

/**
 * Per-row callbacks handed down to [PulsePostCard]. Bundled so
 * [PopulatedFrame] keeps a readable signature.
 */
internal data class PulseFeedRowActions(
    val onOverflow: (String) -> Unit = {},
    val onDismissSeeded: (String) -> Unit = {},
    val onToggleSave: (String) -> Unit = {},
    val onToggleRepost: (String) -> Unit = {},
    val onOpenAuthor: ((PulseAuthorLink) -> Unit)? = null,
    /** The emoji picked in a card's reaction picker, with the post's id. */
    val onChooseReaction: (String, PostReactionEmoji) -> Unit = { _, _ -> },
    /** Report post, from a made-up name's small card, with the post's id. */
    val onReport: (String) -> Unit = {},
)

/**
 * Nearby / Connections surface toggle — RN
 * `src/components/feed/FeedSurfaceTabs.tsx:19-33`. Switching hits
 * `GET /api/posts/feed?surface=place|connections`.
 */
@Composable
private fun FeedSurfaceTabs(
    active: FeedSurface,
    /** Drawn at the row's end: the Pulse tab's Ask, search and preferences. */
    trailing: (@Composable () -> Unit)? = null,
    onSelect: (FeedSurface) -> Unit,
) {
    Box(modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface)) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s3),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(modifier = Modifier.weight(1f).selectableGroup()) {
                FeedSurface.toggleSurfaces.forEach { tab ->
                    val isActive = tab == active
                    val tint = if (isActive) PantopusColors.primary600 else PantopusColors.appTextSecondary
                    Box(
                        modifier =
                            Modifier
                                .weight(1f)
                                // As tall as the buttons beside the tabs, so the active line sits on the row's edge.
                                .then(if (trailing != null) Modifier.heightIn(min = 48.dp) else Modifier)
                                .selectable(selected = isActive, role = Role.Tab) { onSelect(tab) }
                                .semantics { contentDescription = tab.toggleLabel }
                                .testTag("pulseSurfaceTab_${tab.name.lowercase()}"),
                        contentAlignment = Alignment.Center,
                    ) {
                        Row(
                            modifier = Modifier.padding(vertical = 10.dp),
                            horizontalArrangement = Arrangement.Center,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            PantopusIconImage(
                                icon = tab.toggleIcon,
                                contentDescription = null,
                                size = 15.dp,
                                tint = tint,
                            )
                            Spacer(modifier = Modifier.size(6.dp))
                            Text(
                                text = tab.toggleLabel,
                                fontSize = 14.sp,
                                fontWeight = if (isActive) FontWeight.Bold else FontWeight.Medium,
                                color = tint,
                            )
                        }
                        if (isActive) {
                            Box(
                                modifier =
                                    Modifier
                                        .align(Alignment.BottomCenter)
                                        .fillMaxWidth()
                                        .height(2.dp)
                                        .background(PantopusColors.primary600),
                            )
                        }
                    }
                }
            }
            trailing?.let {
                Spacer(modifier = Modifier.size(Spacing.s2))
                it()
            }
        }
        Box(
            modifier =
                Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .height(1.dp)
                    .background(PantopusColors.appBorder),
        )
    }
}

/**
 * Card overflow menu — save / repost / share / hide / not-helpful / mute /
 * mark-solved / report / delete, gated exactly as RN gates them
 * (`PostCard.tsx:382-397, 445-470, 507-527`).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PostOverflowSheet(
    row: PulsePostCardContent,
    onDismiss: () -> Unit,
    onToggleSave: () -> Unit,
    onToggleRepost: () -> Unit,
    onSendInChat: () -> Unit,
    onShare: () -> Unit,
    onHide: () -> Unit,
    onNotHelpful: () -> Unit,
    onMuteAuthor: () -> Unit,
    onMuteTopic: () -> Unit,
    onMuteThisTopic: () -> Unit,
    onMarkSolved: () -> Unit,
    onKeepOpen: () -> Unit,
    onCloseAsk: () -> Unit,
    onReport: () -> Unit,
    onDelete: () -> Unit,
    onToggleProfilePin: () -> Unit = {},
    onOpenPlan: () -> Unit = {},
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val actions = row.actions
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = PantopusColors.appBg,
        modifier = Modifier.testTag("pulseFeedOverflowSheet"),
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            Text(
                text = "Post options",
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
            )
            if (actions.canOpenPlan) {
                OverflowAction(label = "Open plan", testTag = "pulseFeedOverflowOpenPlan", onClick = onOpenPlan)
            }
            OverflowAction(
                label = if (actions.isSaved) PulsePostCopy.REMOVE_SAVED_LABEL else PulsePostCopy.SAVE_LABEL,
                testTag = "pulseFeedOverflowSave",
                onClick = onToggleSave,
            )
            OverflowAction(
                label = if (actions.isReposted) PulsePostCopy.UNDO_REPOST else PulsePostCopy.REPOST,
                testTag = "pulseFeedOverflowRepost",
                onClick = onToggleRepost,
            )
            OverflowAction(label = "Send in a chat", testTag = "pulseFeedOverflowSendInChat", onClick = onSendInChat)
            if (actions.canShareExternally) {
                OverflowAction(label = "Share…", testTag = "pulseFeedOverflowShare", onClick = onShare)
            }
            OverflowAction(label = "Hide this post", testTag = "pulseFeedOverflowHide", onClick = onHide)
            if (actions.canFlagNotHelpful) {
                OverflowAction(
                    label = "Not helpful here",
                    testTag = "pulseFeedOverflowNotHelpful",
                    onClick = onNotHelpful,
                )
            }
            if (actions.canMuteAuthor) {
                OverflowAction(
                    label = "Mute ${actions.muteEntityName}",
                    testTag = "pulseFeedOverflowMuteAuthor",
                    onClick = onMuteAuthor,
                )
            }
            if (actions.canMuteThisTopic) {
                OverflowAction(
                    label = "Mute this topic",
                    testTag = "pulseFeedOverflowMuteThisTopic",
                    onClick = onMuteThisTopic,
                )
            }
            val topic = actions.topicLabel
            if (actions.canMuteTopic && !topic.isNullOrEmpty()) {
                OverflowAction(
                    label = "Mute $topic posts",
                    testTag = "pulseFeedOverflowMuteTopic",
                    onClick = onMuteTopic,
                )
            }
            if (actions.canMarkSolved) {
                OverflowAction(
                    label = "Mark solved",
                    testTag = "pulseFeedOverflowMarkSolved",
                    onClick = onMarkSolved,
                )
            }
            if (actions.canKeepOpen) {
                OverflowAction(label = "Keep open 7 more days", testTag = "pulseAskKeepOpen", onClick = onKeepOpen)
            }
            if (actions.canCloseAsk) {
                OverflowAction(label = "Close", testTag = "pulseAskClose", onClick = onCloseAsk)
            }
            if (actions.canReport) {
                OverflowAction(
                    label = "Report post",
                    testTag = "pulseFeedOverflowReport",
                    isDestructive = true,
                    onClick = onReport,
                )
            }
            actions.profilePinned?.let { pinned ->
                OverflowAction(
                    label = if (pinned) ProfilePinCopy.UNPIN else ProfilePinCopy.PIN,
                    testTag = "pulseFeedOverflowProfilePin",
                    onClick = onToggleProfilePin,
                )
            }
            if (actions.canDelete) {
                OverflowAction(
                    label = "Delete post",
                    testTag = "pulseFeedOverflowDelete",
                    isDestructive = true,
                    onClick = onDelete,
                )
            }
            OverflowAction(label = "Cancel", testTag = "pulseFeedOverflowCancel", onClick = onDismiss)
            Spacer(modifier = Modifier.height(Spacing.s6))
        }
    }
}

@Composable
private fun OverflowAction(
    label: String,
    testTag: String,
    isDestructive: Boolean = false,
    onClick: () -> Unit,
) {
    TextButton(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth().testTag(testTag),
    ) {
        Text(
            text = label,
            color = if (isDestructive) PantopusColors.error else PantopusColors.appText,
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/**
 * List / Map segmented pill. RN hides it on the `personas` (Beacons)
 * surface — `src/components/feed/FeedHeader.tsx:36`.
 */
@Composable
private fun ViewModeToggle(
    active: FeedViewMode,
    onSelect: (FeedViewMode) -> Unit,
) {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.appSurfaceSunken)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                .padding(3.dp)
                .testTag("pulseViewModeToggle")
                .selectableGroup(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        FeedViewMode.entries.forEach { mode ->
            val selected = mode == active
            Row(
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(if (selected) PantopusColors.primary600 else PantopusColors.appSurfaceSunken)
                        .selectable(selected = selected, role = Role.RadioButton) { onSelect(mode) }
                        .padding(horizontal = 10.dp, vertical = 5.dp)
                        .testTag("pulseViewModeSegment_${mode.key}"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                PantopusIconImage(
                    icon = if (mode == FeedViewMode.List) PantopusIcon.List else PantopusIcon.Map,
                    contentDescription = null,
                    size = 13.dp,
                    tint = if (selected) PantopusColors.appTextInverse else PantopusColors.appTextSecondary,
                )
                Text(
                    text = mode.label,
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.Bold,
                    color = if (selected) PantopusColors.appTextInverse else PantopusColors.appTextSecondary,
                )
            }
        }
    }
}

/** Above this font scale the Pulse bar's List / Map segment moves under the title. */
private const val LARGE_TEXT_SCALE = 1.3f

/** With Ask Pantopus as a fourth button, the bar's one line needs about this width (dp) at 100 % text. */
private const val ASK_ONE_LINE_WIDTH_DP = 420

@Composable
private fun TopBar(
    title: String,
    onBack: (() -> Unit)?,
    onSearchTap: (() -> Unit)? = null,
    onFilterTap: (() -> Unit)? = null,
    onPreferencesTap: (() -> Unit)? = null,
    /** Non-null (the Pulse tab) gathers Connections and Pulse preferences into one "More" menu. */
    topMenu: FeedTopMenu? = null,
    /** Non-null renders the List / Map segment (hidden on Beacons). */
    viewMode: FeedViewMode? = null,
    onViewModeChange: (FeedViewMode) -> Unit = {},
    /** Non-null shows Ask Pantopus (AI assistant phase 1). */
    onAskTap: (() -> Unit)? = null,
) {
    // With large text the title, the List / Map segment and three 48 dp buttons don't fit on one line;
    // with Ask as a fourth button they don't fit on most phones, so the segment moves under the title there too.
    val fontScale = LocalDensity.current.fontScale
    val askCrowds = onAskTap != null && LocalConfiguration.current.screenWidthDp < ASK_ONE_LINE_WIDTH_DP * fontScale
    val stackToggle = viewMode != null && (fontScale > LARGE_TEXT_SCALE || askCrowds)
    Box(modifier = Modifier.fillMaxWidth().background(PantopusColors.appBg)) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = Spacing.s4, vertical = Spacing.s2),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (onBack != null) {
                    Box(
                        modifier =
                            Modifier
                                .size(48.dp)
                                .clickable(onClick = onBack)
                                .testTag("pulseBackButton"),
                        contentAlignment = Alignment.Center,
                    ) {
                        PantopusIconImage(
                            icon = PantopusIcon.ChevronLeft,
                            contentDescription = "Back",
                            size = 22.dp,
                            tint = PantopusColors.appText,
                        )
                    }
                    Spacer(modifier = Modifier.size(8.dp))
                }
                Text(
                    text = title,
                    fontSize = 22.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appText,
                    modifier = Modifier.semantics { heading() },
                )
                Spacer(modifier = Modifier.weight(1f))
                if (viewMode != null && !stackToggle) {
                    ViewModeToggle(active = viewMode, onSelect = onViewModeChange)
                    Spacer(modifier = Modifier.size(Spacing.s2))
                }
                if (onAskTap != null) AskButton(onAskTap)
                if (onSearchTap != null) SearchButton(onSearchTap)
                if (onFilterTap != null) {
                    HeaderIconButton(PantopusIcon.Filter, "Filter by intent", "pulseFilterButton", onClick = onFilterTap)
                }
                PreferencesButton(onPreferencesTap, topMenu)
            }
            if (viewMode != null && stackToggle) {
                ViewModeToggle(active = viewMode, onSelect = onViewModeChange)
            }
        }
        Box(
            modifier =
                Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .height(1.dp)
                    .background(PantopusColors.appBorder),
        )
    }
}

/** The Pulse tab's top row (founder decision 2026-11-07): List | Map as the big switch, beside the side-menu button. */
@Composable
private fun MapSwitchBar(
    active: FeedViewMode,
    onSelect: (FeedViewMode) -> Unit,
    onOpenMenu: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.appBg)
                .padding(start = Spacing.s1, end = Spacing.s1, top = Spacing.s1, bottom = Spacing.s1),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // ☰ first, the chat button last (founder decision 2026-11-08).
        NavigationMenuButton(onClick = onOpenMenu, testTag = "nearby.menu")
        Row(
            modifier =
                Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(PantopusColors.appSurfaceSunken)
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                    .padding(3.dp)
                    .testTag("pulseViewModeToggle")
                    .selectableGroup(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            FeedViewMode.entries.forEach { mode ->
                val selected = mode == active
                val tint = if (selected) PantopusColors.appTextInverse else PantopusColors.appTextSecondary
                Row(
                    modifier =
                        Modifier
                            .weight(1f)
                            .heightIn(min = 40.dp)
                            .clip(RoundedCornerShape(Radii.pill))
                            .background(if (selected) PantopusColors.primary600 else PantopusColors.appSurfaceSunken)
                            .selectable(selected = selected, role = Role.RadioButton) { onSelect(mode) }
                            .testTag("pulseViewModeSegment_${mode.key}"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
                ) {
                    PantopusIconImage(
                        icon = if (mode == FeedViewMode.List) PantopusIcon.List else PantopusIcon.Map,
                        contentDescription = null,
                        size = 17.dp,
                        tint = tint,
                    )
                    // One line: at the largest text on a small phone "Map" broke in two beside 🔍 and +.
                    Text(
                        text = mode.label,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Bold,
                        color = tint,
                        softWrap = false,
                        overflow = TextOverflow.Visible,
                    )
                }
            }
        }
        // 🔍 Order, book & shop and + Create or ask, beside the chat button (nav simplification spec 2.1).
        ShopSearchButton(testTag = "nearby.shop", size = 40.dp)
        CreateAskButton(testTag = "nearby.create", size = 40.dp)
        MessagesButton(testTag = "nearby.chat")
    }
}

/**
 * Ask, search and the preferences: the end of the Nearby | Connections row in the Pulse tab's header. The filter button
 * stays out: the chips below offer the same list.
 */
@Composable
private fun HeaderTools(
    onAskTap: (() -> Unit)?,
    onSearchTap: () -> Unit,
    onPreferencesTap: () -> Unit,
    topMenu: FeedTopMenu?,
) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (onAskTap != null) AskButton(onAskTap)
        SearchButton(onSearchTap)
        PreferencesButton(onPreferencesTap, topMenu)
    }
}

@Composable
private fun AskButton(onClick: () -> Unit) {
    HeaderIconButton(PantopusIcon.Sparkles, "Ask Pantopus", "pulseAskPantopus", tint = PantopusColors.magic, onClick = onClick)
}

@Composable
private fun SearchButton(onClick: () -> Unit) {
    HeaderIconButton(PantopusIcon.Search, "Search posts", "pulseSearchButton", onClick = onClick)
}

/** Pulse preferences, or the Pulse tab's "More" menu (Connections and the preferences) when there is one. */
@Composable
private fun PreferencesButton(
    onPreferencesTap: (() -> Unit)?,
    topMenu: FeedTopMenu?,
) {
    when {
        topMenu != null -> PulseMoreMenu(menu = topMenu, onPreferences = onPreferencesTap)
        onPreferencesTap != null ->
            HeaderIconButton(PantopusIcon.SlidersHorizontal, "Pulse preferences", "pulsePreferencesButton", onClick = onPreferencesTap)
    }
}

/** One of the Pulse header's 48 dp icon buttons. */
@Composable
private fun HeaderIconButton(
    icon: PantopusIcon,
    description: String,
    tag: String,
    tint: Color = PantopusColors.appText,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .size(48.dp)
                .clickable(onClick = onClick)
                .testTag(tag)
                .semantics { contentDescription = description },
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 20.dp, tint = tint)
    }
}

/**
 * The Pulse tab's top-right menu (Pulse build S3): Nearby's people entries moved here, beside the page's preferences.
 * iOS draws the same entries (`FeedTopMenu`).
 */
data class FeedTopMenu(
    /** Opens Connections (the existing screen). */
    val onOpenConnections: () -> Unit,
    /** Opens Beacon updates; null while that launch cut is on. */
    val onOpenBeacons: (() -> Unit)? = null,
)

/** Connections (and Beacons while that launch cut is off), then the page's preferences. */
@Composable
private fun PulseMoreMenu(
    menu: FeedTopMenu,
    onPreferences: (() -> Unit)?,
) {
    var open by remember { mutableStateOf(false) }
    Box {
        Box(
            modifier =
                Modifier
                    .size(48.dp)
                    .clickable(onClickLabel = "Open the menu", role = Role.Button) { open = true }
                    .testTag("pulseMoreMenu")
                    .semantics { contentDescription = "More" },
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.MoreVertical,
                contentDescription = null,
                size = 20.dp,
                tint = PantopusColors.appText,
            )
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            PulseMenuItem("Connections", PantopusIcon.Users, "pulseMenuConnections") {
                open = false
                menu.onOpenConnections()
            }
            menu.onOpenBeacons?.let { action ->
                PulseMenuItem("Beacons", PantopusIcon.Radio, "pulseMenuBeacons") {
                    open = false
                    action()
                }
            }
            onPreferences?.let { action ->
                PulseMenuItem("Pulse preferences", PantopusIcon.SlidersHorizontal, "pulseMenuPreferences") {
                    open = false
                    action()
                }
            }
        }
    }
}

@Composable
private fun PulseMenuItem(
    title: String,
    icon: PantopusIcon,
    tag: String,
    onClick: () -> Unit,
) {
    DropdownMenuItem(
        text = { Text(title, color = PantopusColors.appText) },
        leadingIcon = { PantopusIconImage(icon = icon, contentDescription = null, size = 18.dp, tint = PantopusColors.appText) },
        onClick = onClick,
        modifier = Modifier.testTag(tag),
    )
}

@Composable
private fun LoadingFrame() {
    Column(
        modifier =
            Modifier.fillMaxSize().padding(
                vertical = Spacing.s3,
            ).background(PantopusColors.appBorderSubtle).testTag("pulseFeedLoading"),
        verticalArrangement = Arrangement.spacedBy(1.dp),
    ) {
        FeedSkeletonCard(edgeToEdge = true)
        FeedSkeletonCard(withTitle = true, edgeToEdge = true)
        FeedSkeletonCard(edgeToEdge = true)
        FeedSkeletonCard(edgeToEdge = true)
    }
}

/**
 * Centered empty-state for a feed surface (Pulse radio glyph / Beacons rss
 * glyph). `internal` so the Pulse / Beacons snapshot tests can render it
 * directly from a [FeedSurface] descriptor.
 */
@Composable
internal fun FeedEmptyState(
    content: FeedEmptyContent,
    onCta: () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .padding(Spacing.s5)
                .testTag("pulseFeedEmpty"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Box(
            modifier =
                Modifier
                    .size(72.dp)
                    .clip(CircleShape)
                    .background(PantopusColors.primary50),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = content.icon,
                contentDescription = null,
                size = 32.dp,
                tint = PantopusColors.primary600,
            )
        }
        Spacer(modifier = Modifier.size(Spacing.s3))
        Text(
            text = content.headline,
            fontSize = 20.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
            textAlign = TextAlign.Center,
        )
        Spacer(modifier = Modifier.size(Spacing.s2))
        Text(
            text = content.body,
            fontSize = 13.5.sp,
            color = PantopusColors.appTextSecondary,
            textAlign = TextAlign.Center,
        )
        Spacer(modifier = Modifier.size(Spacing.s4))
        Box(
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(PantopusColors.primary600)
                    .clickable(onClick = onCta)
                    .padding(horizontal = 22.dp)
                    .height(44.dp)
                    .testTag(content.ctaTag),
            contentAlignment = Alignment.Center,
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                PantopusIconImage(
                    icon = content.ctaIcon,
                    contentDescription = null,
                    size = 15.dp,
                    tint = PantopusColors.appTextInverse,
                )
                Text(
                    text = content.ctaLabel,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appTextInverse,
                )
            }
        }
        val emphasis = content.footerEmphasis
        if (!emphasis.isNullOrEmpty()) {
            Spacer(modifier = Modifier.size(Spacing.s4))
            Row(
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(Radii.md))
                        .background(PantopusColors.appSurface)
                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.md))
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                PantopusIconImage(
                    icon = content.footerIcon,
                    contentDescription = null,
                    size = 13.dp,
                    tint = PantopusColors.appTextMuted,
                )
                Text(
                    text =
                        buildAnnotatedString {
                            append(content.footerLead)
                            withStyle(
                                SpanStyle(
                                    fontWeight = FontWeight.Bold,
                                    color = PantopusColors.appTextStrong,
                                ),
                            ) { append(emphasis) }
                            append(content.footerTrail)
                        },
                    fontSize = 11.5.sp,
                    color = PantopusColors.appTextSecondary,
                )
            }
        }
    }
}

/**
 * The loaded posts. The list scrolls under the Pulse header: its first row starts [contentTop] down, the header
 * follows the scroll ([collapsingHeader]), and the "new posts" pill and the pull-to-refresh indicator sit below the
 * header's bottom edge ([headerBottom], px).
 */
@OptIn(ExperimentalMaterialApi::class)
@Composable
private fun PopulatedFrame(
    state: PulseFeedUiState.Loaded,
    header: (@Composable () -> Unit)? = null,
    collapsingHeader: PulseHeaderState? = null,
    scrollToTop: Flow<Unit>? = null,
    contentTop: Dp = 0.dp,
    headerBottom: () -> Int = { 0 },
    onTapPost: (String) -> Unit,
    onTapReaction: (String) -> Unit,
    isRefreshing: Boolean,
    onRefresh: () -> Unit,
    isLoadingMore: Boolean = false,
    loadMoreError: String? = null,
    onRetryLoadMore: () -> Unit = {},
    onRowAppeared: (String) -> Unit = {},
    searchActive: Boolean = false,
    rowActions: PulseFeedRowActions = PulseFeedRowActions(),
    newPostCount: Int = 0,
    onShowNewPosts: () -> Unit = {},
    onReadingPosition: (Boolean) -> Unit = {},
) {
    val pullState = rememberPullRefreshState(refreshing = isRefreshing, onRefresh = onRefresh)
    val listState = rememberLazyListState()
    var scrollToNewPosts by remember { mutableStateOf(false) }
    LaunchedEffect(listState) {
        snapshotFlow { listState.firstVisibleItemIndex == 0 && listState.firstVisibleItemScrollOffset == 0 }
            .distinctUntilChanged().collect { onReadingPosition(it) }
    }
    // A new first post (yours after posting, or one a refresh brought in) is inserted above the row the list is
    // anchored to, so it would sit out of sight: show it when the person was at the top.
    val firstRowId = state.rows.firstOrNull()?.id
    var seenFirstRowId by remember { mutableStateOf(firstRowId) }
    LaunchedEffect(firstRowId, scrollToNewPosts) {
        val previous = seenFirstRowId
        seenFirstRowId = firstRowId
        if (scrollToNewPosts) {
            listState.scrollToItem(0)
            scrollToNewPosts = false
            return@LaunchedEffect
        }
        if (previous == null || firstRowId == null || previous == firstRowId) return@LaunchedEffect
        if (listState.firstVisibleItemIndex <= 1) listState.animateScrollToItem(0)
    }
    // The quiet-state card usually arrives after the posts and lands above the row the list is anchored to: show it
    // when the person was at the top.
    LaunchedEffect(header != null) {
        if (header != null && listState.firstVisibleItemIndex <= 1) listState.scrollToItem(0)
    }
    PulseHeaderFollowsList(collapsingHeader, listState)
    LaunchedEffect(listState, scrollToTop) { scrollToTop?.collect { listState.animateScrollToItem(0) } }
    // While typing in Search posts, the first tap on the posts only puts the keyboard away; the next one opens a post.
    Box(modifier = Modifier.fillMaxSize().firstTapClosesKeyboard().pullRefresh(pullState)) {
        LazyColumn(
            state = listState,
            modifier = Modifier.fillMaxSize().testTag("pulseFeedList"),
            contentPadding =
                PaddingValues(top = contentTop + Spacing.s3, bottom = Spacing.s3),
            verticalArrangement = Arrangement.spacedBy(Spacing.s0),
        ) {
            header?.let { card -> item(key = "quietStateCard") { Box(Modifier.padding(Spacing.s3)) { card() } } }
            if (state.rows.isEmpty() && searchActive) {
                item(key = "searchEmpty") {
                    Text(
                        text = "No loaded posts match your search",
                        fontSize = 14.sp,
                        color = PantopusColors.appTextSecondary,
                        textAlign = TextAlign.Center,
                        modifier =
                            Modifier.fillMaxWidth().padding(vertical = Spacing.s10)
                                .testTag("pulseSearchEmpty"),
                    )
                }
            }
            items(items = state.rows, key = { it.id }) { row ->
                LaunchedEffect(row.id) { onRowAppeared(row.id) }
                FeedPostRow(row, onTapPost, onTapReaction, rowActions)
            }
            if (isLoadingMore) {
                item {
                    Box(
                        modifier =
                            Modifier
                                .fillMaxWidth()
                                .padding(Spacing.s3)
                                .testTag("pulseFeedLoadingMore"),
                        contentAlignment = Alignment.Center,
                    ) {
                        CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.size(22.dp))
                    }
                }
            }
            loadMoreError?.let { message ->
                item {
                    Column(
                        modifier =
                            Modifier
                                .fillMaxWidth()
                                .padding(Spacing.s3)
                                .testTag("pulseFeedLoadMoreError"),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text(
                            text = message,
                            color = PantopusColors.appTextSecondary,
                            textAlign = TextAlign.Center,
                        )
                        TextButton(onClick = onRetryLoadMore) { Text("Try again") }
                    }
                }
            }
            item { Spacer(modifier = Modifier.height(80.dp)) }
        }
        if (newPostCount > 0) {
            TextButton(
                onClick = {
                    scrollToNewPosts = true
                    onShowNewPosts()
                },
                modifier =
                    Modifier.align(Alignment.TopCenter).offset { IntOffset(0, headerBottom()) }.padding(top = Spacing.s2)
                        .clip(RoundedCornerShape(Radii.pill)).background(PantopusColors.appSurface)
                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                        .testTag("pulseNewPosts"),
            ) {
                Text(if (newPostCount == 1) "1 new post ↑" else "$newPostCount new posts ↑", color = PantopusColors.appText)
            }
        }
        PullRefreshIndicator(
            refreshing = isRefreshing,
            state = pullState,
            modifier = Modifier.align(Alignment.TopCenter).offset { IntOffset(0, headerBottom()) },
            contentColor = PantopusColors.primary600,
        )
    }
}

@Composable
private fun ErrorFrame(
    message: String,
    onRetry: () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .padding(Spacing.s5)
                .testTag("pulseFeedError"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        PantopusIconImage(
            icon = PantopusIcon.AlertCircle,
            contentDescription = null,
            size = 40.dp,
            tint = PantopusColors.error,
        )
        Spacer(modifier = Modifier.size(Spacing.s3))
        Text(
            text = "Couldn't load Pulse",
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
        )
        Spacer(modifier = Modifier.size(Spacing.s2))
        Text(
            text = message,
            fontSize = 13.5.sp,
            color = PantopusColors.appTextSecondary,
        )
        Spacer(modifier = Modifier.size(Spacing.s4))
        Box(
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(PantopusColors.primary600)
                    .clickable(onClick = onRetry)
                    .padding(horizontal = 22.dp)
                    .height(44.dp)
                    .testTag("pulseFeedRetry"),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = "Try again",
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appTextInverse,
            )
        }
    }
}

private val LOCATION_PERMISSIONS =
    arrayOf(
        Manifest.permission.ACCESS_FINE_LOCATION,
        Manifest.permission.ACCESS_COARSE_LOCATION,
    )

private fun hasLocationPermission(context: Context): Boolean =
    ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

@Composable
private fun FeedPostRow(
    row: PulsePostCardContent,
    onTapPost: (String) -> Unit,
    onTapReaction: (String) -> Unit,
    rowActions: PulseFeedRowActions,
) {
    val seeded = row.actions.isSeeded
    PulsePostCard(
        content = row,
        // A cold-start tip isn't a post: there's no page to open (its X dismisses it).
        onTap = if (seeded) null else ({ onTapPost(row.id) }),
        onPrimaryReaction = { onTapReaction(row.id) },
        onRSVP = if (row.attendees == null) null else ({ onTapReaction(row.id) }),
        onReact = { emoji -> rowActions.onChooseReaction(row.id, emoji) },
        onOverflow = if (seeded) null else ({ rowActions.onOverflow(row.id) }),
        onDismissSeeded = if (seeded) ({ rowActions.onDismissSeeded(row.id) }) else null,
        onToggleSave = if (seeded) null else ({ rowActions.onToggleSave(row.id) }),
        onToggleRepost = if (seeded) null else ({ rowActions.onToggleRepost(row.id) }),
        onOpenAuthor = row.authorLink?.let { link -> rowActions.onOpenAuthor?.let { open -> { open(link) } } },
        // The quoted card opens the original's page, as a tap on its own card would.
        onOpenQuoted = onTapPost,
        onReport = if (seeded || row.actions.isOwner) null else ({ rowActions.onReport(row.id) }),
    )
}
