@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.ItemsRepository
import app.pantopus.android.data.deals.LearningSwitch
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.settings.rules.CarePage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Which page a goal has: a task's, an item's, or one that repeats. They share an address, and only the server knows. */
enum class GoalKind { Unknown, Failed, Task, Item, Repeats }

@HiltViewModel
class GoalKindViewModel
    @Inject
    constructor(
        private val items: ItemsRepository,
        private val switches: DealSwitches,
        private val learning: LearningSwitch,
        private val saved: SavedStateHandle,
    ) : ViewModel() {
        private val _kind = MutableStateFlow(saved.get<String>(KIND)?.let(GoalKind::valueOf) ?: GoalKind.Unknown)
        val kind: StateFlow<GoalKind> = _kind.asStateFlow()

        /** Taken for a task's page without asking. */
        private var guessed = false

        init {
            if (_kind.value == GoalKind.Unknown) load()
            // The app was opened by a link: the switches come a moment later, and only then the server is asked which page it is.
            viewModelScope.launch {
                combine(switches.itemDealsOn, learning.on) { items, repeats -> items || repeats }.first { it }
                if (guessed) load()
            }
        }

        fun load() {
            // Without the items' goals and what repeats there is only one kind, and nothing to ask.
            guessed = !switches.itemDealsOn.value && !learning.on.value
            if (guessed) {
                _kind.value = GoalKind.Task
                return
            }
            _kind.value = GoalKind.Unknown
            viewModelScope.launch {
                when (val answer = items.goalRole(checkNotNull(saved[ItemGoalViewModel.DEAL_KEY]))) {
                    is NetworkResult.Success ->
                        settle(
                            when {
                                answer.data.repeats -> GoalKind.Repeats
                                answer.data.isAboutItem -> GoalKind.Item
                                else -> GoalKind.Task
                            },
                        )
                    // The task's own page says what can't be found.
                    is NetworkResult.Failure -> if (answer.error.code == NOT_FOUND) settle(GoalKind.Task) else _kind.value = GoalKind.Failed
                }
            }
        }

        private fun settle(kind: GoalKind) {
            saved[KIND] = kind.name
            _kind.value = kind
        }

        private companion object {
            const val KIND = "goal.kind"
            const val NOT_FOUND = 404
        }
    }

@Composable
fun GoalPage(
    onBack: () -> Unit,
    task: @Composable () -> Unit,
    item: @Composable () -> Unit,
    repeats: @Composable () -> Unit,
    viewModel: GoalKindViewModel = hiltViewModel(),
) {
    val kind by viewModel.kind.collectAsStateWithLifecycle()
    when (kind) {
        GoalKind.Task -> task()
        GoalKind.Item -> item()
        GoalKind.Repeats -> repeats()
        GoalKind.Unknown, GoalKind.Failed ->
            CarePage(title = "", onBack = onBack, modifier = Modifier.testTag("goal.waiting")) {
                if (kind == GoalKind.Failed) DealCouldntLoad(viewModel::load) else CareRowsPlaceholder(rows = 4)
            }
    }
}
