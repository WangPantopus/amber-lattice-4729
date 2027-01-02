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
import app.pantopus.android.data.api.models.common.RawJson
import app.pantopus.android.data.api.models.deals.DealLevelDto
import app.pantopus.android.data.api.models.deals.DealLevelThenDto
import app.pantopus.android.data.api.models.deals.DealTermsDto
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.FutureDateTimePickerDialogs
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionFact
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.deals.AT_THE_SAME_PRICE
import app.pantopus.android.ui.screens.deals.AdjustRow
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.ChoiceRow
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
import app.pantopus.android.ui.screens.deals.LevelChoices
import app.pantopus.android.ui.screens.deals.Reading
import app.pantopus.android.ui.screens.deals.WhatYouAllow
import app.pantopus.android.ui.screens.deals.WhatYouGet
import app.pantopus.android.ui.screens.deals.bid.otherClock
import app.pantopus.android.ui.screens.deals.bid.rangeWords
import app.pantopus.android.ui.screens.deals.found
import app.pantopus.android.ui.screens.deals.from
import app.pantopus.android.ui.screens.deals.rememberAsksFirst
import app.pantopus.android.ui.screens.deals.way
import app.pantopus.android.ui.screens.deals.without
import app.pantopus.android.ui.screens.gigs.gigInstant
import app.pantopus.android.ui.theme.PantopusIcon
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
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
    /** Something to bring, which the poster may have themself. */
    val supply: Boolean = false,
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
    /** "Negotiate for me", never chosen at first. */
    val negotiate: NegotiateTerms = NegotiateTerms(),
    /** "At the same price": which part of the day goes first, or none. While it isn't [preferSaid] a preference may stand in. */
    val preferTime: String? = null,
    val preferSaid: Boolean = false,
) {
    val limitCents: Int? get() = limit.toIntOrNull()?.takeIf { it > 0 }?.times(100)

    /** Laid over the terms as they were read ([over]): what this sheet has no row for goes back as it came. */
    fun toDto(
        asked: List<MustRow>,
        over: DealTermsDto = DealTermsDto(),
        /** The sheet offers more than the first level; without that, the way that was chosen elsewhere stays. */
        withLevel: Boolean = true,
        /** People can bid. */
        bids: Boolean = true,
    ): DealTermsDto {
        val shared =
            over.copy(
                limitCents = limitCents,
                must = must?.let { chosen -> asked.map { it.key }.filter { it in chosen } },
                // Everything stays a must, also what the task asks for later, until one is taken away.
                mustAll = must == null,
                until = until,
                priority = priority.wire,
                preferTime = if (preferSaid) RawJson(preferTime?.let { "\"$it\"" } ?: "null") else null,
                // One that was chosen here is their own word, not a preference's.
                learned = over.learned?.takeIf { over.preferTime.word() == preferTime },
            )
        return if (withLevel) (if (bids) negotiate else negotiate.withoutOffers()).over(shared, asked, must) else shared
    }

    /** What of [said] still stands in these, after they were [before]. */
    fun still(
        said: List<String>,
        before: HandleItTerms,
    ): List<String> = said.without(LIMIT to (limit != before.limit), UNTIL to (until != before.until))

    override fun toString(): String = "HandleItTerms"

    /** For the screen's own saved state: what is typed survives the app being put away. */
    fun toWords(): ArrayList<String> =
        arrayListOf(
            limit,
            until.orEmpty(),
            priority.wire,
            must?.joinToString(",") ?: ALL,
            if (preferSaid) preferTime ?: NOTHING else "",
            negotiate.toJson(),
        )

    companion object {
        /** The server's names of what the chat can fill in here. */
        const val LIMIT = "limit_cents"
        const val UNTIL = "until"
        private const val ALL = "*"
        private const val NOTHING = "none"
        private const val PARTS = 6

        fun fromWords(words: List<String>?): HandleItTerms? =
            words?.takeIf { it.size == PARTS }?.let { (limit, until, priority) ->
                val must = words[3]
                val prefer = words[4]
                HandleItTerms(
                    limit = limit,
                    must = must.takeUnless { it == ALL }?.split(",")?.filter { it.isNotEmpty() }?.toSet(),
                    until = until.ifEmpty { null },
                    priority = DealPriority.of(priority),
                    negotiate = NegotiateTerms.fromJson(words.last()) ?: NegotiateTerms(),
                    preferTime = prefer.takeUnless { it.isEmpty() || it == NOTHING },
                    preferSaid = prefer.isNotEmpty(),
                )
            }

        fun from(terms: DealTermsDto): HandleItTerms =
            HandleItTerms(
                limit = terms.limitCents?.let { "${it / 100}" }.orEmpty(),
                must = terms.must?.toSet()?.takeUnless { terms.mustAll == true },
                until = terms.until,
                priority = DealPriority.of(terms.priority),
                negotiate = NegotiateTerms.from(terms),
                preferTime = terms.preferTime.word(),
            )
    }
}

