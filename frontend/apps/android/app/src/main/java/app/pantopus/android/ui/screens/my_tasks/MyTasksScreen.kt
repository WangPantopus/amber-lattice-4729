@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.my_tasks

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.models.gigs.MyGigDto
import app.pantopus.android.ui.screens.gigs.again.VisitPage
import app.pantopus.android.ui.screens.gigs.again.VisitRequestCards
import app.pantopus.android.ui.screens.gigs.again.VisitSide
import app.pantopus.android.ui.screens.insights.InsightsRow
import app.pantopus.android.ui.screens.shared.activity_filter_sheet.ActivityFilterSheet
import app.pantopus.android.ui.screens.shared.list_of_rows.ListOfRowsScreen

/** Test tag on the My tasks V2 root container. */
const val MY_TASKS_TAG = "my-tasks"

/**
 * T5.3.2 — My tasks V2 (poster side). Thin wrapper around
 * [ListOfRowsScreen]. Four tabs (Open / Active / Done / Closed),
 * 56dp canonical-create FAB, filter icon in the top-bar trailing slot,
 * and an open-tab banner summarising new bids + closing-soon counts.
 * All bespoke logic lives in [MyTasksViewModel].
 */
@Composable
@Suppress("LongParameterList")
fun MyTasksScreen(
    onBack: () -> Unit,
    onOpenTask: (MyGigDto) -> Unit,
    onOpenBids: (MyGigDto) -> Unit = {},
    onEditTask: (MyGigDto) -> Unit = {},
    onMessageWorker: (MyGigDto) -> Unit = {},
    onLeaveReview: (MyGigDto) -> Unit = {},
    onPostTask: () -> Unit = {},
    onRepost: (MyGigDto) -> Unit = {},
    // The legacy root still passes a public composer callback. Never use it for a named helper.
    @Suppress("UNUSED_PARAMETER") onRebook: (String) -> Unit = {},
    onOpenVisit: (VisitPage) -> Unit = {},
    viewModel: MyTasksViewModel = hiltViewModel(),
) {
    var helperRefresh by remember(viewModel) { mutableIntStateOf(0) }
    val state by viewModel.state.collectAsStateWithLifecycle()
    val topBarAction by viewModel.topBarAction.collectAsStateWithLifecycle()
    val fab by viewModel.fab.collectAsStateWithLifecycle()
    val banner by viewModel.banner.collectAsStateWithLifecycle()
    val tabs by viewModel.tabs.collectAsStateWithLifecycle()
    val selectedTab by viewModel.selectedTab.collectAsStateWithLifecycle()
    val showFilterSheet by viewModel.showFilterSheet.collectAsStateWithLifecycle()
    val activityFilter by viewModel.activityFilter.collectAsStateWithLifecycle()

    DisposableEffect(viewModel) {
        onDispose { viewModel.retire() }
    }

    LaunchedEffect(viewModel) {
        viewModel.bindCallbacks(
            onOpenTask = onOpenTask,
            onOpenBids = onOpenBids,
            onEditTask = onEditTask,
            onMessageWorker = onMessageWorker,
            onLeaveReview = onLeaveReview,
            onPostTask = onPostTask,
            onRepost = onRepost,
        )
        viewModel.load()
    }

    Box(modifier = Modifier.fillMaxSize().testTag(MY_TASKS_TAG)) {
        ListOfRowsScreen(
            title = "My tasks",
            state = state,
            onRefresh = {
                helperRefresh++
                viewModel.refresh()
            },
            onEndReached = { viewModel.loadMoreIfNeeded() },
            tabs = tabs,
            selectedTab = selectedTab,
            onSelectTab = { viewModel.selectTab(it) },
            topBarAction = topBarAction,
            fab = fab,
            banner = banner,
            onBack = onBack,
            customHeader = {
                if (LaunchFeatures.openGigs) {
                    VisitRequestCards(VisitSide.Sent, onOpenVisit)
                    InsightsRow(line = "Who looked, and what they offered", path = "tasks")
                    RebookRail(
                        refreshVersion = helperRefresh,
                        onRebook = { gig ->
                            if (LaunchFeatures.openGigs && gig.id.isNotBlank()) {
                                onOpenTask(MyGigDto(id = gig.id, title = gig.title.orEmpty()))
                            }
                        },
                    )
                }
            },
        )
    }

    if (showFilterSheet) {
        ActivityFilterSheet(
            statusTitle = viewModel.statusFilterTitle,
            statusOptions = viewModel.statusFilterOptions,
            sortOptions = viewModel.sortFilterOptions,
            filter = activityFilter,
            onApply = { viewModel.applyFilter(it) },
            onDismiss = { viewModel.dismissFilterSheet() },
        )
    }
}
