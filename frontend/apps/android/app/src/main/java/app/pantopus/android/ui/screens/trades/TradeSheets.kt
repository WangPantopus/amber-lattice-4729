@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.trades

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.trades.TradeDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Spacing

/*
 * What is asked before an answer that can't be taken back, or that finishes a trade.
 */

internal sealed interface TradeQuestion {
    val trade: TradeDto

    data class TakeBack(
        override val trade: TradeDto,
    ) : TradeQuestion

    data class Decline(
        override val trade: TradeDto,
    ) : TradeQuestion

    data class CallOff(
        override val trade: TradeDto,
    ) : TradeQuestion

    /** "We've swapped", from the page's bottom bar. */
    data class Swapped(
        override val trade: TradeDto,
    ) : TradeQuestion

    /** "Put it back on sale", for [itemId], the reader's own item on this page. */
    class PutBack(
        override val trade: TradeDto,
        val itemId: String,
        val put: () -> Unit,
    ) : TradeQuestion
}

private class Answer(
    val label: String,
    val kind: CareButtonKind,
    val tag: String,
    val run: () -> Unit,
)

@Composable
internal fun TradeQuestionSheet(
    question: TradeQuestion,
    viewModel: ListingTradesViewModel,
    onClose: () -> Unit,
) {
    val trade = question.trade

    fun then(act: (TradeDto) -> Unit): () -> Unit =
        {
            onClose()
            act(trade)
        }

    when (question) {
        is TradeQuestion.TakeBack ->
            QuestionSheet(
                title = "Take your offer back?",
                body =
                    "${trade.first} can’t accept it any more, and nobody gets a message about it. " +
                        "You can make a new one while ${trade.target.theName} is on sale.",
                answers =
                    listOf(
                        Answer("Take it back", CareButtonKind.Destructive, "trade.confirm", then(viewModel::takeBack)),
                        Answer("Keep the offer", CareButtonKind.Filled, "trade.keep", onClose),
                    ),
                onClose = onClose,
            )
        is TradeQuestion.Decline ->
            QuestionSheet(
                title = "Decline ${trade.first}’s trade?",
                body = "A declined offer can’t be reopened. ${trade.first} is told, and can make a new one.",
                answers =
                    listOf(
                        Answer("Decline", CareButtonKind.Destructive, "trade.confirm", then(viewModel::decline)),
                        Answer("Keep offer", CareButtonKind.Filled, "trade.keep", onClose),
                    ),
                onClose = onClose,
            )
        is TradeQuestion.CallOff -> CallOffSheet(trade, viewModel, ::then, onClose)
        is TradeQuestion.PutBack -> PutBackSheet(question, onClose)
        is TradeQuestion.Swapped ->
            QuestionSheet(
                title = "Do you both have your things?",
                have = whoHasWhat(trade),
                body =
                    "${trade.first} is asked too, and the trade is finished once you both say yes. Until then everything stays " +
                        "off sale and kept. If ${trade.first} doesn’t answer within 7 days, it counts as swapped.",
                answers =
                    listOf(
                        Answer("Yes, we’ve swapped", CareButtonKind.Filled, "trade.confirm", then(viewModel::saySwapped)),
                        Answer("Not yet", CareButtonKind.Outlined, "trade.keep", onClose),
                    ),
                onClose = onClose,
            )
    }
}

/** "Put the Walnut floor lamp back on sale?", after a trade that ended without both yeses. */
@Composable
private fun PutBackSheet(
    question: TradeQuestion.PutBack,
    onClose: () -> Unit,
) {
    val trade = question.trade
    val mine = trade.iGive().firstOrNull { it.id == question.itemId }?.theName ?: "it"
    val theirs = trade.iGet().map { it.name }
    val unchanged = if (theirs.size == 1) "isn’t" else "aren’t"
    QuestionSheet(
        title = "Put $mine back on sale?",
        body =
            "People can find it and make offers again. The trade with ${trade.first} stays finished, " +
                "and their ${listed(theirs)} $unchanged changed.",
        answers =
            listOf(
                Answer("Put it back on sale", CareButtonKind.Filled, "trade.confirm") {
                    onClose()
                    question.put()
                },
                Answer("Keep it sold", CareButtonKind.Outlined, "trade.keep", onClose),
            ),
        onClose = onClose,
    )
}

