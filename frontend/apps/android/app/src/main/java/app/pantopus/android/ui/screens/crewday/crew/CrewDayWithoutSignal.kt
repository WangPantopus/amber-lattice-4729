package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayDetailDto
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.data.crewday.CrewDayMorningHome
import app.pantopus.android.data.crewday.CrewDayReports
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayLinkRow
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.mine.crewDayMore
import app.pantopus.android.ui.screens.crewday.mine.crewDayWork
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
    routes.flatMap { it.stops }.mapNotNull { home ->
        home.morning(businessId, id, home.agreedWork(included, addOns))?.copy(manager = managerPhone, service = service.ifBlank { null })
    }

internal fun CrewDayHomeDto.morning(
    businessId: String,
    dayId: String,
    agreed: List<String>,
): CrewDayMorningHome? =
    onDay?.let { times ->
        CrewDayMorningHome(
            homeId = id,
            businessId = businessId,
            dayId = dayId,
            label = label,
            details = details,
            agreed = agreed,
            started = startedText != null,
            onDay = times,
            manager = managerPhone,
            skipped = skipped,
            proofNeeded = proofNeeded,
        )
    }

/** A kept home, and whether its day is over: then work is no longer stopped there, only reported. */
data class CrewDayKeptHome(
    val home: CrewDayMorningHome,
    val late: Boolean,
)

/** What this phone kept of today's homes, and of yesterday's that nobody reported. It decides nothing: the server checks everything when it arrives. */
@HiltViewModel
class CrewDayWithoutSignalViewModel
    @Inject
    constructor(
        private val reports: CrewDayReports,
    ) : ViewModel() {
        /** Without those a stop or a report of this phone's already stands for. */
        val homes: Flow<List<CrewDayKeptHome>> =
            combine(reports.mornings, reports.stops, reports.reports, everyHalfMinute()) { kept, stops, written, now ->
                kept
                    .filter { it.isOpen(now) && it.homeId !in stops && written[it.homeId]?.isEmpty != false }
                    .map { CrewDayKeptHome(it.asOf(now), it.isLate(now)) }
                    .filter { !it.late || it.home.onDay.report }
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

        /** By the codes alone there is only the kind of work to tick, in the app's own words; without one the worker writes what was done. */
        suspend fun beginReport(home: CrewDayMorningHome) {
            val byCodes = home.isByCodes(Instant.now())
            val work = if (byCodes) listOfNotNull(crewDayWork(home.service)) else home.agreed
            reports.begin(home.home(), home.businessId, work, byCodes, dayId = home.dayId)
        }
    }

/** The phone knows this home's work only by Pantopus's codes: nobody opened it, or its day is over. */
internal fun CrewDayMorningHome.isByCodes(now: Instant): Boolean = !opened || isLate(now)

/** The time, for what changes at midnight while a page stays open. */
internal fun everyHalfMinute(): Flow<Instant> =
    flow {
        while (true) {
            emit(Instant.now())
            delay(TICK_MS)
        }
    }

private const val TICK_MS = 30_000L

/**
 * Where Business Mode itself can't load: one way to what this phone keeps of this business's homes, for the person signed
 * in. It names no home and no address; the Crew Days page it opens shows them, with or without signal.
 */
@Composable
internal fun CrewDayKeptWork(
    businessId: String,
    onOpen: () -> Unit,
    viewModel: CrewDayWithoutSignalViewModel = hiltViewModel(),
    unsent: CrewDayUnsentReportsViewModel = hiltViewModel(),
) {
    val homes by viewModel.homes.collectAsStateWithLifecycle(emptyList())
    val reports by unsent.unsent.collectAsStateWithLifecycle(emptyList())
    val stops by unsent.stops.collectAsStateWithLifecycle(emptyList())
    val kept =
        homes.any { it.home.businessId == businessId } ||
            reports.any { it.businessId == businessId } ||
            stops.any { it.businessId == businessId }
    if (!kept) return
    CrewDayCard(modifier = Modifier.padding(horizontal = Spacing.s4).padding(top = Spacing.s3).testTag("crewDay.keptWork")) {
        CrewDayLinkRow(
            PantopusIcon.Smartphone,
            "Crew Day work kept on this phone",
            onOpen,
            detail = "Open it to report a problem or finished work.",
        )
    }
}

/** How tall the kept box may be where it shares a page with other words; null: its own limit. */
internal val LocalCrewDayKeptRoom = compositionLocalOf<Dp?> { null }

/**
 * Where a page got no answer today: what to do if something is wrong, at each home it is about. The homes are the ones this
 * phone last read, so nothing here says that the person is still on that route; the server checks it when it arrives.
 */
@Composable
internal fun CrewDayWithoutSignal(
    /** The page got no answer. */
    unread: Boolean,
    /** Opens a report; null where the page can only lead to the day ([onOpenDay]). */
    onReport: ((businessId: String, homeId: String) -> Unit)?,
    /** Whether this page is about that home, and doesn't offer these steps itself. */
    isHere: (CrewDayMorningHome) -> Boolean = { true },
    onOpenDay: ((CrewDayMorningHome) -> Unit)? = null,
    /** Reads the page again, every half minute while it had no answer: signal may come back while it stays open. */
    onAgain: (() -> Unit)? = null,
    modifier: Modifier =
        Modifier
            .heightIn(max = minOf(HEIGHT, LocalCrewDayKeptRoom.current ?: HEIGHT))
            .verticalScroll(rememberScrollState())
            .padding(horizontal = Spacing.s4)
            .padding(top = Spacing.s3),
    viewModel: CrewDayWithoutSignalViewModel = hiltViewModel(),
) {
    val again by rememberUpdatedState(onAgain)
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(unread, owner) {
        if (!unread) return@LaunchedEffect
        owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) {
                delay(AGAIN_MS)
                again?.invoke()
            }
        }
    }
    val kept by viewModel.homes.collectAsStateWithLifecycle(emptyList())
    var stopping by rememberSaveable { mutableStateOf<String?>(null) }
    // A sheet that is open stays, also when signal comes back under it.
    kept.firstOrNull { it.home.homeId == stopping }?.home?.let { home ->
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
    val homes = kept.filter { isHere(it.home) }
    if (!unread || homes.isEmpty()) return
    val scope = rememberCoroutineScope()
    // Once all of them are yesterday's, nobody is at work there any more.
    val working = homes.any { !it.late }
    CrewDayCard(
        title = if (working) "Something wrong?" else "Finished work yesterday?",
        modifier = modifier.testTag("crewDay.withoutSignal"),
    ) {
        if (working) DangerFirst()
        homes.forEach { (home, late) ->
            HomeSteps(
                home,
                late,
                onStop = { stopping = home.homeId },
                onReport =
                    onReport?.takeIf { home.onDay.report }?.let { open ->
                        {
                            scope.launch {
                                viewModel.beginReport(home)
                                open(home.businessId, home.homeId)
                            }
                        }
                    },
            )
        }
        CrewDayQuiet(
            "Homes as this phone last read them. What you send is kept here, goes by itself once there is signal, and is " +
                "checked then.",
        )
        onOpenDay?.let { open ->
            homes.map { it.home }.distinctBy { it.dayId }.filter { it.dayId.isNotEmpty() }.forEach { home ->
                CrewDayButton(
                    "Finished? Open the day",
                    { open(home) },
                    Modifier.testTag("crewDay.withoutSignal.day"),
                    CrewDayButtonStyle.Quiet,
                )
            }
        }
    }
}