/** `"morning"` as a word. */
internal fun RawJson?.word(): String? = this?.json?.trim('"')?.takeUnless { it == "null" || it.isEmpty() }

/** A problem the server found, by the field it is about. */
data class TermsProblem(
    val field: String?,
    /** It can name a private limit, so it is never written as text. */
    val line: String,
) {
    override fun toString(): String = "TermsProblem($field)"
}

data class HandleItUi(
    val terms: HandleItTerms,
    val asked: List<MustRow>,
    /** Shown while [HandleItTerms.until] is the server's to choose. */
    val untilShown: String?,
    /** The clock at the task: "4 PM" is meant there. */
    val zone: ZoneId = ZoneId.systemDefault(),
    /** "Leaf cleanup, Saturday, 9 AM–noon": what it is about. */
    val about: String? = null,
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
    /** The ways to be helped; empty while there is only the first. */
    val levels: List<DealLevelDto> = emptyList(),
    /** The permission, as the server reads the terms on the screen. */
    val reading: Reading = Reading(),
    /** "Use these instructions" was tapped: now also what is missing is said. */
    val tries: Int = 0,
    /** "At the same price" can be chosen (`deal_learning`). */
    val prefers: Boolean = false,
    /** The time of day a preference had filled in when these were turned on: whether it still counts is the server's to say. */
    val learnedTime: String? = null,
    /** The fields that still have what they said in the chat. */
    val said: List<String> = emptyList(),
) {
    /** What goes first at the same price: their own word, or what the server reads where a preference decides. */
    val preferShown: String?
        get() {
            val read = reading.understood?.terms
            val own = terms.preferSaid && (learnedTime == null || learnedTime != terms.preferTime)
            return if (own || read == null) terms.preferTime else read.preferTime.word()
        }

    val tried: Boolean get() = tries > 0

    /** The page that comes after this one, by the level that is chosen. */
    val next: DealLevelThenDto? get() = levels.firstOrNull { it.id == level }?.then

    /** The level that counts: one that isn't offered here is the first one. */
    val level: String
        get() = terms.negotiate.level.takeIf { chosen -> levels.any { it.id == chosen && it.offered } } ?: DealLevelDto.ASSIST
    val negotiates: Boolean get() = level != DealLevelDto.ASSIST

    /** What has to be right about the numbers, before the server is asked. */
    val wrong: List<TermsProblem>
        get() = if (negotiates && !offers) terms.negotiate.problems(asked, terms.must, terms.limitCents) else emptyList()
}

private const val OFFLINE_HERE = "You’re offline, so this can’t be saved right now."
private const val USE = "use"
private const val MANUAL = "manual"
private const val MOST_LIMIT = 6

/**
 * The one sheet for "Let Pantopus handle it" (01B, 12, 77), opened from the composer, a posted task, Compare bids and a deal's
 * page: how much Pantopus does, a few rules, the rest on one row, what they get and the whole permission. Its button comes after
 * all of that.
 */
@Composable
@Suppress("LongParameterList")
fun HandleItSheet(
    ui: HandleItUi,
    onTerms: (HandleItTerms) -> Unit,
    onUse: () -> Unit,
    onManual: () -> Unit,
    onClose: () -> Unit,
    /** The permission couldn't be read: once more. */
    onAgain: () -> Unit = {},
    /** Where one of five can be stopped; null in the composer. */
    onTakenCareOf: (() -> Unit)? = null,
    /** What is saved now, after it was changed elsewhere; null where nothing runs yet. */
    onReload: (() -> Unit)? = null,
    /** What was learned, and "Repeat this" (`deal_learning`). */
    learning: (@Composable () -> Unit)? = null,
) = DecisionSheet(
    ui =
        DecisionUi(
            icon = PantopusIcon.Sparkles,
            tone = CareTone.Sky,
            title = DealWords.HANDLE_IT,
            subtitle = ui.about ?: "What can I do for you?",
            warning =
                (ui.warning ?: OFFLINE_HERE.takeIf { !ui.online } ?: ui.missing)
                    ?.let { DecisionFact(PantopusIcon.AlertCircle, it) },
            primary = DecisionButton("Use these instructions", USE, busy = ui.busy, enabled = ui.canUse),
            quiet = listOf(DecisionButton(if (ui.editing) "Not now" else "Keep it manual", MANUAL, enabled = !ui.busy)),
        ),
    onButton = { if (it.key == USE) onUse() else onManual() },
    onClose = onClose,
    takesKeyboard = true,
    picture = {
        DealGroup {
            // Only one way there is nothing to choose: then it says what that is.
            if (ui.levels.size < 2) DealNote(DealWords.assistLine(ui.offers))
            LevelChoices(ui.levels, ui.level, { onTerms(ui.terms.copy(negotiate = ui.terms.negotiate.at(it))) }, tag = "handleIt")
            // On a task that is up the next page follows at once; for a new one "Task posted" has the way to it.
            ui.next?.takeIf { ui.posted }?.let { DealNote(it.line, Modifier.testTag("handleIt.then")) }
            HandleItRules(ui, onTerms)
            learning?.invoke()
            HandleItPermission(ui, onAgain, onTakenCareOf, onReload)
            ui.problemOf(null)?.let { DealProblem(it) }
        }
    },
)

