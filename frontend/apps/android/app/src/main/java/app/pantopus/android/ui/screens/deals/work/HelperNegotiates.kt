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
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNumberRow
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.DollarsRow
import app.pantopus.android.ui.screens.deals.FirstOfferRow
import app.pantopus.android.ui.screens.deals.WhatYouAllow
import app.pantopus.android.ui.screens.deals.bid.CountRow
import app.pantopus.android.ui.screens.deals.bid.cleanDollars
import app.pantopus.android.ui.screens.deals.bid.digits
import app.pantopus.android.ui.screens.deals.from
import app.pantopus.android.ui.screens.deals.way

private val PER_DAY = 1..5
private val MOST_JOBS = 1..5
private const val MINUTES = 3

/** "Your rules": the least by the hour, a first offer where none could be suggested, and what they do and bring, written out. */
@Composable
internal fun WorkRules(
    ui: FindWorkUi,
    asksFirst: Boolean,
    onTerms: (WorkTerms) -> Unit,
) = DealGroup {
    var choosing by rememberSaveable { mutableStateOf(false) }
    val terms = ui.terms
    val options = ui.reading.understood?.coversOptions.orEmpty()
    DealLabel("Your rules")
    DealRowsCard(
        rows =
            buildList<@Composable () -> Unit> {
                add {
                    DealNumberRow(
                        "Minimum net rate",
                        terms.minimum,
                        { onTerms(terms.copy(minimum = cleanDollars(it))) },
                        before = "$",
                        after = "/ hour",
                        decimal = true,
                        problem = ui.problem(FindWorkViewModel.MINIMUM),
                        tag = "findWork.minimum",
                        from = ui.said.from(FindWorkViewModel.MINIMUM),
                    )
                }
                if (asksFirst) add { FirstByTheHour(ui, onTerms) }
                if (ui.negotiates && terms.handles) {
                    add { CountRow("Jobs, at most", terms.mostJobs, MOST_JOBS, "findWork.mostJobs") { onTerms(terms.copy(mostJobs = it)) } }
                }
                if (ui.negotiates) {
                    add {
                        Column {
                            DealRow(
                                "What I do and bring",
                                if (terms.covers.isEmpty()) "Choose" else "",
                                Modifier.testTag("findWork.covers"),
                                onClick = { choosing = !choosing },
                                does = if (choosing) "Close" else "Choose",
                            )
                            coversWords(terms.covers, options)?.let {
                                DealNote(it, Modifier.padding(start = 12.dp, end = 12.dp, bottom = 10.dp).testTag("findWork.covers.said"))
                            }
                            ui.problem("covers")?.let { DealProblem(it, Modifier.padding(start = 14.dp, end = 14.dp, bottom = 10.dp)) }
                        }
                    }
                }
            },
    )
    if (choosing && ui.negotiates) Covers(options, terms, onTerms)
}

@Composable
private fun FirstByTheHour(
    ui: FindWorkUi,
    onTerms: (WorkTerms) -> Unit,
) = FirstOfferRow(ui.terms.aim, ui.problem(WorkTerms.AIM), "findWork.aim", ui.terms.handles, label = "First offer, by the hour") {
    onTerms(ui.terms.copy(aim = it))
}