/** "Call off the trade?" — and where the other one already said that you swapped, it says so first. */
@Composable
private fun CallOffSheet(
    trade: TradeDto,
    viewModel: ListingTradesViewModel,
    then: ((TradeDto) -> Unit) -> () -> Unit,
    onClose: () -> Unit,
) {
    // What the reader gives is named first.
    val items = listed((trade.iGive() + trade.iGet()).map { it.theName })
    val saidByThem = trade.swap?.saidByThem == true && trade.swap?.saidByMe != true
    val callOff = Answer("Call it off", CareButtonKind.Destructive, "trade.confirm", then(viewModel::callOff))
    if (saidByThem && trade.may("say_swapped")) {
        QuestionSheet(
            title = "Call off the trade?",
            body =
                "${trade.first} already said that you two swapped. If you did, say yes instead.\n\n" +
                    "If you call it off, $items go back on sale right away. ${trade.first} is told.",
            answers =
                listOf(
                    Answer("Yes, we’ve swapped", CareButtonKind.Filled, "trade.confirm", then(viewModel::saySwapped)),
                    callOff,
                    Answer("Keep the trade", CareButtonKind.Outlined, "trade.keep", onClose),
                ),
            onClose = onClose,
        )
        return
    }
    val who = if (trade.side == PROPOSER) "You" else trade.first
    val said = if (trade.swap?.saidByMe == true) " You said you’d swapped." else ""
    QuestionSheet(
        title = "Call off the trade?",
        body = "${items.capitalFirst()} go back on sale right away. ${trade.first} is told that you called it off.$said",
        note = "You can’t bring this trade back. $who can make a new offer.",
        answers = listOf(callOff, Answer("Keep the trade", CareButtonKind.Filled, "trade.keep", onClose)),
        onClose = onClose,
    )
}

/** "You have the stool and the $20 · Mara has the lamp": what each of the two holds once they have swapped. */
private fun whoHasWhat(trade: TradeDto): List<Pair<String, String>> {
    val money = trade.cashSupplement.takeIf { it > 0 }?.let(::tradeMoney)
    val cash = money?.let { "the $it" }
    val mine = trade.iGet().map { it.theName } + listOfNotNull(cash.takeIf { trade.side == OWNER })
    val theirs = trade.iGive().map { it.theName } + listOfNotNull(cash.takeIf { trade.side == PROPOSER })
    return listOf("You have" to listed(mine), "${trade.first} has" to listed(theirs))
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
@Suppress("LongParameterList")
private fun QuestionSheet(
    title: String,
    body: String,
    answers: List<Answer>,
    onClose: () -> Unit,
    have: List<Pair<String, String>> = emptyList(),
    note: String? = null,
) = ModalBottomSheet(
    onDismissRequest = onClose,
    sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    containerColor = PantopusColors.appBg,
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                // At the largest text the words are read to their end before the answer.
                .verticalScroll(rememberScrollState())
                .navigationBarsPadding()
                .padding(horizontal = Spacing.s5, vertical = Spacing.s2)
                .testTag("trade.sheet"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text(
            title,
            fontSize = 22.sp,
            lineHeight = 28.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
            modifier = Modifier.semantics { heading() },
        )
        if (have.isNotEmpty()) {
            Column(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(16.dp))
                        .background(PantopusColors.appSurface)
                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(16.dp))
                        .padding(Spacing.s4),
                verticalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                have.forEach { (who, what) ->
                    Text(
                        buildAnnotatedString {
                            withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(who) }
                            append(" $what")
                        },
                        fontSize = 15.sp,
                        lineHeight = 21.sp,
                        color = PantopusColors.appText,
                    )
                }
            }
        }
        Text(body, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appTextStrong)
        note?.let { TradeNote(PantopusIcon.Info, it) }
        answers.forEach { answer ->
            CareButton(answer.label, answer.run, Modifier.fillMaxWidth().testTag(answer.tag), kind = answer.kind)
        }
    }
}
