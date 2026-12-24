@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.autopilot.week

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.week.WeekWordsDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.RefreshOnStoreChange
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.screens.place.today.NeedsYouNow
import app.pantopus.android.ui.screens.place.today.NeedsYouNowUi
import app.pantopus.android.ui.screens.place.today.UpdatingLine
import app.pantopus.android.ui.screens.place.today.pageAgeWords
import app.pantopus.android.ui.screens.place.today.restsAfterAChange
import app.pantopus.android.ui.screens.settings.rules.CareEmpty
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon

/** What the page opens. */
class YourWeekRoutes(
    val onBack: () -> Unit,
    /** "See it": what was asked, until when, and the way to take it back. */
    val onTakenCare: () -> Unit,
    val onOpenLink: (String) -> Unit,
)

/** From here the house stands beside the question: a tablet, or an unfolded phone. */
private val BESIDE_FROM = 720.dp
private val BESIDE_WIDTH = 1080.dp
private val COLUMN = 640.dp

private val CLOSED = WeekWordsDto("This week's list has closed", "The next one is ready on Sunday at 5:00 PM.")

/**
 * Your week (`your_week`, while `taken_care_of` is on too): a few jobs for the house, then what sends a message, one at a
 * time. Opened from its item in Needs you, by `pantopus://week` and by the web's `/app/today/week`.
 */
@Composable
fun YourWeekScreen(
    routes: YourWeekRoutes,
    viewModel: YourWeekViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    LifecycleResumeEffect(viewModel) {
        viewModel.load()
        onPauseOrDispose {}
    }
    RefreshOnStoreChange(viewModel::recheck)
    LaunchedEffect(state.off) { if (state.off) routes.onBack() }
    var pulled by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(state.page.refreshing) { if (!state.page.refreshing) pulled = false }
    val scroll = rememberScrollToTop(state.toTop)

    BoxWithConstraints(Modifier.fillMaxSize().restsAfterAChange(viewModel, viewModel::justChanged).testTag("week.page")) {
        val shape = WeekShape.of(state, wide = maxWidth >= BESIDE_FROM && !largestText)
        // Back from a question opened from the list goes to the list.
        BackHandler(enabled = shape.opened && state.busy == null) { viewModel.closeQuestion() }
        val week = state.week
        CarePage(
            title = week?.title ?: "Your week",
            onBack = routes.onBack,
            subtitle = week?.line,
            refreshing = pulled && state.page.refreshing,
            onRefresh = {
                pulled = true
                viewModel.load()
            },
            width = if (shape.beside) BESIDE_WIDTH else COLUMN,
            scroll = scroll,
        ) {
            pageAgeWords(state.page.refreshing, state.page.fetchedAt, online)?.let { UpdatingLine(it, turning = online) }
            when {
                week == null && !state.unread && state.page.failure == null && online -> CareRowsPlaceholder(rows = 4)
                week == null ->
                    CareEmpty(
                        PantopusIcon.CloudOff,
                        "Couldn't load your week",
                        "It may be your connection, or it may be us.",
                        "Try again",
                        viewModel::load,
                        Modifier.testTag("week.couldntLoad"),
                        violet = false,
                        busy = state.page.refreshing && online,
                    )
                state.over -> WeekEnd("over", CLOSED, routes)
                else -> WeekBody(state, week.problem, shape, online, viewModel, routes)
            }
        }
    }
}

/** The page goes to its top once each time [toTop] moves: not again after a turn, or on the way back from a plan. */
@Composable
private fun rememberScrollToTop(toTop: Int): ScrollState {
    val scroll = rememberScrollState()
    var seen by rememberSaveable { mutableIntStateOf(toTop) }
    LaunchedEffect(toTop) {
        if (toTop != seen) {
            seen = toTop
            scroll.animateScrollTo(0)
        }
    }
    return scroll
}

/** How the page is laid out just now. */
internal class WeekShape private constructor(
    /** The house on the left, the question on the right. */
    val beside: Boolean,
    /** On a phone, what sends a message is a list until the house's jobs are settled or one is opened. */
    val listing: Boolean,
    /** One opened from that list. */
    val opened: Boolean,
) {
    companion object {
        fun of(
            state: YourWeekState,
            wide: Boolean,
        ): WeekShape {
            // Once some are added, what is left of the list stands under the question at every width.
            val house = state.rows.isNotEmpty() && state.week?.house?.added?.line == null
            val first = !wide && house && state.open.isNotEmpty() && state.questions.isNotEmpty()
            val chosen = state.questions.any { it.id == state.asking }
            return WeekShape(wide && house && state.questions.isNotEmpty(), first && !chosen, first && chosen)
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
@Suppress("LongParameterList")
private fun WeekBody(
    state: YourWeekState,
    unsure: WeekWordsDto?,
    shape: WeekShape,
    online: Boolean,
    viewModel: YourWeekViewModel,
    routes: YourWeekRoutes,
) {
    val week = state.week ?: return
    // A source couldn't be read: said, never passed off as a quiet week.
    unsure?.let { words ->
        Text(
            listOfNotNull(words.title.trimEnd('.'), words.line?.trimEnd('.')).joinToString(". ", postfix = "."),
            fontSize = 15.sp,
            lineHeight = 20.sp,
            color = PantopusColors.appTextSecondary,
        )
    }
    WeekSaid(state, online, viewModel, routes)
    val question: @Composable () -> Unit = {
        val asked = state.question
        when {
            shape.listing -> WeekList(state, viewModel)
            asked != null -> WeekAsked(state, asked, online, viewModel, routes)
        }
    }
    val end: @Composable () -> Unit = { week.end?.let { WeekEnd(week.state, it, routes) } }
    if (shape.beside) {
        Row(horizontalArrangement = Arrangement.spacedBy(24.dp), verticalAlignment = Alignment.Top) {
            WeekColumn(Modifier.weight(1f)) { WeekJobs(state, online, viewModel) }
            WeekColumn(Modifier.weight(1f)) {
                question()
                end()
            }
        }
    } else {
        val settled = week.house?.added?.line != null
        if (!settled) WeekJobs(state, online, viewModel)
        // One opened from the list may stand below the edge of the screen.
        val view = remember { BringIntoViewRequester() }
        LaunchedEffect(shape.opened, state.asking) { if (shape.opened) view.bringIntoView() }
        if (state.question != null) WeekColumn(Modifier.bringIntoViewRequester(view)) { question() }
        end()
        if (settled) WeekJobs(state, online, viewModel)
    }
    if (week.state == "thin") WeekDays(week.days, routes)
}

@Composable
private fun WeekColumn(
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) = Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(22.dp)) { content() }

/** The page's own words when nothing waits on it. Only a week that is set, or quiet, gets the check. */
@Composable
private fun WeekEnd(
    state: String,
    words: WeekWordsDto,
    routes: YourWeekRoutes,
) {
    val icon =
        when (state) {
            "paused" -> PantopusIcon.Pause
            "over", "early" -> PantopusIcon.Clock
            else -> null
        }
    Column(Modifier.widthIn(max = COLUMN).testTag("week.end.$state"), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        NeedsYouNow(NeedsYouNowUi.Quiet(words.title, words.line, icon))
        if (state == "paused") {
            CareButton("Taken care of", routes.onTakenCare, Modifier.fillMaxWidth().testTag("week.takenCare"), kind = CareButtonKind.Filled)
        }
    }
}