internal val TIMES =
    listOf<Pair<String?, String>>(
        null to "Nothing first",
        "morning" to "Mornings first",
        "afternoon" to "Afternoons first",
        "evening" to "Evenings first",
    )

/** "Your rules", and under them the row for the rest. */
@Composable
private fun HandleItRules(
    ui: HandleItUi,
    onTerms: (HandleItTerms) -> Unit,
) {
    var open by rememberSaveable { mutableStateOf<OpenRow?>(null) }
    val read = ui.reading.read
    val asksFirst = rememberAsksFirst(ui.reading.settled, ui.level == DealLevelDto.NEGOTIATE, read?.suggested?.get(NegotiateTerms.AIM))
    val rows =
        listOfNotNull(
            SheetRow { LimitRow(ui, onTerms) },
            asksFirst.takeIf { it }?.let { SheetRow { FirstRow(ui, onTerms) } },
            ui.asked.takeIf { it.isNotEmpty() }?.let { asked ->
                SheetRow(OpenRow.Must) {
                    DealRow(
                        "Must include",
                        mustWords(asked, ui.terms.must),
                        Modifier.testTag("handleIt.must"),
                        onClick = { open = OpenRow.Must.takeUnless { it == open } },
                        does = if (open == OpenRow.Must) "Close" else "Choose",
                    )
                }
            },
            SheetRow { UntilRow(ui, onTerms) },
            SheetRow {
                ChoiceRow(
                    "What matters most",
                    DealPriority.entries.map { it to it.label },
                    ui.terms.priority,
                    "handleIt.priority",
                ) { onTerms(ui.terms.copy(priority = it)) }
            },
            SheetRow {
                ChoiceRow(AT_THE_SAME_PRICE, TIMES, ui.preferShown, "handleIt.preferTime") {
                    onTerms(ui.terms.copy(preferTime = it, preferSaid = true))
                }
            }.takeIf { ui.prefers },
        )
    DealLabel("Your rules", Modifier.padding(top = 4.dp))
    OpeningRows(rows, open) { MustChoices(ui, onTerms) }
    ui.problemOf("until")?.let { DealProblem(it, Modifier.padding(horizontal = 2.dp)) }
    // With a set price there is nothing to offer, also when Pantopus reserves somebody.
    if (!ui.negotiates || ui.offers) return
    val wrong =
        listOfNotNull(
            ui.problemOf(NegotiateTerms.LAST),
            ui.problemOf(NegotiateTerms.TRADES),
            ui.problemOf(NegotiateTerms.AIM).takeIf { !asksFirst },
        )
    AdjustRow(read?.adjustLine, wrong.isNotEmpty(), "handleIt.adjust", tries = ui.tries) {
        val own =
            listOfNotNull(
                SheetRow { FirstRow(ui, onTerms) }.takeIf { !asksFirst },
                SheetRow {
                    DollarsRow(
                        "Last offer",
                        ui.terms.negotiate.last,
                        ui.problemOf(NegotiateTerms.LAST),
                        "handleIt.last",
                        note = "It can stay empty.",
                    ) { onTerms(ui.terms.copy(negotiate = ui.terms.negotiate.copy(last = it))) }
                },
            )
        OpeningRows(own + negotiateRows(ui, open) { open = it }, open) { NegotiateChoices(ui, it, onTerms) }
    }
}

/** Rows on one card. The choices of the one that is open stand right under it, and the rows after it move down. */
@Composable
private fun OpeningRows(
    rows: List<SheetRow>,
    open: OpenRow?,
    choices: @Composable (OpenRow) -> Unit,
) {
    val at = open?.let { row -> rows.indexOfFirst { it.opens == row } } ?: -1
    DealRowsCard(rows = rows.take(if (at < 0) rows.size else at + 1).map { it.content })
    if (at < 0 || open == null) return
    choices(open)
    if (at + 1 < rows.size) DealRowsCard(rows = rows.drop(at + 1).map { it.content })
}

