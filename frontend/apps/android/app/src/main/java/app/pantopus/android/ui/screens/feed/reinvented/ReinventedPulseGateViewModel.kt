package app.pantopus.android.ui.screens.feed.reinvented

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.moments.MomentDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.moments.MomentsPlayback
import app.pantopus.android.data.moments.MomentsRepository
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.data.pulse.PulseReinventedFeature
import app.pantopus.android.data.pulse.ReinventedRepository
import app.pantopus.android.data.pulse.ReinventedServer
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import javax.inject.Inject

/**
 * Lets the tab bar ask whether the new Pulse tab shows (PHASE-1 §2.1): `pulse_reinvented` is on for the signed-in
 * person and the server knows its routes. While it does, every Moment is in Pulse and the Moments tab is not drawn;
 * otherwise the bar, Pulse and the Moments tab are today's.
 */
@HiltViewModel
class ReinventedPulseGateViewModel
    @Inject
    constructor(
        private val feature: PulseReinventedFeature,
        private val server: ReinventedServer,
        private val auth: AuthRepository,
        private val moments: MomentsRepository,
        private val pulse: ReinventedRepository,
    ) : ViewModel() {
        /** The new Pulse shows in place of today's. */
        val shows: StateFlow<Boolean> =
            combine(feature.on, server.behind) { on, behind -> on && !behind }
                .stateIn(viewModelScope, SharingStarted.Eagerly, feature.on.value && !server.behind.value)

        internal val session get() = auth.state

        /** A live link keeps its full-screen viewer. Only an ended Moment can open the reader's kept card. */
        internal suspend fun openLinked(
            id: String,
            reader: String?,
            onWatch: () -> Unit,
            onKept: (MomentDto) -> Unit,
            onUnavailable: () -> Unit,
        ) {
            if (!canOpen(reader)) return
            val answer = moments.moment(id)
            if (!canOpen(reader)) return
            when (answer) {
                is NetworkResult.Success -> {
                    moments.playback = MomentsPlayback(rings = listOf(answer.data.asRing(reader)), startIndex = 0, newOnly = false)
                    onWatch()
                }
                is NetworkResult.Failure -> {
                    val ended = answer.error.code == HTTP_GONE || answer.error.serverCode == "MOMENT_ENDED"
                    val card = if (ended) (pulse.kept(id) as? NetworkResult.Success)?.data else null
                    if (canOpen(reader)) {
                        if (card == null) onUnavailable() else onKept(card)
                    }
                }
            }
        }

        private fun canOpen(reader: String?): Boolean =
            reader != null && feature.on.value && !server.behind.value &&
                (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id == reader

        /** A tab opened or the app came back: an older server is asked again once its minute has passed. */
        fun retryIfDue() = server.retryIfDue()

        private companion object {
            const val HTTP_GONE = 410
        }
    }
