@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.screens.autopilot.ideas

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.ideas.IdeaDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareRow
import app.pantopus.android.ui.components.CareRows
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.screens.autopilot.ChoiceOpening
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.FirstVisitChoice
import app.pantopus.android.ui.screens.autopilot.FirstVisitQuestion
import app.pantopus.android.ui.screens.autopilot.KnownFactsLines
import app.pantopus.android.ui.screens.autopilot.OneAnswerCard
import app.pantopus.android.ui.screens.autopilot.OneAnswerUi
import app.pantopus.android.ui.screens.autopilot.OpenSky
import app.pantopus.android.ui.screens.place.today.UpdatingLine
import app.pantopus.android.ui.screens.place.today.clockWords
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import java.time.LocalTime

/** What the ideas need from the page they are on. */
@Stable
class IdeaRoutes(
    /** Opens over this page, so Back returns to the idea. */
    val onOpenLink: (String) -> Unit,
    val onStartPlan: () -> Unit,
    /** Ask Pantopus about today, with whatever words were handed over in its box. */
    val onAsk: () -> Unit,
)

private const val EAT = "eat"
private const val DONE = "done"

/** The four ways to answer "What would make today better?". */
@Composable
private fun rememberChoices(): List<FirstVisitChoice> {
    val eat = IdeaWords.eat(LocalTime.now())
    return remember(eat) {
        listOf(
            FirstVisitChoice(EAT, PantopusIcon.Utensils, CareTone.Amber, eat),
            FirstVisitChoice("do", PantopusIcon.Footprints, CareTone.Home, "Something to do"),
            FirstVisitChoice(DONE, PantopusIcon.Wrench, CareTone.Sky, "Get something done"),
            FirstVisitChoice("friends", PantopusIcon.Users, CareTone.Sky, "See friends"),
        )
    }
}

/** The first visit, for someone with no address: one question, four ways to answer it, and their own words. */
@Composable
fun FirstVisitToday(
    ideas: IdeasViewModel,
    routes: IdeaRoutes,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        if (!largestText) OpenSky()
        FirstVisitQuestion(rememberChoices(), onChoice = { ideas.ask(it.key) }, onAsk = routes.onAsk, opening = opening(ideas))
    }
}

/** The same four on a Today that already shows the person's city, under its Ask bar, which asks the question. */
@Composable
fun IdeaChoices(
    ideas: IdeasViewModel,
    modifier: Modifier = Modifier,
) {
    val opening = opening(ideas)
    CareRows(rememberChoices(), modifier.testTag("ideas.choices")) { choice ->
        CareRow(
            choice.icon,
            choice.tone,
            choice.label,
            null,
            { ideas.ask(choice.key) },
            Modifier.testTag("firstVisit.${choice.key}"),
            trailing = if (opening == choice.key) ({ ChoiceOpening() }) else null,
        )
    }
}

/** The choice just tapped, until there is something to show for it. */
@Composable
private fun opening(ideas: IdeasViewModel): String? {
    val state by ideas.state.collectAsStateWithLifecycle()
    return state.want.takeIf { state.busy && state.answer == null && state.question == null }
}

/**
 * What is over Today once one of the four was tapped: the answer's page, "Where are you?", or that it is looking. True
 * while the answer has the whole page, so Today itself needn't be drawn.
 */
@Composable
fun ideaAnswerOver(
    ideas: IdeasViewModel,
    routes: IdeaRoutes,
): Boolean {
    val state by ideas.state.collectAsStateWithLifecycle()
    val online by ideas.online.collectAsStateWithLifecycle()
    ClosesItsOrder(state)
    if (state.want == null) return false
    val shown = state.answer != null || state.over || (state.trouble != null && state.question == null)
    val locate = rememberLocate(ideas)
    CheckTheClock(ideas)
    BackHandler(onBack = ideas::close)
    if (shown) {
        AnswerPage(ideas, state, online, routes, locate)
        OrderInsteadSheet(ideas, routes)
    }
    if (state.question != null) {
        PlaceQuestionSheet(ideas, state, locate, onClose = if (shown) ideas::closeQuestion else ideas::close)
    } else if (!shown && state.slow) {
        LookingSheet(rememberChoices().firstOrNull { it.key == state.want }?.label.orEmpty(), ideas::close)
    }
    return shown
}

@Composable
private fun AnswerPage(
    ideas: IdeasViewModel,
    state: IdeasState,
    online: Boolean,
    routes: IdeaRoutes,
    onLocate: () -> Unit,
) {
    val ways =
        rememberIdeaWays(
            ideas,
            routes.onOpenLink,
            onStartPlan = routes.onStartPlan,
            onAsk = { words ->
                ideas.handWords(words)
                routes.onAsk()
            },
            onChange = ideas::close,
            onLocate = onLocate,
        )
    val answer = state.answer
    val label = rememberChoices().firstOrNull { it.key == state.want }?.label.orEmpty()
    // "Use another place", once this answer used one.
    val elsewhere =
        DecisionButton(IdeaWords.ELSEWHERE, "elsewhere", enabled = online).takeIf { answer?.near != null && state.want != DONE }
    CarePage(answer?.heading ?: label, onBack = ideas::close, subtitle = answer?.near?.label, modifier = Modifier.testTag("ideas.answer")) {
        val idea = answer?.idea
        val saysOffline = idea == null && !state.over && state.trouble == IdeaTrouble.Offline && answer == null
        if (!online && !saysOffline) {
            UpdatingLine(
                if (idea != null) "You're offline. This is from ${clockWords(state.readAt)}." else "You're offline.",
                turning = false,
            )
        }
        when {
            idea != null -> {
                OneIdea(ideas, state, idea, ways, online, elsewhere)
            }
            state.over -> PassedCard(state, online, ideas)
            state.trouble != null && state.question == null ->
                TroubleCard(state.trouble, state.busy, ideas::again)
            else -> MessageCard(state, ways, elsewhere, ideas)
        }
        if (!state.over) OrderInstead(ideas, answer, online)
    }
}

