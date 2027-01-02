package app.pantopus.android.ui.screens.gigs.again

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.gigs.GigAnswerDto
import app.pantopus.android.data.api.models.gigs.GigItemDto
import app.pantopus.android.ui.screens.contentdetail.ContentDetailModule
import app.pantopus.android.ui.screens.contentdetail.TaskFacts
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import java.util.Locale

/*
 * What goes along with a private request beside its words: the finished task's own list, and the other answers of that task.
 * Both people read it before anybody says yes. The website and the iPhone say the same.
 */

internal const val GOES_ALONG = "This list goes along as it was last time."
private const val GOOD_TO_KNOW = "Good to know"
private const val CENTS = 100
private const val HIGHEST = 1_000_000_000.0
private val THOUSANDS = Regex(",(?=[0-9]{3}([^0-9]|$))")
private val PLAIN_SUM = Regex("[0-9]+(\\.[0-9]+)?")

/** [note]: under the list. */
@Composable
internal fun VisitWork(
    items: List<GigItemDto>?,
    answers: List<GigAnswerDto>?,
    note: String? = null,
) {
    val lines = items.orEmpty().mapNotNull(::visitItemLine)
    if (lines.isNotEmpty()) {
        DealGroup {
            DealLabel("Items")
            DealRowsCard(rows = lines.map { line -> { DealRow(line, "", Modifier.testTag("visit.item")) } })
            note?.let { DealNote(it, Modifier.testTag("visit.items.note")) }
        }
    }
    // As on the task's own page. The list stands above already, and what the picked helper alone may read has no place here.
    val facts =
        answers.orEmpty()
            .filter { it.key != "items" && !it.helperOnly }
            .map { ContentDetailModule.Facts.Row(it.label, it.value, locked = false) }
    if (facts.isNotEmpty()) {
        DealGroup {
            DealLabel(GOOD_TO_KNOW)
            DealRowsCard(
                rows =
                    listOf(
                        {
                            Box(modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp)) {
                                TaskFacts(ContentDetailModule.Facts("answers", GOOD_TO_KNOW, facts, null))
                            }
                        },
                    ),
            )
        }
    }
}

/**
 * "Milk (2 cartons, up to $8, from Safeway)". One without a name says the rest: "Up to $8, from Safeway". Null: there is
 * nothing in it.
 */
internal fun visitItemLine(item: GigItemDto): String? {
    val name = item.name.orEmpty().trim()
    val more =
        listOfNotNull(
            item.notes?.trim(),
            item.budgetCapText?.trim()?.ifEmpty { null }?.let(::most),
            item.preferredStore?.trim()?.ifEmpty { null }?.let { "from $it" },
        ).filter { it.isNotEmpty() }.joinToString(", ")
    return when {
        more.isEmpty() -> name.ifEmpty { null }
        name.isEmpty() -> more.replaceFirstChar { it.uppercase(Locale.US) }
        else -> "$name ($more)"
    }
}

/** "up to $1,200"; what is no plain sum is said as it was typed. */
private fun most(budget: String): String {
    val sum = budget.removePrefix("$").trim().replace(THOUSANDS, "")
    val dollars = sum.takeIf(PLAIN_SUM::matches)?.toDoubleOrNull()?.takeIf { it < HIGHEST } ?: return "budget: $budget"
    val cents = Math.round(dollars * CENTS)
    val text = if (cents % CENTS == 0L) "%,d".format(Locale.US, cents / CENTS) else "%,.2f".format(Locale.US, dollars)
    return "up to $$text"
}
