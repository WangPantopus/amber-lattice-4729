package app.pantopus.android.ui.screens.root

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.ai.AITakenCareRepository
import app.pantopus.android.data.api.models.ai.AICareConfirmDto
import app.pantopus.android.data.api.models.ai.AITakingCareLineDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.takencare.PausedAsk
import app.pantopus.android.data.takencare.TakenCareFeature
import app.pantopus.android.ui.screens.place.today.NeedsNow
import app.pantopus.android.ui.screens.settings.rules.CareQuestion
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * Whether the simpler Today is on for the person (`taken_care_of`): Today, the side menu and the Settings row's page ask
 * here, so all of them change together and go back together. Also the menu row's number, and the one question that can
 * come up over any screen.
 */
@HiltViewModel
class TakenCareGateViewModel
    @Inject
    constructor(
        feature: TakenCareFeature,
        private val needs: NeedsNow,
        private val repo: AITakenCareRepository,
        private val pausedAsk: PausedAsk,
    ) : ViewModel() {
        val on: StateFlow<Boolean> = feature.on

        /** What Pantopus takes care of, as Needs you's last answer said it. */
        val takingCare: StateFlow<AITakingCareLineDto?> =
            needs.state.map { it.takingCare }.stateIn(viewModelScope, SharingStarted.Eagerly, needs.state.value.takingCare)

        /** Something was turned on while everything is paused. */
        val asksToResume: StateFlow<Boolean> = pausedAsk.open

        /** The menu opened: its number follows what changed since. */
        fun menuOpened() = needs.recheck()

        private val _resumeFailed = MutableStateFlow(false)

        /** "Resume everything" didn't get through: the question stays and says so. */
        val resumeFailed: StateFlow<Boolean> = _resumeFailed.asStateFlow()

        private var resuming = false

        fun notNow() {
            _resumeFailed.value = false
            pausedAsk.close()
        }

        fun resumeEverything() {
            if (resuming) return
            resuming = true
            viewModelScope.launch {
                val saved = repo.resume() is NetworkResult.Success
                resuming = false
                if (saved) notNow() else _resumeFailed.value = true
            }
        }
    }

/** Asked once, over whatever is on show, after something was turned on during a pause (contract section 5). */
@Composable
internal fun EverythingPausedQuestion(gate: TakenCareGateViewModel) {
    val asks by gate.asksToResume.collectAsStateWithLifecycle()
    val failed by gate.resumeFailed.collectAsStateWithLifecycle()
    if (!asks) return
    CareQuestion(
        AICareConfirmDto(
            "Everything is paused",
            if (failed) "That didn't save. Try again." else "This is on, but it won't start until you resume.",
            "Resume everything",
            "Not now",
        ),
        onYes = gate::resumeEverything,
        onNo = gate::notNow,
    )
}

/** A page of the simpler Today closes when the switch goes off under it. */
@Composable
internal fun WhileTakenCareIsOn(
    on: Boolean,
    onOff: () -> Unit,
    content: @Composable () -> Unit,
) {
    LaunchedEffect(on) { if (!on) onOff() }
    if (on) content()
}