@Composable
private fun OneIdea(
    ideas: IdeasViewModel,
    state: IdeasState,
    idea: IdeaDto,
    ways: IdeaWays,
    online: Boolean,
    elsewhere: DecisionButton?,
) {
    val buttons = ways.buttons(idea.actions)
    val go = buttons.firstOrNull()
    val large = largestText
    Column(verticalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
        OneAnswerCard(
            OneAnswerUi(
                title = idea.title,
                words = idea.line.orEmpty(),
                go = go?.button?.label,
                another = DecisionButton(IdeaWords.ANOTHER, "another", enabled = online && !state.busy).takeIf { state.canAnother },
                elsewhere = elsewhere,
                known = ways.known(idea),
                onOpen = ways.opens(idea),
            ),
            onGo = { go?.onClick?.invoke() },
            onAnother = ideas::another,
            onElsewhere = ideas::askWhere,
            map = if (large) null else ({ KindPicture(idea.look) }),
            status = state.status(ideas::stop),
        )
        buttons.drop(1).forEach { more ->
            CareButton(
                more.button.label,
                more.onClick,
                Modifier.fillMaxWidth().testTag("ideas.${more.button.key}"),
                kind = CareButtonKind.Outlined,
            )
        }
    }
}

/** What kind of thing it is, large: a map would only repeat what "Take me there" opens. */
@Composable
private fun KindPicture(look: String?) {
    val (icon, tone) = ideaLook(look)
    Box(modifier = Modifier.fillMaxWidth().height(130.dp).background(tone.background), contentAlignment = Alignment.Center) {
        PantopusIconImage(icon, null, size = 56.dp, strokeWidth = 1.75f, tint = tone.foreground)
    }
}

/** Something other than an idea, in the server's words, with the nearest fit and where it comes from. */
@Composable
private fun MessageCard(
    state: IdeasState,
    ways: IdeaWays,
    elsewhere: DecisionButton?,
    ideas: IdeasViewModel,
) {
    val answer = state.answer
    val said = answer?.message
    val again = IdeaButton(DecisionButton(IdeaWords.TRY_AGAIN, "try_again", busy = state.busy), filled = false, onClick = ideas::again)
    WordsCard(
        title = said?.title ?: IdeaWords.UNAVAILABLE,
        line = if (said == null) IdeaWords.UNAVAILABLE_LINE else said.line,
        note = said?.note,
        nearest = answer?.nearest,
        ways = ways,
        status = state.status(ideas::stop),
        buttons =
            ways.buttons(answer?.nearest?.actions.orEmpty()) +
                (if (said == null) listOf(again) else ways.buttons(answer.actions)) +
                listOfNotNull(elsewhere?.let { IdeaButton(it, filled = false, onClick = ideas::askWhere) }),
    )
}

/** It stopped being true while they looked at it, or since an old conversation: said, with the way to the next one. */
@Composable
internal fun PassedCard(
    state: IdeasState,
    online: Boolean,
    ideas: IdeasViewModel,
) = WordsCard(
    IdeaWords.PASSED,
    IdeaWords.PASSED_LINE,
    status = state.status(ideas::stop),
    buttons =
        listOf(
            IdeaButton(
                DecisionButton(IdeaWords.ANOTHER, "another", busy = state.busy, enabled = online),
                filled = true,
                onClick = ideas::another,
            ),
        ),
)

/** No answer at all: why, and the way to try again. */
@Composable
private fun TroubleCard(
    trouble: IdeaTrouble,
    busy: Boolean,
    onAgain: () -> Unit,
) {
    val (title, line) = trouble.words
    val ready = (trouble as? IdeaTrouble.Limited)?.let { hasCome(it.until) } ?: true
    WordsCard(
        title,
        line,
        buttons =
            listOf(
                IdeaButton(
                    DecisionButton(IdeaWords.TRY_AGAIN, "try_again", busy = busy, enabled = ready),
                    filled = false,
                    onClick = onAgain,
                ),
            ),
    )
}

@Composable
@Suppress("LongParameterList") // what a card in words may hold, most of it optional
internal fun WordsCard(
    title: String,
    line: String?,
    buttons: List<IdeaButton>,
    modifier: Modifier = Modifier,
    note: String? = null,
    nearest: IdeaDto? = null,
    ways: IdeaWays? = null,
    status: (@Composable () -> Unit)? = null,
) {
    CareCard(modifier.testTag("ideas.message")) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Column(modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }, verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(
                    title,
                    fontSize = 19.sp,
                    lineHeight = 25.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appText,
                    modifier = Modifier.semantics { heading() },
                )
                line?.let { Text(it, fontSize = 15.5.sp, lineHeight = 22.sp, color = PantopusColors.appTextSecondary) }
                nearest?.let { near -> ways?.let { KnownFactsLines(it.known(near)) } }
                note?.let { Text(it, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary) }
            }
            status?.invoke()
            // One under another: these labels are sentences ("Try something else"), and there may be three.
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                buttons.forEach { it.Draw(Modifier.fillMaxWidth()) }
            }
        }
    }
}

@Composable
private fun IdeaButton.Draw(modifier: Modifier) =
    CareButton(
        button.label,
        onClick,
        modifier.testTag("ideas.${button.key}"),
        kind = if (filled) CareButtonKind.Filled else CareButtonKind.Quiet,
        enabled = button.enabled,
        busy = button.busy,
    )
