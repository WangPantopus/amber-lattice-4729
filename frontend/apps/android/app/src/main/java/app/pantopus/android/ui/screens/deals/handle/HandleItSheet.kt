@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.deals.handle

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.deals.DealTermsDto
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.FutureDateTimePickerDialogs
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionFact
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNumberRow
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSegments
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.bid.otherClock
import app.pantopus.android.ui.screens.gigs.gigInstant
import app.pantopus.android.ui.theme.PantopusIcon
import java.time.Duration
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

/** What matters most when several bids fit. */
enum class DealPriority(
    val wire: String,
    val label: String,
) {
    BestValue("best_value", "Best value"),
    LowestCost("lowest_cost", "Lowest cost"),
    Soonest("soonest", "Soonest"),
    ;

    companion object {
        fun of(wire: String?): DealPriority = entries.firstOrNull { it.wire == wire } ?: BestValue
    }
}

/** A thing the job includes, as the sheet lists it: its key, its row and one or two words for it. */
data class MustRow(
    val key: String,
    val label: String,
    val short: String? = null,
    /** The job itself: left out while there is more to say. */
    val core: Boolean = false,
)

/**
 * A poster's own instructions as they are typed (12). The limit is theirs alone: this class writes nothing of it as text, so
 * it can't end up in a log or a report.
 */
data class HandleItTerms(
    /** Whole dollars, or empty: none. */
    val limit: String = "",
    /** Null: everything the job includes. */
    val must: Set<String>? = null,
    /** Null: the server's own time, 4 PM the day before. */
    val until: String? = null,
    val priority: DealPriority = DealPriority.BestValue,
) {
    val limitCents: Int? get() = limit.toIntOrNull()?.takeIf { it > 0 }?.times(100)

    /** Laid over the terms as they were read ([over]): what this sheet has no row for goes back as it came. */
    fun toDto(
        asked: List<MustRow>,
        over: DealTermsDto = DealTermsDto(),
    ): DealTermsDto =
        over.copy(
            limitCents = limitCents,
            must = must?.let { chosen -> asked.map { it.key }.filter { it in chosen } },
            // Everything stays a must, also what the task asks for later, until one is taken away.
            mustAll = must == null,
            until = until,
            priority = priority.wire,
        )

    override fun toString(): String = "HandleItTerms"

    /** For the screen's own saved state: what is typed survives the app being put away. */
    fun toWords(): ArrayList<String> = arrayListOf(limit, until.orEmpty(), priority.wire, must?.joinToString(",") ?: ALL)

    companion object {
        private const val ALL = "*"
        private const val PARTS = 4

        fun fromWords(words: List<String>?): HandleItTerms? =
            words?.takeIf { it.size == PARTS }?.let { (limit, until, priority) ->
                val must = words.last()
                HandleItTerms(
                    limit = limit,
                    must = must.takeUnless { it == ALL }?.split(",")?.filter { it.isNotEmpty() }?.toSet(),
                    until = until.ifEmpty { null },
                    priority = DealPriority.of(priority),
                )
            }

        fun from(terms: DealTermsDto): HandleItTerms =
            HandleItTerms(
                limit = terms.limitCents?.let { "${it / 100}" }.orEmpty(),
                must = terms.must?.toSet()?.takeUnless { terms.mustAll == true },
                until = terms.until,
                priority = DealPriority.of(terms.priority),
            )
    }
}

/** A problem the server found, by the field it is about. */
data class TermsProblem(
    val field: String?,
    val line: String,
)

data class HandleItUi(
    val terms: HandleItTerms,
    val asked: List<MustRow>,
    /** Shown while [HandleItTerms.until] is the server's to choose. */
    val untilShown: String?,
    /** The clock at the task: "4 PM" is meant there. */
    val zone: ZoneId = ZoneId.systemDefault(),
    /** The task is posted already: it starts now, not when it is posted. */
    val posted: Boolean,
    val editing: Boolean = false,
    val busy: Boolean = false,
    val problems: List<TermsProblem> = emptyList(),
    /** It couldn't be saved: why, in words. */
    val warning: String? = null,
    val online: Boolean = true,
    /** The task has a posted price: people say yes to it, and nobody bids. */
    val offers: Boolean = false,
)

