@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.deals.learning

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.SuggestionActionDto
import app.pantopus.android.data.api.models.deals.SuggestionDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.LearningRepository
import app.pantopus.android.data.deals.dealCode
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.theme.PantopusColors
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

data class SuggestionUi(
    /** The answer that is being saved. */
    val busy: String? = null,
    val problem: String? = null,
    /** Answered: what to say in the card's place. */
    val done: String? = null,
)

/** One suggestion's answer, for whichever page it stands on. */
@HiltViewModel
class SuggestionViewModel
    @Inject
    constructor(
        private val learning: LearningRepository,
        network: NetworkMonitor,
    ) : ViewModel() {
        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(SuggestionUi())
        val ui: StateFlow<SuggestionUi> = _ui.asStateFlow()

        fun answer(
            suggestion: SuggestionDto,
            choice: String,
            onAnswered: (String) -> Unit,
            onStale: () -> Unit,
        ) {
            if (_ui.value.busy != null) return
            _ui.update { SuggestionUi(busy = choice) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    val error = (learning.answer(suggestion, choice) as? NetworkResult.Failure)?.error
                    val problem =
                        when {
                            error == null -> null
                            !error.isUnheard -> error.message
                            else -> afterALostAnswer(suggestion)
                        }
                    _ui.update { SuggestionUi(problem = problem, done = doneWords(choice).takeIf { problem == null }) }
                    if (problem == null) onAnswered(choice)
                    // It says something else by now: the new words come with the next reading, and nothing was answered.
                    if (error?.dealCode == CHANGED) onStale()
                }
            }
        }

        /** Only the answer may have got lost: what may be suggested now says whether it went. */
        private suspend fun afterALostAnswer(suggestion: SuggestionDto): String? =
            when (val now = learning.page()) {
                is NetworkResult.Failure -> LearningWords.CHECK_MEMORY
                is NetworkResult.Success -> LearningWords.NOTHING_CHANGED.takeIf { now.data.suggestion?.id == suggestion.id }
            }

        private companion object {
            const val CHANGED = "SUGGESTION_CHANGED"
        }
    }

private fun doneWords(choice: String): String =
    when (choice) {
        SuggestionActionDto.REMEMBER -> LearningWords.REMEMBERED
        SuggestionActionDto.NO -> LearningWords.NOT_AGAIN
        else -> LearningWords.ONCE
    }

/**
 * A suggestion on a page or a sheet that reads itself again once it is answered (67B): the server has none then, and what became
 * of the tap stays in its place.
 */
@Composable
internal fun SuggestionHere(
    suggestion: SuggestionDto?,
    onAnswered: (suggestion: SuggestionDto, choice: String) -> Unit,
    onStale: () -> Unit,
) {
    var said by rememberSaveable { mutableStateOf<String?>(null) }
    if (suggestion != null) {
        SuggestionCard(
            suggestion,
            onAnswered = { choice ->
                said = doneWords(choice)
                onAnswered(suggestion, choice)
            },
            onStale = onStale,
        )
    } else {
        said?.let { DealCard(it, null, Modifier.testTag("suggestion.done"), tone = DealTone.Info, live = true) }
    }
}

/**
 * A suggestion (67): where it comes from, what it would do and what it never does stand before the buttons. The three look
 * alike and none is chosen; only "Remember" keeps anything.
 */
@Composable
fun SuggestionCard(
    suggestion: SuggestionDto,
    /** What they chose, once it is saved. "once" keeps nothing: a sheet sets its own field. */
    onAnswered: (String) -> Unit = {},
    /** It isn't what the server would suggest now: whoever shows it reads it again. */
    onStale: () -> Unit = {},
    viewModel: SuggestionViewModel = hiltViewModel(key = "suggestion:${suggestion.id}:${suggestion.seen}"),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    ui.done?.let {
        DealCard(it, null, Modifier.testTag("suggestion.done"), tone = DealTone.Info, live = true)
        return
    }
    val shape = RoundedCornerShape(14.dp)
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.primary50)
                .border(1.dp, PantopusColors.primary300, shape)
                .padding(16.dp)
                .testTag("suggestion"),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        DealLabel("A suggestion")
        Text(
            suggestion.title,
            fontSize = 17.sp,
            lineHeight = 23.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
            modifier = Modifier.semantics { heading() },
        )
        SuggestionLine(suggestion.sourceLine, quiet = true)
        SuggestionLine(suggestion.does)
        SuggestionLine(suggestion.note, quiet = true)
        ui.problem?.let { DealSaid(it, Modifier.testTag("suggestion.problem")) }
        if (!online) DealCard(DealWords.OFFLINE, null, tone = DealTone.Warn, live = true)
        suggestion.actions.forEach { action ->
            CareButton(
                action.label,
                { viewModel.answer(suggestion, action.answer, onAnswered, onStale) },
                Modifier.fillMaxWidth().testTag("suggestion.${action.answer}"),
                kind = CareButtonKind.Outlined,
                enabled = ui.busy == null && online,
                busy = ui.busy == action.answer,
            )
        }
    }
}

@Composable
private fun SuggestionLine(
    words: String,
    quiet: Boolean = false,
) {
    if (words.isBlank()) return
    Text(words, fontSize = 15.sp, lineHeight = 21.sp, color = if (quiet) PantopusColors.appTextSecondary else PantopusColors.appText)
}
