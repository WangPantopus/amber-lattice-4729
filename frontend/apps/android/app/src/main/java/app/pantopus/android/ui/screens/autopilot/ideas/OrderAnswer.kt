package app.pantopus.android.ui.screens.autopilot.ideas

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.ideas.IdeaActionDto
import app.pantopus.android.data.api.models.ideas.IdeaAnswerDto
import app.pantopus.android.data.api.models.ideas.IdeaDto
import app.pantopus.android.data.api.models.ideas.IdeaOrderDto
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionCard
import app.pantopus.android.ui.screens.autopilot.DecisionFact
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.autopilot.QuietChoice
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon

/*
 * One order to look at (`suggest_orders`; docs/product/autopilot-v2/14-ordering-contract.md, section 4): the same sheet as
 * every other decision, in the server's words. It places nothing: its button opens the shop's own checkout with the bag
 * filled.
 */

private const val ORDER_INSTEAD = "order_instead"
private const val ANOTHER = "another"
private const val ELSEWHERE = "elsewhere"
private const val AGAIN = "try_again"
private const val ORDER_IDEAS = "today.order"

/** What there is to know before "Check out": what, when, when they are charged, where, and what we can't tell. The button has the price. */
private fun IdeaOrderDto.facts(): List<DecisionFact> {
    fun fact(
        icon: PantopusIcon,
        vararg words: String?,
    ): DecisionFact? {
        val said = words.filterNot { it.isNullOrBlank() }.filterNotNull()
        return said.firstOrNull()?.let { DecisionFact(icon, it, said.drop(1).joinToString(" ").ifEmpty { null }) }
    }
    val several = items.size > 1 || items.any { it.quantity > 1 }
    return listOfNotNull(
        fact(PantopusIcon.ShoppingBag, items.joinToString(", ") { "${it.quantity} × ${it.name}" }).takeIf { several },
        fact(PantopusIcon.Clock, readyLine, byLine),
        fact(PantopusIcon.CreditCard, answerLine),
        fact(PantopusIcon.MapPin, location?.name?.takeIf { it != business?.name }, location?.address),
        fact(PantopusIcon.Info, careLine),
    )
}

private fun orderUi(
    idea: IdeaDto,
    order: IdeaOrderDto,
    answer: IdeaAnswerDto,
    state: IdeasState,
    online: Boolean,
    ways: IdeaWays,
): DecisionUi {
    val (icon, tone) = if (idea.look == "shop") PantopusIcon.ShoppingBag to CareTone.Sky else ideaLook(idea.look)
    val trouble = state.trouble?.takeIf { it != IdeaTrouble.Offline && !state.busy }?.words
    return DecisionUi(
        icon = icon,
        tone = tone,
        title = idea.title,
        subtitle = idea.line,
        facts = order.facts(),
        smallPrint = order.totalNote,
        warning =
            when {
                !online -> DecisionFact(PantopusIcon.WifiOff, IdeaWords.OFFLINE_ORDER)
                trouble != null -> DecisionFact(PantopusIcon.AlertCircle, listOfNotNull(trouble.first, trouble.second).joinToString(". "))
                else -> null
            },
        primary = ways.buttons(idea.actions).firstOrNull()?.button?.copy(enabled = online),
        quiet =
            listOfNotNull(
                DecisionButton(
                    if (state.busy) IdeaWords.LOOKING else IdeaWords.ANOTHER_ORDER,
                    ANOTHER,
                    enabled = online && !state.busy,
                ).takeIf { state.canAnother },
                DecisionButton(IdeaWords.ELSEWHERE, ELSEWHERE, enabled = online && !state.busy).takeIf { answer.near != null },
            ),
        stacksQuiet = true,
        ifNothing = order.nothingLine,
    )
}

private fun press(
    ideas: IdeasViewModel,
    ways: IdeaWays,
    idea: IdeaDto,
    button: DecisionButton,
) = when (button.key) {
    ANOTHER -> ideas.another()
    ELSEWHERE -> ideas.askWhere()
    else -> ways.press(idea, button)
}

/** "Order something to pick up": one quiet line under the answer, only when the server says a shop nearby could take one now. */
@Composable
internal fun OrderInstead(
    ideas: IdeasViewModel,
    answer: IdeaAnswerDto?,
    online: Boolean,
    orders: IdeasViewModel = hiltViewModel(key = ORDER_IDEAS),
) {
    val action: IdeaActionDto = answer?.actions?.firstOrNull { it.kind == ORDER_INSTEAD } ?: return
    val state by orders.state.collectAsStateWithLifecycle()
    QuietChoice(
        DecisionButton(if (state.busy && state.answer == null) IdeaWords.LOOKING else action.label, ORDER_INSTEAD, enabled = online),
        { orders.orderInstead(ideas) },
        Modifier.fillMaxWidth(),
    )
}