private const val USE = "use"
private const val MANUAL = "manual"
private const val MOST_LIMIT = 6

/**
 * The one sheet for "Let Pantopus handle it" (01B, 12), opened from the composer, a posted task, Compare bids and a deal's
 * page. "Assist me" is the only level until phase 3, so it is chosen already and nothing else is offered.
 */
@Composable
@Suppress("LongMethod", "CyclomaticComplexMethod") // One sheet, row by row.
fun HandleItSheet(
    ui: HandleItUi,
    onTerms: (HandleItTerms) -> Unit,
    onUse: () -> Unit,
    onManual: () -> Unit,
    onClose: () -> Unit,
) {
    var choosingMust by rememberSaveable { mutableStateOf(false) }
    var pickingUntil by rememberSaveable { mutableStateOf(false) }
    val terms = ui.terms
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.Sparkles,
                tone = CareTone.Sky,
                title = DealWords.HANDLE_IT,
                subtitle = "What can I do for you?",
                warning =
                    (ui.warning ?: "You’re offline, so this can’t be saved right now.".takeIf { !ui.online && ui.posted })
                        ?.let { DecisionFact(PantopusIcon.AlertCircle, it) },
                primary = DecisionButton("Use these instructions", USE, busy = ui.busy, enabled = !ui.busy && (ui.online || !ui.posted)),
                quiet = listOf(DecisionButton(if (ui.editing) "Not now" else "Keep it manual", MANUAL, enabled = !ui.busy)),
                ifNothing = DealWords.PROMISE,
            ),
        onButton = { if (it.key == USE) onUse() else onManual() },
        onClose = onClose,
        takesKeyboard = true,
        picture = {
            val until: @Composable () -> Unit = {
                DealRow(
                    "Compare until",
                    untilWords(terms.until ?: ui.untilShown, ui.zone)?.let {
                        it +
                            ui.zone.otherClock()?.let {
                                    name ->
                                "\n$name"
                            }.orEmpty()
                    } ?: "Choose",
                    Modifier.testTag("handleIt.until"),
                    onClick = { pickingUntil = true },
                    does = "Choose another time",
                )
            }
            DealGroup {
                DealChoice(
                    DealWords.ASSIST,
                    DealWords.assistLine(ui.offers),
                    chosen = true,
                    onChoose = {},
                    modifier = Modifier.testTag("handleIt.assist"),
                )
                DealRowsCard(
                    rows =
                        listOfNotNull(
                            {
                                DealNumberRow(
                                    "Total limit, with fees",
                                    terms.limit,
                                    { typed -> onTerms(terms.copy(limit = typed.filter { it.isDigit() }.trimStart('0').take(MOST_LIMIT))) },
                                    before = "$",
                                    problem = ui.problemOf("limit_cents"),
                                    tag = "handleIt.limit",
                                )
                            },
                            ui.asked.takeIf { it.isNotEmpty() }?.let { asked ->
                                {
                                    DealRow(
                                        "Must include",
                                        mustWords(asked, terms.must),
                                        Modifier.testTag("handleIt.must"),
                                        onClick = { choosingMust = !choosingMust },
                                        does = if (choosingMust) "Close" else "Choose",
                                    )
                                }
                            },
                            until.takeUnless { choosingMust },
                        ),
                )
                // The choices open under their own row, and the one after it moves down.
                if (choosingMust) {
                    MustChoices(ui, onTerms)
                    DealRowsCard(rows = listOf(until))
                }
                ui.problemOf("until")?.let { DealProblem(it, Modifier.padding(horizontal = 2.dp)) }
                DealLabel("What matters most", Modifier.padding(top = 4.dp))
                DealSegments(
                    DealPriority.entries.map { it to it.label },
                    terms.priority,
                    { onTerms(terms.copy(priority = it)) },
                    tag = "handleIt.priority",
                )
                DealNote("Only you see this limit. Helpers see the task and the time window.")
                DealCard(
                    "You’ll pick and pay.",
                    if (ui.posted) "I’ll start now." else "I’ll start when you post the task.",
                    Modifier.testTag("handleIt.youPick"),
                    tone = DealTone.Info,
                )
                ui.problemOf(null)?.let { DealProblem(it) }
            }
        },
    )
    if (pickingUntil) {
        val zone = ui.zone
        FutureDateTimePickerDialogs(
            initial = gigInstant(terms.until ?: ui.untilShown)?.let { LocalDateTime.ofInstant(it, zone) },
            onPicked = {
                pickingUntil = false
                onTerms(terms.copy(until = it.atZone(zone).toInstant().toString()))
            },
            onDismiss = { pickingUntil = false },
        )
    }
}

