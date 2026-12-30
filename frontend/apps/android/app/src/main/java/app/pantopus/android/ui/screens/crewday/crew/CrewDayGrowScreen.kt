package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayGrowActionDto
import app.pantopus.android.data.api.models.crewday.CrewDayGrowDayDto
import app.pantopus.android.data.api.models.crewday.CrewDayGrowDto
import app.pantopus.android.data.api.models.crewday.CrewDayOneMoreDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDayCrewRepository
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChip
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayPaused
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRefreshing
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.CrewDayStepsViewModel
import app.pantopus.android.ui.screens.crewday.SLOW_REFRESH_MS
import app.pantopus.android.ui.screens.crewday.loaded
import app.pantopus.android.ui.screens.crewday.semibold
import app.pantopus.android.ui.screens.crewday.shareCrewDay
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

/** What a crew can still do for its coming days. */
@HiltViewModel
class CrewDayGrowViewModel
    @Inject
    constructor(
        private val repository: CrewDayCrewRepository,
        kept: SavedStateHandle,
    ) : CrewDayStepsViewModel<CrewDayGrowDto>() {
        private val businessId: String = kept.get<String>(CrewDaysTabViewModel.BUSINESS_ID_KEY).orEmpty()

        /** Its amounts are for whoever may see money: with the access they go too. */
        override val leavesWhenClosed: Boolean get() = true

        override suspend fun read(): NetworkResult<CrewDayGrowDto> = repository.grow(businessId)
    }

data class CrewDayGrowActions(
    val onBack: () -> Unit,
    val onOpenDay: (dayId: String) -> Unit,
    /** The day's page, with its past customers to choose from. */
    val onInvite: (dayId: String) -> Unit,
    /** The day's form: its number of homes, and who can find it. */
    val onEdit: (dayId: String) -> Unit,
)

/** The coming days that still take homes, the soonest first: what is left on each, and the steps the crew can take by hand. */
@Composable
fun CrewDayGrowScreen(
    actions: CrewDayGrowActions,
    viewModel: CrewDayGrowViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    CrewDayRefreshing(SLOW_REFRESH_MS) { viewModel.refresh(quiet = viewModel.state.value.loaded != null) }
    CrewDayPage("Grow my Crew Day", actions.onBack, state, viewModel::load, "crewDay.grow", toast, crew = true) { page ->
        CrewDayColumn {
            CrewDayPaused(page.paidRoutes)
            if (page.days.isEmpty()) CrewDayStateCard("neutral", page.emptyText ?: "No open Crew Days", null)
            page.days.forEach { GrowDay(it, actions) }
        }
    }
}

@Composable
private fun GrowDay(
    day: CrewDayGrowDayDto,
    actions: CrewDayGrowActions,
) {
    CrewDayCard(modifier = Modifier.testTag("crewDay.grow.${day.id}")) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            CrewDayHeading(day.title, style = PantopusTextStyle.h3)
            CrewDayIconLine(PantopusIcon.CalendarDays, "${day.dateText}, ${day.windowText}")
            CrewDayChip(day.state.label, day.state.tone)
        }
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            CrewDayIconLine(PantopusIcon.Home, listOfNotNull(day.placesText, day.freeText).joinToString(", "), style = semibold)
            day.fitsText?.let { CrewDayQuiet(it) }
            day.interestText?.let { CrewDayIconLine(PantopusIcon.Users, it, style = PantopusTextStyle.small) }
        }
        day.oneMore?.let {
            HorizontalDivider(color = PantopusColors.appBorder)
            OneMore(it)
        }
        HorizontalDivider(color = PantopusColors.appBorder)
        day.actions.forEach { GrowStep(day, it, actions) }
        CrewDayButton("Open this day", { actions.onOpenDay(day.id) }, style = CrewDayButtonStyle.Quiet)
    }
}

/** What one more home would leave, on what that rests, and always beside it what isn't known. */
@Composable
private fun OneMore(more: CrewDayOneMoreDto) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1), modifier = Modifier.testTag("crewDay.grow.oneMore")) {
        Text(more.text, style = semibold, color = PantopusColors.appText)
        (listOfNotNull(more.restsOn.text) + more.counted + more.assumes).forEach { CrewDayQuiet(it) }
    }
}

/** One step, on the page that already has it. A step this build doesn't know is left out. */
@Composable
private fun GrowStep(
    day: CrewDayGrowDayDto,
    step: CrewDayGrowActionDto,
    actions: CrewDayGrowActions,
) {
    val context = LocalContext.current
    val (icon, act) =
        when (step.key) {
            "share" -> {
                val url = step.url ?: return
                PantopusIcon.Share to { context.shareCrewDay(day.title, day.dateText, day.windowText, url) }
            }
            "invite" -> PantopusIcon.UserPlus to { actions.onInvite(day.id) }
            "add_place" -> PantopusIcon.Plus to { actions.onEdit(day.id) }
            "be_found" -> PantopusIcon.MapPin to { actions.onEdit(day.id) }
            else -> return
        }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        step.text?.let { CrewDayQuiet(it) }
        CrewDayButton(step.label, act, Modifier.testTag("crewDay.grow.${step.key}.${day.id}"), CrewDayButtonStyle.Secondary, icon)
    }
}
