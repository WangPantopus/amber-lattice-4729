package app.pantopus.android.ui.screens.dispatch

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.dispatch.CrewDayDetailDto
import app.pantopus.android.data.api.models.dispatch.DispatchWindowDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.dispatch.DispatchRepository
import app.pantopus.android.data.dispatch.dispatchMessage
import app.pantopus.android.data.dispatch.isOff
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.ErrorState
import app.pantopus.android.ui.components.FutureDateTimePickerDialogs
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.StatusChip
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.screens.place.components.placeSurface
import app.pantopus.android.ui.screens.place.detail.TodayHairline
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.LocalDateTime
import java.time.ZoneId
import javax.inject.Inject

data class CrewDayUi(
    val loading: Boolean = true,
    val day: CrewDayDetailDto? = null,
    val error: String? = null,
    val gone: Boolean = false,
    val moving: Boolean = false,
)

/**
 * A Crew Day for the crew (Track A 2B, addendum `ta-core` 2B.7): the day, its homes (each by the 2A address rule) and,
 * for weather, "Move the day", which asks every home to approve the new day.
 */
@HiltViewModel
class CrewDayViewModel
    @Inject
    constructor(
        private val dispatch: DispatchRepository,
        savedState: SavedStateHandle,
    ) : ViewModel() {
        private val groupId: String = savedState.get<String>(GROUP_ID_KEY).orEmpty()
        val businessId: String? = savedState.get<String>(BUSINESS_ID_KEY)?.takeIf { it.isNotBlank() }

        private val _ui = MutableStateFlow(CrewDayUi())
        val ui: StateFlow<CrewDayUi> = _ui.asStateFlow()

        private val _notices = MutableSharedFlow<String>(extraBufferCapacity = 1)
        val notices: SharedFlow<String> = _notices.asSharedFlow()

        fun load() {
            viewModelScope.launch {
                when (val result = dispatch.crewDay(groupId, businessId)) {
                    is NetworkResult.Success -> _ui.update { it.copy(loading = false, day = result.data, gone = result.data == null) }
                    is NetworkResult.Failure ->
                        _ui.update {
                            if (result.error.isOff) {
                                it.copy(loading = false, gone = true)
                            } else {
                                it.copy(
                                    loading = false,
                                    error = result.error.dispatchMessage("Couldn't load the day.").takeIf { _ -> it.day == null },
                                )
                            }
                        }
                }
            }
        }

        /** Weather: the day moves for every home; each approves the new day or cancels. */
        fun move(
            start: LocalDateTime,
            hours: Int,
        ) {
            if (_ui.value.moving) return
            val zone = ZoneId.systemDefault()
            val window =
                DispatchWindowDto(
                    startAt = start.atZone(zone).toInstant().toString(),
                    endAt = start.plusHours(hours.toLong()).atZone(zone).toInstant().toString(),
                )
            _ui.update { it.copy(moving = true) }
            viewModelScope.launch {
                when (val result = dispatch.rescheduleCrewDay(groupId, businessId, window, reason = "weather")) {
                    is NetworkResult.Success -> {
                        result.data?.let { day -> _ui.update { it.copy(day = day) } }
                        _notices.emit("Moved. Each home is asked to approve the new day.")
                    }
                    is NetworkResult.Failure -> _notices.emit(result.error.dispatchMessage("Couldn't move the day. Try again."))
                }
                _ui.update { it.copy(moving = false) }
            }
        }

        companion object {
            const val GROUP_ID_KEY = "groupId"
            const val BUSINESS_ID_KEY = "businessId"
            const val DEFAULT_HOURS = 4
        }
    }

