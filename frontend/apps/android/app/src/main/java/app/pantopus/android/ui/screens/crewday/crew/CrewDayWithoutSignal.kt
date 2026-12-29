package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayDetailDto
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.data.crewday.CrewDayMorningHome
import app.pantopus.android.data.crewday.CrewDayReports
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.launch
import java.time.Instant
import javax.inject.Inject

/** The homes of a day as this phone keeps them for a morning without signal; one the server names nothing for isn't kept. */
internal fun CrewDayDetailDto.mornings(businessId: String): List<CrewDayMorningHome> =
    routes.flatMap { it.stops }.mapNotNull { it.morning(businessId, id, it.agreedWork(included, addOns))?.copy(manager = managerPhone) }

internal fun CrewDayHomeDto.morning(
    businessId: String,
    dayId: String,
    agreed: List<String>,
): CrewDayMorningHome? =
    onDay?.let { CrewDayMorningHome(id, businessId, dayId, label, details, agreed, startedText != null, it, managerPhone) }

/** What this phone kept of today's homes. It decides nothing: the server checks everything when it arrives. */
@HiltViewModel
class CrewDayWithoutSignalViewModel
    @Inject
    constructor(
        private val reports: CrewDayReports,
    ) : ViewModel() {
        private val clock: Flow<Instant> =
            flow {
                while (true) {
                    emit(Instant.now())
                    delay(TICK_MS)
                }
            }

        /** Homes whose day it is, without those a stop or a report of this phone's already stands for. */
        val homes: Flow<List<CrewDayMorningHome>> =
            combine(reports.mornings, reports.stops, reports.reports, clock) { kept, stops, written, now ->
                kept.filter { it.isOpen(now) && it.homeId !in stops && written[it.homeId]?.isEmpty != false }
            }

        init {
            viewModelScope.launch { reports.load() }
        }

        fun stop(
            home: CrewDayMorningHome,
            reason: String,
            title: String,
            note: String,
        ) {
            viewModelScope.launch { reports.stopWork(home.home(), home.businessId, reason, title, note) }
        }

        suspend fun beginReport(home: CrewDayMorningHome) = reports.begin(home.home(), home.businessId, home.agreed)

        private companion object {
            const val TICK_MS = 30_000L
        }
    }

/** Over a page that got no answer today: work can still be stopped and reported, at each home it is about. */
@Composable
internal fun CrewDayWithoutSignal(
    /** The page got no answer. */
    unread: Boolean,
    onReport: (businessId: String, homeId: String) -> Unit,
    /** Whether this page is about that home, and doesn't offer these steps itself. */
    isHere: (CrewDayMorningHome) -> Boolean,
    viewModel: CrewDayWithoutSignalViewModel = hiltViewModel(),
) {
    val kept by viewModel.homes.collectAsStateWithLifecycle(emptyList())
    var stopping by rememberSaveable { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val homes = kept.filter(isHere)
    // A sheet that is open stays, also when signal comes back under it.
    kept.firstOrNull { it.homeId == stopping }?.let { home ->
        CrewPane {
            StopSheet(
                home.label,
                home.started,
                home.stopChoices(),
                home.manager,
                onStop = { key, title, note ->
                    stopping = null
                    viewModel.stop(home, key, title, note)
                },
                onClose = { stopping = null },
            )
        }
    }
    if (!unread || homes.isEmpty()) return
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(max = HEIGHT)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Spacing.s4)
                .padding(top = Spacing.s3)
                .testTag("crewDay.withoutSignal"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        CrewDayCard(title = "Without signal you can still") {
            CrewDayQuiet("It's kept on this phone and goes by itself once there is signal.")
            homes.forEach { home ->
                CrewDayHeading(home.label, style = smallBold)
                CrewDayButton(
                    if (home.started) "Stop work" else "Report a problem",
                    { stopping = home.homeId },
                    Modifier.testTag("crewDay.withoutSignal.stop"),
                    CrewDayButtonStyle.Stop,
                    PantopusIcon.TriangleAlert,
                )
                if (home.onDay.report) {
                    CrewDayButton(
                        "Report finished work",
                        {
                            scope.launch {
                                viewModel.beginReport(home)
                                onReport(home.businessId, home.homeId)
                            }
                        },
                        Modifier.testTag("crewDay.withoutSignal.report"),
                        CrewDayButtonStyle.Secondary,
                    )
                }
            }
        }
    }
}

private val HEIGHT = 420.dp