@Composable
private fun LimitRow(
    ui: HandleItUi,
    onTerms: (HandleItTerms) -> Unit,
) = DealNumberRow(
    "Max total, with fees",
    ui.terms.limit,
    { typed -> onTerms(ui.terms.copy(limit = typed.filter { it.isDigit() }.trimStart('0').take(MOST_LIMIT))) },
    before = "$",
    problem = ui.problemOf("limit_cents"),
    tag = "handleIt.limit",
    from = ui.said.from(HandleItTerms.LIMIT),
)

@Composable
private fun FirstRow(
    ui: HandleItUi,
    onTerms: (HandleItTerms) -> Unit,
) = FirstOfferRow(ui.terms.negotiate.aim, ui.problemOf(NegotiateTerms.AIM), "handleIt.aim", ui.terms.negotiate.handles) {
    onTerms(ui.terms.copy(negotiate = ui.terms.negotiate.copy(aim = it)))
}

@Composable
private fun UntilRow(
    ui: HandleItUi,
    onTerms: (HandleItTerms) -> Unit,
) {
    var picking by rememberSaveable { mutableStateOf(false) }
    val zone = ui.zone
    val until = ui.terms.until ?: ui.untilShown
    DealRow(
        "Compare until",
        untilWords(until, zone)?.let { listOfNotNull(it, zone.otherClock()).joinToString("\n") } ?: "Choose",
        Modifier.testTag("handleIt.until"),
        onClick = { picking = true },
        does = "Choose another time",
        from = ui.said.from(HandleItTerms.UNTIL),
    )
    if (!picking) return
    FutureDateTimePickerDialogs(
        initial = gigInstant(until)?.let { LocalDateTime.ofInstant(it, zone) },
        onPicked = {
            picking = false
            onTerms(ui.terms.copy(until = it.atZone(zone).toInstant().toString()))
        },
        onDismiss = { picking = false },
    )
}

/** After a tap on the button: the first thing that is missing, in sight over it and not only at its own row. */
private val HandleItUi.missing: String?
    get() = if (tried) (wrong + reading.read?.found().orEmpty()).firstOrNull()?.line else null

/** Once "Use these instructions" is tapped, and before that for what is typed already. */
internal fun HandleItUi.problemOf(field: String?): String? {
    val own = wrong.filter { tried || it.field != NegotiateTerms.AIM || terms.negotiate.aim.typed.isNotBlank() }
    val said = own + problems + reading.takeIf { tried }?.read?.found().orEmpty()
    val amounts = setOf(NegotiateTerms.AIM, NegotiateTerms.LAST, NegotiateTerms.TRADES)
    val placed = setOf("until", "limit_cents") + if (negotiates) amounts else emptySet()
    return said.firstOrNull { if (field != null) it.field == field else it.field !in placed }?.line
}

/** The permission is read before it is given: the button waits until it is about exactly what is on the screen. */
private val HandleItUi.canUse: Boolean
    get() = !busy && online && (wrong.isNotEmpty() || (reading.settled && reading.read != null))

/** What they get and what they allow, the server's words, whole; or why they can't be read, also before the task is posted. */
@Composable
private fun HandleItPermission(
    ui: HandleItUi,
    onAgain: () -> Unit,
    onTakenCareOf: (() -> Unit)?,
    onReload: (() -> Unit)?,
) {
    val reading = ui.reading
    val read = reading.read
    val starts = if (ui.posted) "I’ll start now." else "I’ll start when you post the task."
    when {
        read != null -> {
            WhatYouGet(read.get, reading.settled)
            WhatYouAllow(read, reading.settled, listOfNotNull(starts, read.endsLine).joinToString(" "))
        }
        reading.failed != null ->
            DealSaid(
                reading.failed,
                Modifier.testTag("handleIt.unread"),
                reading.way(onAgain, onTakenCareOf, onReload),
            )
        else -> DealNote("One moment…")
    }
}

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
    // "From your task.", until something is taken away.
    ui.reading.read?.suggested?.get("must")?.line?.takeIf { ui.terms.must == null }?.let { DealNote(it) }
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

private val WHOLE_DAY = DateTimeFormatter.ofPattern("EEEE", Locale.US)
private val WHOLE_DAY_AND_DATE = DateTimeFormatter.ofPattern("EEEE, MMMM d", Locale.US)

/** "Leaf cleanup, Saturday, 9 AM–noon": which task the instructions are for. */
internal fun aboutTask(
    title: String?,
    from: ZonedDateTime?,
    to: ZonedDateTime?,
): String? {
    val near = from != null && ChronoUnit.DAYS.between(LocalDate.now(from.zone), from.toLocalDate()) in 0..6
    val day = from?.format(if (near) WHOLE_DAY else WHOLE_DAY_AND_DATE)
    val hours = from?.let { start -> to?.takeIf { it > start }?.let { rangeWords(start, it) } ?: hourWords(start) }
    return listOfNotNull(title?.trim()?.ifEmpty { null }, day, hours).joinToString(", ").ifEmpty { null }
}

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
