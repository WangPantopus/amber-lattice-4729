package app.pantopus.android.ui.screens.place.pulse

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.place.PulsePayload
import app.pantopus.android.data.api.models.place.PulseSignal
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.displayMessage
import app.pantopus.android.data.place.PlaceRepository
import app.pantopus.android.ui.components.ErrorState
import app.pantopus.android.ui.components.RefreshFailedLine
import app.pantopus.android.ui.components.RefreshNotice
import app.pantopus.android.ui.screens.place.FullWidthShimmer
import app.pantopus.android.ui.screens.place.components.placeColumn
import app.pantopus.android.ui.screens.place.detail.PlaceDetailCard
import app.pantopus.android.ui.screens.place.detail.PlaceDetailHeader
import app.pantopus.android.ui.screens.place.detail.PlaceDetailSectionLabel
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.time.LocalDateTime
import java.time.ZoneId
import javax.inject.Inject

const val PLACE_PULSE_HOME_ID_KEY = "homeId"

/**
 * A greeting by the viewer's own clock. The server can't greet: its clock isn't the viewer's, and a Home has no time
 * zone. Today's Pulse uses it.
 */
internal fun deviceGreeting(): String {
    val hour = LocalDateTime.now(ZoneId.systemDefault()).hour
    return when (hour) {
        in 5..11 -> "Good morning"
        in 12..16 -> "Good afternoon"
        in 17..21 -> "Good evening"
        else -> "Hello"
    }
}

@HiltViewModel
class PlacePulseViewModel
    @Inject
    constructor(
        private val repo: PlaceRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val homeId: String = requireNotNull(savedStateHandle[PLACE_PULSE_HOME_ID_KEY])

        private val _state = MutableStateFlow<PlacePulseUiState>(PlacePulseUiState.Loading)
        val state: StateFlow<PlacePulseUiState> = _state.asStateFlow()

        /** A pull is reading again while the pulse stays on screen. */
        private val _refreshing = MutableStateFlow(false)
        val refreshing: StateFlow<Boolean> = _refreshing.asStateFlow()

        /** A pull that failed: the pulse stays, with the line saying when it was read. */
        private val _refreshNotice = MutableStateFlow<RefreshNotice?>(null)
        val refreshNotice: StateFlow<RefreshNotice?> = _refreshNotice.asStateFlow()

        private var readJob: Job? = null

        fun load() {
            if (_state.value is PlacePulseUiState.Loaded) return
            refresh()
        }

        /** Reads now. The pulse on screen stays while it does (pull to refresh); only a first read shows loading. */
        fun refresh() {
            readJob?.cancel()
            val shown = _state.value as? PlacePulseUiState.Loaded
            if (shown == null) _state.value = PlacePulseUiState.Loading else _refreshing.value = true
            readJob =
                viewModelScope.launch {
                    when (val r = repo.pulse(homeId)) {
                        is NetworkResult.Success -> {
                            _state.value = PlacePulseUiState.Loaded(r.data.pulse, System.currentTimeMillis())
                            _refreshNotice.value = null
                        }
                        is NetworkResult.Failure ->
                            if (shown != null) {
                                _refreshNotice.value = RefreshNotice(shown.fetchedAt, ::refresh)
                            } else {
                                _state.value = PlacePulseUiState.Error(r.error.displayMessage("Couldn't load your pulse."))
                            }
                    }
                    _refreshing.value = false
                }
        }
    }

sealed interface PlacePulseUiState {
    data object Loading : PlacePulseUiState

    /** [fetchedAt]: when this pulse was read (wall clock). */
    data class Loaded(val pulse: PulsePayload, val fetchedAt: Long) : PlacePulseUiState