/** What can stay closed: the offers of its own, the trip, setup, the time between jobs and new discussions. */
@Composable
internal fun WorkAdjust(
    ui: FindWorkUi,
    asksFirst: Boolean,
    onTerms: (WorkTerms) -> Unit,
) {
    val terms = ui.terms
    if (ui.negotiates) OwnOffers(ui, asksFirst, onTerms)
    DealChoice(
        "Count my trip",
        if (terms.estimates) {
            "Twice the straight-line distance to start with. I can edit the trip before I bid."
        } else {
            "Travel isn’t counted. I can add the trip before I bid."
        },
        chosen = terms.estimates,
        onChoose = { onTerms(terms.copy(estimates = !terms.estimates)) },
        modifier = Modifier.testTag("findWork.estimates"),
        kind = ChoiceKind.Toggle,
    )
    DealRowsCard(
        rows =
            listOf(
                {
                    DealNumberRow(
                        "Round-trip time allowance",
                        terms.tripMinutes,
                        { onTerms(terms.copy(tripMinutes = it.digits(MINUTES))) },
                        after = "min",
                        placeholder = "0 min",
                        enabled = terms.estimates,
                        tag = "findWork.trip",
                    )
                },
                {
                    DealNumberRow(
                        "Cost per mile",
                        terms.perMile,
                        { onTerms(terms.copy(perMile = cleanDollars(it))) },
                        before = "$",
                        placeholder = "$0",
                        decimal = true,
                        enabled = terms.estimates,
                        tag = "findWork.perMile",
                    )
                },
                {
                    DealNumberRow(
                        "Time between jobs",
                        terms.buffer,
                        { onTerms(terms.copy(buffer = it.digits(MINUTES))) },
                        after = "min",
                        placeholder = "0 min",
                        tag = "findWork.buffer",
                    )
                },
            ),
    )
}

/** The last offer, what setup takes, and whether Pantopus begins discussions by itself. */
@Composable
private fun OwnOffers(
    ui: FindWorkUi,
    asksFirst: Boolean,
    onTerms: (WorkTerms) -> Unit,
) = DealGroup {
    val terms = ui.terms
    DealRowsCard(
        rows =
            buildList<@Composable () -> Unit> {
                if (!asksFirst) add { FirstByTheHour(ui, onTerms) }
                add {
                    DollarsRow(
                        "Last offer, by the hour",
                        terms.last,
                        ui.problem("last_cents_per_hour"),
                        "findWork.last",
                        note = "It can stay empty.",
                    ) { onTerms(terms.copy(last = it)) }
                }
                add {
                    DealNumberRow(
                        "Setup and disposal time",
                        terms.setup,
                        { onTerms(terms.copy(setup = it.digits(MINUTES))) },
                        after = "min",
                        placeholder = "0 min",
                        problem = ui.problem("other_minutes"),
                        tag = "findWork.setup",
                    )
                }
            },
    )
    DealChoice(
        "Start discussions for me",
        if (terms.startsTalks) "I suggest terms for jobs that fit." else "I only answer what others suggest to you.",
        chosen = terms.startsTalks,
        onChoose = { onTerms(terms.copy(startsTalks = !terms.startsTalks)) },
        modifier = Modifier.testTag("findWork.startTalks"),
        kind = ChoiceKind.Toggle,
    )
    if (terms.startsTalks) {
        DealRowsCard(
            rows = listOf({ CountRow("At most a day", terms.perDay, PER_DAY, "findWork.perDay") { onTerms(terms.copy(perDay = it)) } }),
        )
    }
}

/** "Bring a rake and bags · Haul away all bags", as the list calls them; before it is here, how many. */
private fun coversWords(
    covers: Set<String>,
    options: List<DealCoversDto>,
): String? {
    val said = options.flatMap { it.items }.filter { it.key in covers }.map { it.label }.distinct()
    return when {
        covers.isEmpty() -> null
        said.isEmpty() -> "${DealWords.numberFirst(covers.size)} ${if (covers.size == 1) "thing" else "things"}"
        else -> said.joinToString(" · ")
    }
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
    onTakenCareOf: () -> Unit,
    /** What is saved now, after it was changed elsewhere. */
    onReload: () -> Unit,
) {
    val read = ui.reading.read
    when {
        read != null -> WhatYouAllow(read, ui.reading.settled, read.endsLine)
        ui.reading.failed != null ->
            DealSaid(
                ui.reading.failed,
                Modifier.testTag("findWork.unread"),
                ui.reading.way(onAgain, onTakenCareOf, onReload),
            )
        else -> DealNote("One moment…")
    }
}
