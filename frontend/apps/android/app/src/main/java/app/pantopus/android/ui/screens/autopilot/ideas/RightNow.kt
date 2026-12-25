package app.pantopus.android.ui.screens.autopilot.ideas

import android.os.SystemClock
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.ideas.IdeaDto
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.IdeaSection

private const val ANOTHER = "another"
private const val NOT_TODAY = "notToday"

/** The card "Right now" among Around you's news; without an idea only its place is kept. */
class RightNowCard(
    /** It came while the news was being read: below the first stories, so nothing moves under a finger. */
    val below: Boolean,
    val content: (@Composable (Modifier) -> Unit)?,
)

/** The news has been on show this long: someone is reading. */
private const val READING_MS = 500L

/**
 * One idea, or nothing at all (contract, section 6), asked for while Around you is on show ([showing]). Where it stands is
 * settled when it comes; closed and opened again, it leads.
 */
@Composable
fun rememberRightNow(
    ideas: IdeasViewModel,
    routes: IdeaRoutes,
    showing: Boolean,
    /** What Around you is about: another place, another idea. */
    place: Any?,
): RightNowCard {
    val state by ideas.state.collectAsStateWithLifecycle()
    LifecycleResumeEffect(ideas, showing, place) {
        if (showing) ideas.appearedAround(place)
        onPauseOrDispose {}
    }
    val since = remember(showing) { SystemClock.uptimeMillis() }
    val here = state.answer?.idea != null
    val below = remember(showing, here) { here && SystemClock.uptimeMillis() - since > READING_MS }
    val idea = state.answer?.idea ?: return RightNowCard(below = false, content = null)
    return RightNowCard(below) { modifier -> RightNowIdea(ideas, state, idea, routes, modifier) }
}

/** Back on show after the phone slept, or after another app: an idea that has passed goes at once. */
@Composable
internal fun CheckTheClock(ideas: IdeasViewModel) {
    LifecycleResumeEffect(ideas) {
        ideas.checkTheClock()
        onPauseOrDispose {}
    }
}

@Composable
private fun RightNowIdea(
    ideas: IdeasViewModel,
    state: IdeasState,
    idea: IdeaDto,
    routes: IdeaRoutes,
    modifier: Modifier,
) {
    val online by ideas.online.collectAsStateWithLifecycle()
    val ways = rememberIdeaWays(ideas, routes.onOpenLink)
    val another = DecisionButton(IdeaWords.ANOTHER, ANOTHER, enabled = online && !state.busy).takeIf { state.canAnother }
    IdeaSection(
        ways.card(idea, second = another),
        onButton = { button -> if (button.key == ANOTHER) ideas.another() else ways.press(idea, button) },
        modifier = modifier,
        status = state.status(ideas::stop),
    )
}

/** The same card on Today, while nothing needs them (section 7): its first button and "Not today". */
@Composable
fun TodayIdea(
    idea: IdeaDto,
    routes: IdeaRoutes,
    onNotToday: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val ways = rememberPlainWays(routes)
    IdeaSection(
        ways.card(idea, second = DecisionButton(IdeaWords.NOT_TODAY, NOT_TODAY)),
        onButton = { button -> if (button.key == NOT_TODAY) onNotToday() else ways.press(idea, button) },
        modifier = modifier,
    )
}

internal fun IdeaWays.press(
    idea: IdeaDto,
    button: DecisionButton,
) {
    buttons(idea.actions).firstOrNull { it.button.key == button.key }?.onClick?.invoke()
}