/** The crew's day: its homes in a list, each opening that home's job, and "Move the day". */
@Composable
fun CrewDayScreen(
    onBack: () -> Unit,
    onOpenHome: (dispatchId: String, businessId: String?) -> Unit,
    viewModel: CrewDayViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    var picking by rememberSaveable { mutableStateOf(false) }
    LifecycleResumeEffect(Unit) {
        viewModel.load()
        onPauseOrDispose { }
    }
    LaunchedEffect(Unit) { viewModel.notices.collect { toast.show(it) } }
    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("crewDay")) {
        Column(modifier = Modifier.fillMaxSize()) {
            ContentDetailTopBar(title = "Crew Day", onBack = onBack)
            val day = ui.day
            when {
                ui.gone ->
                    EmptyState(
                        icon = PantopusIcon.Info,
                        headline = "This day isn't here",
                        subcopy = "It may have ended.",
                        ctaTitle = "Back",
                        onCta = onBack,
                    )
                day == null && ui.error != null -> ErrorState(message = ui.error.orEmpty(), onRetry = viewModel::load)
                day == null ->
                    Column(Modifier.padding(Spacing.s4)) {
                        Shimmer(width = 328.dp, height = 160.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
                    }
                else -> DayBody(day, ui.moving, onMove = { picking = true }, onOpenHome = { onOpenHome(it, viewModel.businessId) })
            }
        }
        ToastHost(controller = toast)
    }
    if (picking) {
        FutureDateTimePickerDialogs(
            initial = null,
            onPicked = {
                picking = false
                viewModel.move(it, CrewDayViewModel.DEFAULT_HOURS)
            },
            onDismiss = { picking = false },
        )
    }
}

@Composable
private fun DayBody(
    day: CrewDayDetailDto,
    moving: Boolean,
    onMove: () -> Unit,
    onOpenHome: (String) -> Unit,
) {
    Box(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
        Column(
            modifier = Modifier.widthIn(max = 760.dp).fillMaxWidth().padding(Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Text(
                day.categoryLabel?.takeIf { it.isNotBlank() } ?: "Crew Day",
                fontSize = 22.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
            )
            windowText(day.window)?.let { IconLine(PantopusIcon.CalendarDays, it) }
            val homes = day.homes.orEmpty().filter { !it.dispatchId.isNullOrBlank() }
            if (homes.isNotEmpty()) {
                Column(modifier = Modifier.fillMaxWidth().placeSurface().padding(horizontal = 14.dp).testTag("crewDay.homes")) {
                    homes.forEachIndexed { index, home ->
                        if (index > 0) TodayHairline()
                        Row(
                            modifier =
                                Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = 56.dp)
                                    .clickable(role = Role.Button) { onOpenHome(home.dispatchId.orEmpty()) }
                                    .padding(vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(
                                    listOfNotNull(home.areaLabel, home.distanceText)
                                        .filter { it.isNotBlank() }
                                        .joinToString(" · ")
                                        .ifEmpty { "A home" },
                                    fontSize = 15.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = PantopusColors.appText,
                                )
                                home.priceText?.takeIf { it.isNotBlank() }?.let {
                                    Text(it, fontSize = 13.sp, color = PantopusColors.appTextSecondary)
                                }
                            }
                            home.status?.let { StatusChip(crewHomeWords(it), statusVariant(it)) }
                            PantopusIconImage(PantopusIcon.ChevronRight, null, size = 16.dp, tint = PantopusColors.appTextMuted)
                        }
                    }
                }
            }
            GhostButton(
                title = "Move the day (weather)",
                onClick = onMove,
                isLoading = moving,
                modifier = Modifier.fillMaxWidth().testTag("crewDay.move"),
            )
            Text(
                "Every home is asked to approve the new day. A home that doesn't is cancelled, and any hold on its card is released.",
                fontSize = 12.5.sp,
                lineHeight = 17.sp,
                color = PantopusColors.appTextSecondary,
            )
        }
    }
}

/** A home's state in the crew's words (the server sends the status alone here). */
private fun crewHomeWords(status: String): String =
    when (status) {
        "routing" -> "Not priced yet"
        "offers_ready" -> "Priced, waiting for them"
        "scheduled" -> "Booked"
        "changed" -> "New day to approve"
        "in_motion" -> "Under way"
        "reported_done" -> "Done, waiting for them"
        "confirmed", "recorded" -> "Done"
        "needs_attention" -> "Paused"
        "cancelled", "unfilled", "refunded" -> "Not coming"
        else -> status.replace('_', ' ').replaceFirstChar { it.uppercase() }
    }