    data class Error(val message: String) : PlacePulseUiState
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PlacePulseScreen(
    onBack: () -> Unit,
    viewModel: PlacePulseViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val refreshing by viewModel.refreshing.collectAsStateWithLifecycle()
    val refreshNotice by viewModel.refreshNotice.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { viewModel.load() }

    Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg)) {
        PlaceDetailHeader(
            title = "Your address today",
            // The pulse's greeting follows the server's clock, not the viewer's; greet by the device clock, as the Hub does.
            address = if (state is PlacePulseUiState.Loaded) deviceGreeting() else "",
            onBack = onBack,
        )
        // Pull to refresh, like the other Place pages.
        PullToRefreshBox(isRefreshing = refreshing, onRefresh = viewModel::refresh, modifier = Modifier.weight(1f)) {
            when (val current = state) {
                PlacePulseUiState.Loading ->
                    Column(
                        modifier = Modifier.placeColumn().padding(horizontal = 16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Spacer(modifier = Modifier.height(26.dp))
                        repeat(3) { FullWidthShimmer(height = 84.dp, cornerRadius = 16.dp) }
                    }
                is PlacePulseUiState.Error -> ErrorState(message = current.message, onRetry = viewModel::refresh)
                is PlacePulseUiState.Loaded ->
                    Column(
                        modifier =
                            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).placeColumn().padding(horizontal = 16.dp),
                    ) {
                        refreshNotice?.let { RefreshFailedLine(it) }
                        if (current.pulse.signals.isEmpty()) {
                            AllClear(current.pulse)
                        } else {
                            Tiers(current.pulse)
                        }
                        Spacer(modifier = Modifier.height(40.dp))
                    }
            }
        }
    }
}

@Composable
private fun AllClear(pulse: PulsePayload) {
    PlaceDetailSectionLabel("Today")
    PlaceDetailCard {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(modifier = Modifier.size(48.dp).clip(CircleShape).background(PantopusColors.homeBg), contentAlignment = Alignment.Center) {
                PantopusIconImage(PantopusIcon.ShieldCheck, null, size = 24.dp, strokeWidth = 2f, tint = PantopusColors.home)
            }
            Column {
                Text("No new signals today", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
                Text(pulse.summary, fontSize = 13.5.sp, lineHeight = 18.sp, color = PantopusColors.appTextSecondary)
            }
        }
    }
}

@Composable
private fun Tiers(pulse: PulsePayload) {
    val sorted = pulse.signals.sortedByDescending { it.priority }
    val buckets =
        listOf(
            "Urgent" to sorted.filter { pulseTier(it) == 0 },
            "Worth a look" to sorted.filter { pulseTier(it) == 1 },
            "Around you" to sorted.filter { pulseTier(it) == 2 },
            "When you have a minute" to sorted.filter { pulseTier(it) == 3 },
        )
    buckets.forEach { (title, signals) ->
        if (signals.isNotEmpty()) {
            PlaceDetailSectionLabel(title)
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { signals.forEach { SignalCard(it) } }
        }
    }
}

/**
 * The web's tiers (`ranking.ts`): the server's `priority` is a 0–10 rank, so it orders signals inside a tier but can't
 * choose one. A red or amber air or weather signal is urgent; the rest go by type.
 */
internal fun pulseTier(signal: PulseSignal): Int {
    val urgent = signal.color.lowercase() in setOf("red", "amber")
    return when (signal.signalType) {
        "air_quality", "weather" -> if (urgent) 0 else 3
        "community" -> 2
        "seasonal_suggestion", "local_services" -> 1
        else -> if (urgent) 0 else 1
    }
}

@Composable
private fun SignalCard(signal: PulseSignal) {
    val (bg, fg) = signalTone(signal.color)
    PlaceDetailCard(padding = 14.dp) {
        Row(horizontalArrangement = Arrangement.spacedBy(11.dp)) {
            Box(modifier = Modifier.size(36.dp).clip(RoundedCornerShape(10.dp)).background(bg), contentAlignment = Alignment.Center) {
                PantopusIconImage(
                    PantopusIcon.valueOfRaw(signal.icon) ?: PantopusIcon.MapPin,
                    null,
                    size = 18.dp,
                    strokeWidth = 2f,
                    tint = fg,
                )
            }
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(signal.title, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
                Text(signal.detail, fontSize = 13.sp, lineHeight = 18.sp, color = PantopusColors.appTextSecondary)
                signal.actions?.firstOrNull()?.let {
                    Text(it.label, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.primary600)
                }
            }
        }
    }
}

private fun signalTone(color: String): Pair<Color, Color> =
    when (color.lowercase()) {
        "green", "home", "success" -> PantopusColors.homeBg to PantopusColors.home
        "amber", "warning", "yellow", "orange" -> PantopusColors.warningBg to PantopusColors.warning
        "red", "error" -> PantopusColors.errorBg to PantopusColors.error
        "sky", "blue", "primary" -> PantopusColors.primary100 to PantopusColors.primary600
        else -> PantopusColors.appSurfaceSunken to PantopusColors.appTextSecondary
    }
