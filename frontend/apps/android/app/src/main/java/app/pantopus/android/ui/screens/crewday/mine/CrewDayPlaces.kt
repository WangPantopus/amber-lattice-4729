package app.pantopus.android.ui.screens.crewday.mine

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.crewday.CrewDayPublicDto
import app.pantopus.android.data.api.models.crewday.CrewDaysTodayResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDaysRepository
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.crew.CrewDayUnsentReports
import app.pantopus.android.ui.screens.crewday.crew.CrewDayWithoutSignal
import app.pantopus.android.ui.screens.crewday.endsReading
import app.pantopus.android.ui.screens.crewday.priceWords
import app.pantopus.android.ui.screens.crewday.semibold
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.time.OffsetDateTime
import javax.inject.Inject

// Crew Day where the app already looks: a card on Today, and the open days on a crew's own page.

/** On Today: a visit that needs the person or is close, else one day coming to their street. */
@HiltViewModel
class TodayCrewDaysViewModel
    @Inject
    constructor(
        private val repository: CrewDaysRepository,
    ) : ViewModel() {
        private val _today = MutableStateFlow(CrewDaysTodayResponse())
        val today: StateFlow<CrewDaysTodayResponse> = _today.asStateFlow()

        private val _unread = MutableStateFlow(false)

        /** The last read got no answer. */
        val unread: StateFlow<Boolean> = _unread.asStateFlow()

        /** A read without an answer leaves the card as it was, a refused one takes it away; Today says for itself when the phone is offline. */
        fun load() {
            viewModelScope.launch {
                when (val read = repository.today()) {
                    is NetworkResult.Success -> {
                        _today.value = read.data
                        _unread.value = false
                    }
                    is NetworkResult.Failure -> {
                        if (read.error.endsReading) _today.value = CrewDaysTodayResponse()
                        _unread.value = read.error.code.let { it == null || it >= SERVER_FAULT }
                    }
                }
            }
        }

        /** "Not for me" hides that day for good. */
        fun dismiss(dayId: String) {
            _today.value = _today.value.copy(nearby = emptyList())
            viewModelScope.launch { repository.dismiss(dayId) }
        }

        private companion object {
            const val SERVER_FAULT = 500
        }
    }

data class TodayCrewDaysActions(
    val onOpenVisit: (bookingId: String) -> Unit,
    val onOpenInvitation: (code: String) -> Unit,
)

@Composable
fun TodayCrewDays(
    actions: TodayCrewDaysActions,
    modifier: Modifier = Modifier,
    viewModel: TodayCrewDaysViewModel = hiltViewModel(),
) {
    val today by viewModel.today.collectAsStateWithLifecycle()
    LifecycleResumeEffect(Unit) {
        viewModel.load()
        onPauseOrDispose { }
    }
    WorkingToday(viewModel, modifier)
    val near = today.nearby.firstOrNull()
    if (today.visits.isEmpty() && near == null) return
    Column(modifier = modifier.fillMaxWidth().testTag("today.crewDays"), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CrewDayHeading(if (today.visits.isEmpty()) "Coming to your street" else "Crew Day", style = smallBold)
        today.visits.forEach { visit -> CrewDayVisitRow(visit, { actions.onOpenVisit(visit.id) }) }
        near?.let { day ->
            if (today.visits.isNotEmpty()) CrewDayHeading("Coming to your street", style = smallBold)
            CrewDayNearbyRow(day, { actions.onOpenInvitation(day.code) })
            CrewDayButton("Not for me", { viewModel.dismiss(day.id) }, style = CrewDayButtonStyle.Quiet)
        }
    }
}

/** For whoever works a route today: a stop nobody is known to have heard of, and without signal the way to stop at all. */
@Composable
private fun WorkingToday(
    viewModel: TodayCrewDaysViewModel,
    modifier: Modifier,
) {
    val unread by viewModel.unread.collectAsStateWithLifecycle()
    CrewDayUnsentReports({ _, _ -> }, withReports = false)
    CrewDayWithoutSignal(
        unread,
        onReport = null,
        onOpenDay = { DeepLinkRouter.handleOver("businesses/${it.businessId}/crew-days/d/${it.dayId}") },
        onAgain = viewModel::load,
        modifier = modifier,
    )
}

/** The open days a crew chose to be found by, for its page. */
@HiltViewModel
class BusinessCrewDaysViewModel
    @Inject
    constructor(
        private val repository: CrewDaysRepository,
    ) : ViewModel() {
        private val _days = MutableStateFlow<List<CrewDayPublicDto>>(emptyList())
        val days: StateFlow<List<CrewDayPublicDto>> = _days.asStateFlow()

        /**
         * Reads the days while the page is looked at, and takes each away when the server's time for it is over, whatever a
         * reading does. A list that couldn't be read stays as far as it still stands, and is asked for again.
         */
        suspend fun keep(businessId: String) {
            while (true) {
                stand(_days.value)
                val read = repository.forBusiness(businessId)
                if (read is NetworkResult.Success) stand(read.data)
                val now = System.currentTimeMillis()
                val over = _days.value.mapNotNull { it.over }.minOrNull()?.let { it - now }
                val again = if (read is NetworkResult.Success) null else AGAIN_MS
                delay(listOfNotNull(over, again).minOrNull()?.coerceAtLeast(SOON_MS) ?: return)
            }
        }

        private fun stand(days: List<CrewDayPublicDto>) {
            val now = System.currentTimeMillis()
            _days.value = days.filter { day -> day.over?.let { it > now } != false }
        }

        private companion object {
            const val AGAIN_MS = 60_000L
            const val SOON_MS = 5_000L
        }
    }

/** When it may not be shown any longer; null from an older server. */
private val CrewDayPublicDto.over: Long?
    get() = until?.let { runCatching { OffsetDateTime.parse(it).toInstant().toEpochMilli() }.getOrNull() }

/** On a crew's page: its open days, and asking it for one ([onAsk], null where it does no work for this person). */
@Composable
fun BusinessCrewDays(
    businessId: String,
    onOpenInvitation: (code: String) -> Unit,
    onAsk: (() -> Unit)?,
    modifier: Modifier = Modifier,
    viewModel: BusinessCrewDaysViewModel = hiltViewModel(key = "crewDays-$businessId"),
) {
    val days by viewModel.days.collectAsStateWithLifecycle()
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(businessId, owner) { owner.repeatOnLifecycle(Lifecycle.State.STARTED) { viewModel.keep(businessId) } }
    if (days.isEmpty() && onAsk == null) return
    Column(
        modifier = modifier.fillMaxWidth().padding(top = Spacing.s4).testTag("businessCrewDays"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        if (days.isNotEmpty()) CrewDayHeading("Crew Days")
        days.forEach { day ->
            CrewDayRowCard({ onOpenInvitation(day.code) }) {
                Text("${day.title}, ${day.city}", style = semibold, color = PantopusColors.appText)
                val price = day.priceFrom?.let { from -> from.priceWords?.let { if (from.taxAdded) ". $it" else ", from $it" } }
                CrewDayQuiet(day.dateText + price.orEmpty())
            }
        }
        onAsk?.let {
            CrewDayButton("Ask for a Crew Day on your street", it, style = CrewDayButtonStyle.Secondary, icon = PantopusIcon.CalendarDays)
        }
    }
}
