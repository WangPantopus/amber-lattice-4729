@file:Suppress("MatchingDeclarationName", "LongParameterList", "MagicNumber")

package app.pantopus.android.ui.screens.crewday

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.ErrorState
import app.pantopus.android.ui.components.LocalHostedInTab
import app.pantopus.android.ui.components.OfflineBannerHost
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.crewday.crew.LocalCrewDayKeptRoom
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBarAction
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.StateFlow
import javax.inject.Inject

/** Whether the phone is online, for the strip over every Crew Day page. */
@HiltViewModel
class CrewDayConnectionViewModel
    @Inject
    constructor(
        monitor: NetworkMonitor,
    ) : ViewModel() {
        val isOnline: StateFlow<Boolean> = monitor.isOnline
    }

/** Wide enough to read, and never stretched across a tablet. */
private val PAGE_WIDTH = 640.dp

/**
 * A Crew Day page: its bar, what it shows ([state]) and its notices. [crew]: one of the crew's own pages, whose buttons
 * are Business Mode's violet.
 */
@Composable
fun <T> CrewDayPage(
    title: String,
    onBack: () -> Unit,
    state: CrewDayUiState<T>,
    onRetry: () -> Unit,
    tag: String,
    toast: ToastController,
    crew: Boolean = false,
    action: ContentDetailTopBarAction? = null,
    secondaryAction: ContentDetailTopBarAction? = null,
    connection: CrewDayConnectionViewModel = hiltViewModel(),
    /** The page itself says what no signal means here, so the strip doesn't say it again. */
    saysOffline: Boolean = false,
    /** Stays over the page whatever it shows: also while it can't be read. */
    above: (@Composable () -> Unit)? = null,
    content: @Composable (T) -> Unit,
) {
    val online by connection.isOnline.collectAsStateWithLifecycle()
    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag(tag)) {
        Column(modifier = Modifier.fillMaxSize()) {
            ContentDetailTopBar(title = title, onBack = onBack, action = action, secondaryAction = secondaryAction)
            OfflineBannerHost(isOffline = !online && !saysOffline) {
                CompositionLocalProvider(LocalHostedInTab provides crew) {
                    // Kept work over a page that can't be read takes less room, so "Try again" fits under it; where even that doesn't
                    // (a phone on its side, very large text) the page scrolls. It stands at one place in the tree either way, so a
                    // sheet open over it stays open when the page can be read again.
                    val cramped = above != null && state is CrewDayUiState.Error && !state.closed
                    val scroll = rememberScrollState()
                    BoxWithConstraints {
                        val room = (maxHeight - ERROR_ROOM).coerceAtLeast(KEPT_LEAST)
                        Column(
                            modifier = if (cramped) Modifier.fillMaxSize().verticalScroll(scroll) else Modifier,
                            verticalArrangement = if (cramped) Arrangement.Center else Arrangement.Top,
                        ) {
                            CompositionLocalProvider(LocalCrewDayKeptRoom provides room.takeIf { cramped }) { above?.invoke() }
                            when (state) {
                                CrewDayUiState.Loading -> CrewDaySkeleton()
                                is CrewDayUiState.Error ->
                                    if (state.closed) {
                                        EmptyState(
                                            icon = PantopusIcon.Info,
                                            headline = "You can't open this",
                                            subcopy = state.message,
                                            ctaTitle = "Go back",
                                            onCta = onBack,
                                        )
                                    } else {
                                        ErrorState(
                                            message = state.message,
                                            onRetry = onRetry,
                                            modifier = if (cramped) Modifier.padding(vertical = Spacing.s4) else Modifier,
                                        )
                                    }
                                is CrewDayUiState.Loaded -> content(state.data)
                            }
                        }
                    }
                }
            }
        }
        ToastHost(controller = toast)
    }
}

/** About what the words and "Try again" of an unreadable page stand on, and the least the work kept over them is given. */
private val ERROR_ROOM = 300.dp
private val KEPT_LEAST = 200.dp

/**
 * A page's scrolling column, in the middle of a wide window. When [stands] changes (the visit is paid, the day is
 * confirmed), the page goes back to its top, where it says so.
 */
@Composable
fun CrewDayColumn(
    modifier: Modifier = Modifier,
    scroll: ScrollState = rememberScrollState(),
    padded: Boolean = true,
    stands: String? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    var shown by rememberSaveable { mutableStateOf(stands) }
    LaunchedEffect(stands) {
        if (stands != shown) {
            shown = stands
            scroll.animateScrollTo(0)
        }
    }
    Box(modifier = modifier.fillMaxSize().verticalScroll(scroll), contentAlignment = Alignment.TopCenter) {
        Column(
            modifier =
                Modifier
                    .widthIn(max = PAGE_WIDTH)
                    .fillMaxWidth()
                    .then(
                        if (padded) Modifier.padding(horizontal = Spacing.s4).padding(top = Spacing.s4, bottom = Spacing.s10) else Modifier,
                    ),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
            content = content,
        )
    }
}

/** The shape of a page while it is read: its title, where it stands, its buttons and cards. */
@Composable
fun CrewDaySkeleton(modifier: Modifier = Modifier) {
    Column(
        modifier = modifier.fillMaxWidth().padding(Spacing.s4).testTag("crewDay.loading"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        Shimmer(width = 220.dp, height = 28.dp, cornerRadius = Radii.md)
        listOf(96, 48, 160, 120).forEach {
            Shimmer(width = 328.dp, height = it.dp, cornerRadius = Radii.xl, modifier = Modifier.fillMaxWidth())
        }
    }
}

/** A sheet for one step: its title, what it means, then the step. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CrewDaySheet(
    title: String,
    onDismiss: () -> Unit,
    tag: String,
    subhead: String? = null,
    /** Stays at the sheet's foot over whatever scrolls: its one step. */
    foot: (@Composable ColumnScope.() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        modifier = Modifier.sheetKeyboardRules(),
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appSurface,
    ) {
        Column(modifier = Modifier.fillMaxWidth().imePadding().navigationBarsPadding().testTag(tag)) {
            Column(
                modifier =
                    Modifier
                        .weight(1f, fill = false)
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = Spacing.s4)
                        .padding(bottom = Spacing.s5),
                verticalArrangement = Arrangement.spacedBy(Spacing.s4),
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                    CrewDayHeading(title, style = PantopusTextStyle.h3)
                    subhead?.let { CrewDayQuiet(it) }
                }
                content()
            }
            foot?.let {
                HorizontalDivider(color = PantopusColors.appBorder)
                Column(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s4, vertical = Spacing.s3),
                    verticalArrangement = Arrangement.spacedBy(Spacing.s2),
                    content = it,
                )
            }
        }
    }
}