private fun HandleItUi.problemOf(field: String?): String? =
    problems.firstOrNull { problem ->
        if (field != null) problem.field == field else problem.field !in setOf("until", "limit_cents")
    }?.line

@Composable
private fun MustChoices(
    ui: HandleItUi,
    onTerms: (HandleItTerms) -> Unit,
) = DealGroup {
    val chosen = ui.terms.must ?: ui.asked.map { it.key }.toSet()
    ui.asked.forEach { row ->
        DealChoice(
            row.label,
            null,
            chosen = row.key in chosen,
            onChoose = { onTerms(ui.terms.copy(must = if (row.key in chosen) chosen - row.key else chosen + row.key)) },
            modifier = Modifier.testTag("handleIt.must.${row.key}"),
            kind = ChoiceKind.Toggle,
        )
    }
}

/** "Rake and bags + haul-away", as the server says it; without its short words, how many of them. */
internal fun mustWords(
    asked: List<MustRow>,
    must: Set<String>?,
): String {
    val chosen = asked.filter { must == null || it.key in must }
    if (chosen.isEmpty()) return "Nothing in particular"
    val said = if (chosen.any { !it.core }) chosen.filterNot { it.core } else chosen
    val shorts = said.mapNotNull { it.short }
    return when {
        shorts.size == said.size && said.size <= 3 ->
            shorts.joinToString(
                " + ",
            ) { it.lowercase(Locale.US) }.replaceFirstChar { it.uppercase() }
        chosen.size == asked.size && asked.size > 1 -> "All ${DealWords.number(asked.size)} things"
        chosen.size == 1 -> chosen.first().label
        else -> "${DealWords.numberFirst(chosen.size)} of ${DealWords.number(asked.size)} things"
    }
}

private val DAY = DateTimeFormatter.ofPattern("EEE", Locale.US)
private val DAY_AND_DATE = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US)

/** "4 PM", "4:30 PM", "noon". */
internal fun hourWords(at: ZonedDateTime): String =
    when {
        at.minute == 0 && at.hour == 12 -> "noon"
        at.minute == 0 && at.hour == 0 -> "midnight"
        else -> at.format(DateTimeFormatter.ofPattern(if (at.minute == 0) "h a" else "h:mm a", Locale.US))
    }

/** "Fri", or with its date when it is more than six days away. */
internal fun dayWords(
    at: ZonedDateTime,
    now: ZonedDateTime = ZonedDateTime.now(at.zone),
): String = at.format(if (ChronoUnit.DAYS.between(now.toLocalDate(), at.toLocalDate()) in 0..6) DAY else DAY_AND_DATE)

/** "Fri · 4 PM" */
internal fun untilWords(
    iso: String?,
    zone: ZoneId = ZoneId.systemDefault(),
): String? = gigInstant(iso)?.atZone(zone)?.let { "${dayWords(it)} · ${hourWords(it)}" }

/**
 * What the server will choose for "Compare until" (contract section 8), shown before there is a task to ask about: 4 PM the
 * day before; an hour before the start when that is less than three hours away; two days from now without a day; never past
 * the deadline.
 */
internal fun untilForNewTask(
    startsAt: String?,
    deadline: String?,
    now: Instant = Instant.now(),
    zone: ZoneId = ZoneId.systemDefault(),
): String {
    val start = gigInstant(startsAt)?.atZone(zone)
    val at =
        if (start == null) {
            now.plus(Duration.ofHours(48)).atZone(zone)
        } else {
            val before = start.minusDays(1).withHour(16).truncatedTo(ChronoUnit.HOURS)
            if (Duration.between(now, before.toInstant()) >= Duration.ofHours(3)) before else start.minusHours(1)
        }
    val last = gigInstant(deadline)
    return (if (last != null && last.isBefore(at.toInstant())) last else at.toInstant()).toString()
}
