package app.pantopus.android.ui.screens.autopilot.ideas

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
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.ideas.IdeaAnswerDto
import app.pantopus.android.data.ideas.IdeasRepository
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.IdeaSection
import app.pantopus.android.ui.screens.autopilot.QuietChoice
import app.pantopus.android.ui.theme.PantopusColors

/**
 * One idea in Ask Pantopus (a card of type `idea`). When it needs a place the card asks, and sends the request itself:
 * the place reaches neither the assistant nor the conversation that is kept.
 */
@Composable
@Suppress("ReturnCount", "LongMethod") // each thing the card can be leaves at once
fun IdeaInChat(
    cardId: String,
    first: IdeaAnswerDto,
    onOpenLink: (String) -> Unit,
    onStartPlan: () -> Unit,
    /** Puts words back in the box: these, or null for the person's own question. */
    onChangeAsk: (String?) -> Unit,
    ideas: IdeasViewModel = hiltViewModel(key = cardId),
) {
    LaunchedEffect(cardId) { ideas.begin(first) }
    CheckTheClock(ideas)
    val state by ideas.state.collectAsStateWithLifecycle()
    val online by ideas.online.collectAsStateWithLifecycle()
    val locate = rememberLocate(ideas)
    val ways =
        rememberIdeaWays(
            ideas,
            onOpenLink,
            onStartPlan = onStartPlan,
            onAsk = onChangeAsk,
            onChange = { onChangeAsk(null) },
            onLocate = locate,
        )
    if (state.question != null) {
        CareCard(Modifier.testTag("ideaCard.where")) {
            PlaceQuestion(ideas, state, locate, Modifier.padding(16.dp), kept = true)
            // Asked from an answer: the way back to it.
            if (state.answer != null) {
                CareTextAction(
                    "Not now",
                    ideas::closeQuestion,
                    Modifier.padding(start = 12.dp, bottom = 8.dp).testTag("ideaCard.where.close"),
                )
            }
        }
        return
    }
    if (state.want == IdeasRepository.ORDER) {
        OrderInChat(ideas, state, online, ways)
        return
    }
    if (state.over) {
        PassedCard(state, online, ideas)
        return
    }
    val answer = state.answer ?: return
    val elsewhere =
        DecisionButton(
            IdeaWords.ELSEWHERE,
            "elsewhere",
            enabled = online,
        ).takeIf { answer.near != null && answer.want != "done" }
    val idea = answer.idea
    if (idea != null) {
        val another = DecisionButton(IdeaWords.ANOTHER, "another", enabled = online && !state.busy).takeIf { state.canAnother }
        Column(modifier = Modifier.fillMaxWidth().testTag("ideaCard.idea"), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            answer.near?.let { Text(it.label, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary) }
            IdeaSection(
                // A reply is narrower than a page: side by side, both labels would break in two.
                ways.card(idea, second = another).copy(stacked = true),
                onButton = { button -> if (button.key == "another") ideas.another() else ways.press(idea, button) },
                heading = null,
                status = state.status(ideas::stop),
            )
            elsewhere?.let { QuietChoice(it, { ideas.askWhere() }, Modifier.fillMaxWidth()) }
        }
        return
    }
    val said = answer.message
    WordsCard(
        title = said?.title ?: IdeaWords.UNAVAILABLE,
        line = if (said == null) IdeaWords.UNAVAILABLE_LINE else said.line,
        nearest = answer.nearest,
        ways = ways,
        status = state.status(ideas::stop),
        buttons =
            ways.buttons(answer.nearest?.actions.orEmpty()) +
                (
                    if (said == null) {
                        listOf(
                            IdeaButton(
                                DecisionButton(IdeaWords.TRY_AGAIN, "try_again", busy = state.busy),
                                filled = false,
                                onClick = ideas::again,
                            ),
                        )
                    } else {
                        ways.buttons(answer.actions)
                    }
                ) + listOfNotNull(elsewhere?.let { IdeaButton(it, filled = false, onClick = ideas::askWhere) }),
    )
}
