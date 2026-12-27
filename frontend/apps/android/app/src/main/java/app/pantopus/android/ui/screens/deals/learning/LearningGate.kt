@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.learning

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.deals.LearningSwitch
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.StateFlow
import javax.inject.Inject

@HiltViewModel
class LearningGateViewModel
    @Inject
    constructor(
        private val switch: LearningSwitch,
    ) : ViewModel() {
        val on: StateFlow<Boolean> = switch.on

        suspend fun checkAgain(): Boolean = switch.checkAgain()
    }

/** `deal_learning`, as it is now: without it a sheet has nothing of "Repeat this", a suggestion or a preference. */
@Composable
internal fun learningIsOn(gate: LearningGateViewModel = hiltViewModel()): Boolean {
    val on by gate.on.collectAsStateWithLifecycle()
    return on
}