@Composable
private fun DangerFirst() {
    CrewDayQuiet("If anyone is hurt or in danger, call 911 first.")
    CrewDayButton(
        "Call 911",
        LocalContext.current::dial911,
        Modifier.testTag("crewDay.withoutSignal.911"),
        CrewDayButtonStyle.Secondary,
        PantopusIcon.Phone,
    )
}

@Composable
private fun HomeSteps(
    home: CrewDayMorningHome,
    late: Boolean,
    onStop: () -> Unit,
    onReport: (() -> Unit)?,
) {
    val which = listOfNotNull(home.n?.takeIf { home.opened }?.let { "Stop $it" }, home.label, home.details, "yesterday".takeIf { late })
    CrewDayHeading(which.filter(String::isNotBlank).joinToString(", "), style = smallBold)
    if (late || !home.opened) (listOfNotNull(crewDayWork(home.service)) + crewDayMore(home.more)).forEach { CrewDayQuiet(it) }
    if (!late) {
        CrewDayButton(
            if (home.started) "Stop work" else "Report a problem",
            onStop,
            Modifier.testTag("crewDay.withoutSignal.stop"),
            CrewDayButtonStyle.Stop,
            PantopusIcon.TriangleAlert,
        )
    }
    onReport?.let {
        CrewDayButton(
            if (late) "Send a late report" else "Report finished work",
            { it() },
            Modifier.testTag("crewDay.withoutSignal.report"),
            CrewDayButtonStyle.Secondary,
        )
    }
}

private val HEIGHT = 480.dp
private const val AGAIN_MS = 30_000L
