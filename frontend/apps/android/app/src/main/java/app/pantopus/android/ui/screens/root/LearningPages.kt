package app.pantopus.android.ui.screens.root

import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.composable
import androidx.navigation.navArgument
import app.pantopus.android.data.deals.LearningSwitch
import app.pantopus.android.ui.screens.deals.learning.LearningRoutes
import app.pantopus.android.ui.screens.deals.learning.LearningScreen
import app.pantopus.android.ui.screens.deals.learning.PreferenceScreen
import app.pantopus.android.ui.screens.deals.learning.PreferenceViewModel
import app.pantopus.android.ui.screens.settings.memory.MemorySettingsViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.StateFlow
import javax.inject.Inject

/** What Pantopus may learn from, and one remembered preference (docs/product/deal-agent/10-learning-contract.md, section 11). */
object LearningPages {
    private const val MEMORY = PreferenceViewModel.MEMORY_KEY

    const val LEARNING = "settings/memory/learning"
    const val PREFERENCE = "settings/memory/preference/{$MEMORY}"

    fun preference(memoryId: String) = "settings/memory/preference/${Uri.encode(memoryId)}"
}

@HiltViewModel
class LearningGateViewModel
    @Inject
    constructor(
        private val switch: LearningSwitch,
    ) : ViewModel() {
        val on: StateFlow<Boolean> = switch.on

        suspend fun checkAgain(): Boolean = switch.checkAgain()
    }

/** One of these pages stands only while `deal_learning` is on: off, it is read once more and then left for [onOff]. */
@Composable
internal fun WhileLearning(
    onOff: () -> Unit,
    gate: LearningGateViewModel = hiltViewModel(),
    content: @Composable () -> Unit,
) {
    val on by gate.on.collectAsStateWithLifecycle()
    var asked by remember { mutableStateOf(false) }
    LaunchedEffect(on) {
        if (on) {
            asked = true
        } else if (asked || !gate.checkAgain()) {
            onOff()
        }
    }
    if (on) content()
}

fun NavGraphBuilder.learningPages(nav: NavHostController) {
    composable(LearningPages.LEARNING) {
        WhileLearning(onOff = { nav.popBackStack(LearningPages.LEARNING, inclusive = true) }) {
            LearningScreen(remember(nav) { nav.learningRoutes() })
        }
    }
    composable(
        LearningPages.PREFERENCE,
        arguments = listOf(navArgument(PreferenceViewModel.MEMORY_KEY) { type = NavType.StringType }),
    ) {
        WhileLearning(onOff = { nav.popBackStack(LearningPages.PREFERENCE, inclusive = true) }) {
            PreferenceScreen(remember(nav) { nav.learningRoutes() })
        }
    }
}

private fun NavHostController.learningRoutes() =
    LearningRoutes(
        onBack = { popBackStack() },
        onPreference = { openOnce(LearningPages.preference(it)) },
        onOpenLink = ::openLink,
    )

/** From "What Pantopus remembers". */
internal fun NavHostController.openMemory(to: MemorySettingsViewModel.Opens) =
    when (to) {
        MemorySettingsViewModel.Opens.Learning -> openOnce(LearningPages.LEARNING)
        is MemorySettingsViewModel.Opens.Preference -> openOnce(LearningPages.preference(to.memoryId))
        is MemorySettingsViewModel.Opens.Link -> openLink(to.link)
    }
