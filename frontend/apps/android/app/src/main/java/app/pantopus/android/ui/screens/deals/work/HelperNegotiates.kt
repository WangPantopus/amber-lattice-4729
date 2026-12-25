@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.work

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.deals.DealCoversDto
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNumberRow
import app.pantopus.android.ui.screens.deals.DealPermission
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.bid.CountRow
import app.pantopus.android.ui.screens.deals.handle.AmountRow

private val PER_DAY = 1..5
private const val MINUTES = 3

/** "How I negotiate" (24A): what to aim for, what they do and bring, and whether Pantopus begins by itself. */
@Composable
@Suppress("LongMethod") // One form, row by row.
internal fun HowINegotiate(
    ui: FindWorkUi,
    onTerms: (WorkTerms) -> Unit,
) {
    var choosing by rememberSaveable { mutableStateOf(false) }
    val terms = ui.terms
    val options = ui.reading.read?.coversOptions.orEmpty()
    val starts: @Composable () -> Unit = {
        DealChoice(
            "Start discussions for me",
            "Off, I only answer what others suggest to you.",
            chosen = terms.startsTalks,
            onChoose = { onTerms(terms.copy(startsTalks = !terms.startsTalks)) },
            modifier = Modifier.testTag("findWork.startTalks"),
            kind = ChoiceKind.Toggle,
        )
    }
    DealGroup {
        DealLabel("How I negotiate")
        DealRowsCard(
            rows =
                listOf(
                    {
                        AmountRow(
                            "Aim for, by the hour",
                            "My first offer. After the fee, travel and costs.",
                            terms.aim,
                            ui.problem("target_cents_per_hour"),
                            "findWork.aim",
                        ) { onTerms(terms.copy(aim = it)) }
                    },
                    {
                        AmountRow(
                            "Last offer, by the hour",
                            "My second and last one. It can stay empty.",
                            terms.last,
                            ui.problem("last_cents_per_hour"),
                            "findWork.last",
                        ) { onTerms(terms.copy(last = it)) }
                    },
                    {
                        Column {
                            DealRow(
                                "What I do and bring",
                                coversWords(terms.covers, options),
                                Modifier.testTag("findWork.covers"),
                                onClick = { choosing = !choosing },
                                does = if (choosing) "Close" else "Choose",
                            )
                            ui.problem("covers")?.let { DealProblem(it, Modifier.padding(start = 14.dp, end = 14.dp, bottom = 10.dp)) }
                        }
                    },
                ),
        )
        if (choosing) Covers(options, terms, onTerms)
        DealRowsCard(
            rows =
                listOfNotNull(
                    {
                        DealNumberRow(
                            "Setup and disposal time",
                            terms.setup,
                            { onTerms(terms.copy(setup = it.filter(Char::isDigit).take(MINUTES))) },
                            after = "min",
                            placeholder = "0 min",
                            problem = ui.problem("other_minutes"),
                            tag = "findWork.setup",
                        )
                    },
                    terms.startsTalks.takeIf { it }?.let {
                        {
                            CountRow(
                                "New discussions a day, at most",
                                terms.perDay,
                                PER_DAY,
                                "findWork.perDay",
                            ) { onTerms(terms.copy(perDay = it)) }
                        }
                    },
                ),
        )
        starts()
    }
}

private fun coversWords(
    covers: Set<String>,
    options: List<DealCoversDto>,
): String {
    val known = options.flatMap { it.items }.map { it.key }.toSet()
    // Before the list is here, what was chosen still counts.
    val count = if (known.isEmpty()) covers.size else covers.count { it in known }
    return if (count == 0) "Choose" else "${DealWords.numberFirst(count)} ${if (count == 1) "thing" else "things"}"
}

/** What they do and bring, by category (24B): it starts empty, and nothing else is ever promised. */
@Composable
private fun Covers(
    options: List<DealCoversDto>,
    terms: WorkTerms,
    onTerms: (WorkTerms) -> Unit,
) = DealGroup(Modifier.testTag("findWork.covers.list")) {
    DealNote(if (options.isEmpty()) "Choose what kind of jobs first." else "I never promise anything you don’t tick.")
    options.forEach { group ->
        DealLabel(group.category)
        group.items.forEach { item ->
            DealChoice(
                item.label,
                null,
                chosen = item.key in terms.covers,
                onChoose = {
                    onTerms(
                        terms.copy(covers = if (item.key in terms.covers) terms.covers - item.key else terms.covers + item.key),
                    )
                },
                modifier = Modifier.testTag("findWork.covers.${item.key}"),
                kind = ChoiceKind.Toggle,
            )
        }
    }
}

/** The permission, whole, above the button that gives it. */
@Composable
internal fun HelperPermission(
    ui: FindWorkUi,
    onAgain: () -> Unit,
) {
    val read = ui.reading.read
    when {
        read != null -> DealPermission(read, ui.reading.settled, others = "What the poster sees")
        ui.reading.failed != null ->
            DealSaid(
                ui.reading.failed,
                Modifier.testTag("findWork.unread"),
                DealAction(DealWords.TRY_AGAIN, onAgain),
            )
        else -> DealNote("One moment…")
    }
}