/** An order goes with the answer it was asked from, also one still on its way: never over another answer, or an error. */
@Composable
internal fun ClosesItsOrder(
    below: IdeasState,
    orders: IdeasViewModel = hiltViewModel(key = ORDER_IDEAS),
) {
    val none = below.answer == null && !below.over
    LaunchedEffect(none) { if (none) orders.close() }
}

/** The order over the answer it was asked from. Closing it leaves that answer as it was. */
@Composable
internal fun OrderInsteadSheet(
    ideas: IdeasViewModel,
    routes: IdeaRoutes,
    orders: IdeasViewModel = hiltViewModel(key = ORDER_IDEAS),
) {
    val state by orders.state.collectAsStateWithLifecycle()
    val online by orders.online.collectAsStateWithLifecycle()
    val locate = rememberLocate(orders)
    val below by ideas.state.collectAsStateWithLifecycle()
    if (state.want == null) return
    // It goes with the answer it was asked from.
    if (below.answer != null && below.answer != state.under) {
        LaunchedEffect(below.answer) { orders.close() }
        return
    }
    CheckTheClock(orders)
    val ways =
        rememberIdeaWays(
            orders,
            routes.onOpenLink,
            onStartPlan = routes.onStartPlan,
            onAsk = { words ->
                orders.handWords(words)
                routes.onAsk()
            },
            onChange = orders::close,
            onLocate = locate,
        )
    val answer = state.answer
    val idea = answer?.idea
    val order = idea?.order
    when {
        state.question != null ->
            PlaceQuestionSheet(
                orders,
                state,
                locate,
                routes.onStartPlan,
                onClose = if (answer != null) orders::closeQuestion else orders::close,
            )
        answer != null && idea != null && order != null ->
            DecisionSheet(
                orderUi(idea, order, answer, state, online, ways),
                onButton = { press(orders, ways, idea, it) },
                onClose = orders::close,
            )
        answer != null || state.over || state.trouble != null ->
            MessageSheet(onClose = orders::close) { OrderMessage(orders, state, online, ways) }
        state.slow -> LookingSheet("Something to pick up", orders::close)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MessageSheet(
    onClose: () -> Unit,
    content: @Composable () -> Unit,
) = ModalBottomSheet(
    onDismissRequest = onClose,
    sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    containerColor = PantopusColors.appSurface,
    modifier = Modifier.testTag("order.message"),
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .navigationBarsPadding()
                .padding(start = 16.dp, end = 16.dp, bottom = 20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) { content() }
}

/** The same in Ask Pantopus, each part in a card of its own. */
@Composable
internal fun OrderInChat(
    ideas: IdeasViewModel,
    state: IdeasState,
    online: Boolean,
    ways: IdeaWays,
) {
    val answer = state.answer
    val idea = answer?.idea
    val order = idea?.order
    if (answer != null && idea != null && order != null) {
        DecisionCard(orderUi(idea, order, answer, state, online, ways), onButton = { press(ideas, ways, idea, it) })
    } else {
        OrderMessage(ideas, state, online, ways)
    }
}

/** No order: its time has passed, there is none, or there was no answer. */
@Composable
private fun OrderMessage(
    ideas: IdeasViewModel,
    state: IdeasState,
    online: Boolean,
    ways: IdeaWays,
) {
    val answer = state.answer
    val said = answer?.message
    val elsewhere =
        IdeaButton(DecisionButton(IdeaWords.ELSEWHERE, ELSEWHERE, enabled = online), filled = false, onClick = ideas::askWhere)
            .takeIf { answer?.near != null }
    val trouble = state.trouble.takeIf { answer == null }

    fun again(
        label: String,
        filled: Boolean,
        ready: Boolean = online,
    ) = IdeaButton(DecisionButton(label, AGAIN, busy = state.busy, enabled = ready), filled, ideas::again)
    when {
        state.over ->
            WordsCard(
                IdeaWords.ORDER_PASSED,
                IdeaWords.ORDER_PASSED_LINE,
                buttons = listOf(again(IdeaWords.LOOK_AGAIN, filled = true)),
                status = state.status(ideas::stop),
            )
        trouble != null -> {
            val ready = (trouble as? IdeaTrouble.Limited)?.let { hasCome(it.until) } ?: true
            val (title, line) = trouble.words
            WordsCard(title, line, buttons = listOf(again(IdeaWords.TRY_AGAIN, filled = false, ready = ready)))
        }
        answer != null -> {
            WordsCard(
                title = said?.title ?: IdeaWords.UNAVAILABLE,
                line = if (said == null) IdeaWords.UNAVAILABLE_LINE else said.line,
                note = said?.note,
                status = state.status(ideas::stop),
                buttons =
                    (if (said == null) listOf(again(IdeaWords.TRY_AGAIN, filled = false)) else ways.buttons(answer.actions)) +
                        listOfNotNull(elsewhere),
            )
            // The nearest place to eat, whole: the server's sentence doesn't name it.
            answer.nearest?.let { near ->
                WordsCard(near.title, near.line, nearest = near, ways = ways, buttons = ways.buttons(near.actions))
            }
        }
    }
}
