@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.handle

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNumberRow
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.bid.cleanDollars

/** Which of the sheet's rows is open under itself. */
internal enum class OpenRow { Must, More, Provide, Questions }

/** A row of the sheet, and what opens under it. */
internal class SheetRow(
    val opens: OpenRow? = null,
    val content: @Composable () -> Unit,
)

/** An amount with a word about it under its name: "Aim for $80 · My first offer." */
@Composable
internal fun AmountRow(
    label: String,
    note: String,
    value: String,
    problem: String?,
    tag: String,
    onValue: (String) -> Unit,
) = Column {
    DealNumberRow(
        label,
        value,
        { onValue(cleanDollars(it)) },
        before = "$",
        placeholder = "None",
        decimal = true,
        problem = problem,
        tag = tag,
    )
    DealNote(note, Modifier.padding(start = 12.dp, end = 12.dp, bottom = 10.dp))
}

/** "Worth more to me", "I can provide" and "I may ask about": each opens in its place, and starts with nothing promised. */
internal fun negotiateRows(
    ui: HandleItUi,
    open: OpenRow?,
    onOpen: (OpenRow?) -> Unit,
): List<SheetRow> {
    val terms = ui.terms.negotiate
    val toggle = { row: OpenRow -> { onOpen(row.takeUnless { it == open }) } }
    val row = { which: OpenRow, label: String, value: String, tag: String ->
        SheetRow(which) {
            val does = if (open == which) "Close" else "Choose"
            DealRow(label, value, Modifier.testTag("handleIt.$tag"), onClick = toggle(which), does = does)
        }
    }
    val more = row(OpenRow.More, "Worth more to me", terms.moreWords(ui.asked.tradeable(ui.terms.must)), "more")
    val provide = row(OpenRow.Provide, "I can provide", terms.provideWords(ui.asked), "provide")
    return listOfNotNull(
        more.takeIf { ui.asked.isNotEmpty() },
        provide.takeIf { ui.asked.any { it.supply } },
        row(OpenRow.Questions, "I may ask about", terms.questionWords(), "questions"),
    )
}

/** What stands under the row that is open. */
@Composable
internal fun NegotiateChoices(
    ui: HandleItUi,
    open: OpenRow,
    onTerms: (HandleItTerms) -> Unit,
) = DealGroup {
    val terms = ui.terms.negotiate
    val change = { next: NegotiateTerms -> onTerms(ui.terms.copy(negotiate = next)) }
    when (open) {
        OpenRow.Must -> Unit
        OpenRow.More -> {
            val rows = ui.asked.tradeable(ui.terms.must)
            if (rows.isEmpty()) {
                DealNote("Everything the task asks for is a must. Take one away under “Must include” to say what it’s worth to you.")
            } else {
                DealNote("What you’d pay on top, at most, if it’s included.")
                DealRowsCard(
                    rows =
                        rows.map { row ->
                            {
                                DealNumberRow(
                                    row.label,
                                    terms.more[row.key].orEmpty(),
                                    { change(terms.copy(more = terms.more + (row.key to cleanDollars(it)))) },
                                    before = "$",
                                    decimal = true,
                                    tag = "handleIt.more.${row.key}",
                                )
                            }
                        },
                )
            }
            ui.problemOf(NegotiateTerms.TRADES)?.let { DealProblem(it) }
        }
        OpenRow.Provide ->
            ui.asked.filter { it.supply }.forEach { row ->
                DealChoice(
                    row.short ?: row.label,
                    "I can offer that you have it.",
                    chosen = row.key in terms.provide,
                    onChoose = { change(terms.copy(provide = terms.provide.toggled(row.key))) },
                    modifier = Modifier.testTag("handleIt.provide.${row.key}"),
                    kind = ChoiceKind.Toggle,
                )
            }
        OpenRow.Questions ->
            AskAbout.entries.forEach { about ->
                DealChoice(
                    about.label,
                    null,
                    chosen = about.wire in terms.questions,
                    onChoose = { change(terms.copy(questions = terms.questions.toggled(about.wire))) },
                    modifier = Modifier.testTag("handleIt.questions.${about.wire}"),
                    kind = ChoiceKind.Toggle,
                )
            }
    }
}

private fun Set<String>.toggled(one: String): Set<String> = if (one in this) this - one else this + one
