@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.deals.DealLevelDto
import app.pantopus.android.data.api.models.deals.ItemPreviewResponse
import app.pantopus.android.data.api.models.deals.SuggestionActionDto
import app.pantopus.android.ui.screens.deals.AdjustRow
import app.pantopus.android.ui.screens.deals.ChoiceRow
import app.pantopus.android.ui.screens.deals.DayAndHourRow
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealSegments
import app.pantopus.android.ui.screens.deals.DollarsRow
import app.pantopus.android.ui.screens.deals.FirstOfferRow
import app.pantopus.android.ui.screens.deals.LevelChoices
import app.pantopus.android.ui.screens.deals.ReadingOf
import app.pantopus.android.ui.screens.deals.SumLine
import app.pantopus.android.ui.screens.deals.ThingPhoto
import app.pantopus.android.ui.screens.deals.WhatYouAllow
import app.pantopus.android.ui.screens.deals.WhatYouGet
import app.pantopus.android.ui.screens.deals.from
import app.pantopus.android.ui.screens.deals.learning.SuggestionHere
import app.pantopus.android.ui.screens.deals.learning.UsedHere
import app.pantopus.android.ui.screens.deals.learning.answeredWords
import app.pantopus.android.ui.screens.deals.learning.learningIsOn
import app.pantopus.android.ui.screens.deals.rememberAsksFirst
import app.pantopus.android.ui.screens.deals.way
import java.time.ZoneId

/** What stands on "Sell with Pantopus" (04A, 78B): the terms as they are typed, and as the server reads them. */
data class SellForm(
    val title: String = "",
    /** Its first photo: an address, or what was just taken. */
    val photo: Any? = null,
    val isPrivate: Boolean = false,
    val draft: SellDraft = SellDraft(),
    val reading: ReadingOf<ItemPreviewResponse> = ReadingOf(),
    /** They tried to go on: now also what is missing is said. */
    val tries: Int = 0,
    /** The fields that still have what they said in the chat. */
    val said: List<String> = emptyList(),
) {
    val tried: Boolean get() = tries > 0
    val read: ItemPreviewResponse? get() = reading.read

    /** For a private match only what is offered: its offers are answered by hand, and no gray row says otherwise (review, 2.5). */
    val levels: List<DealLevelDto>
        get() = reading.understood?.levels.orEmpty().filter { it.offered || !isPrivate }
    val zone: ZoneId get() = reading.understood?.terms?.zone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()

    /** What was read is exactly what is on the screen, and nothing of it is wrong. */
    val isReady: Boolean get() = reading.settled && read?.problems?.isEmpty() == true && draft.isReadable

    private fun line(field: String): String? = read?.problems?.firstOrNull { it.field == field }?.line

    /** What is missing is said once they tried to go on; what doesn't fit, at once. */
    fun problem(field: String): String? {
        val typed =
            when (field) {
                AIM -> draft.aim.typed.isNotBlank()
                AUTO -> draft.autoFrom.isNotBlank()
                else -> true
            }
        return line(field)?.takeIf { tried || typed }
    }

    /** What the server asks for before anything was typed: a help, not a mistake. */
    fun help(field: String): String? = line(field).takeIf { problem(field) == null }

    /** After a tap on the button: the first thing in the way, over it. */
    val missing: String?
        get() = if (tried && reading.settled) read?.problems?.firstOrNull()?.line else null

    override fun toString(): String = "SellForm"

    companion object {
        const val AIM = "target_cents"
        const val MIN = "min_net_cents"
        const val BY = "by"
        const val AUTO = "auto"
        const val LAST = "last_cents"
        const val UNTIL = "until"
        private val OWN_ROWS = setOf("min_net_cents", "by", UNTIL, AIM, LAST, AUTO)

        internal fun isElsewhere(field: String?): Boolean = field !in OWN_ROWS
    }
}

/**
 * The short sheet of a seller: the item, how much Pantopus does, a few rules, the rest on one row, what they get and the whole
 * permission. The button that gives it comes after all of this.
 */
@Composable
internal fun SellFields(
    form: SellForm,
    /** "I’ll start now." */
    starts: String,
    onChange: (SellDraft) -> Unit,
    onReadAgain: () -> Unit,
    /** What a preference filled in and what may be remembered (`deal_learning`); null where there is no way to a preference. */
    learning: (@Composable () -> Unit)? = null,
    /** What is saved now, after it was changed elsewhere; null where nothing runs yet. */
    onReload: (() -> Unit)? = null,
) {
    val (draft, read) = (form.draft to form.read)
    val settled = form.reading.settled
    val asksFirst = rememberAsksFirst(settled, draft.level == DealLevelDto.NEGOTIATE, read?.suggested?.get(SellForm.AIM))
    SellGoal(form)
    LevelChoices(form.levels, draft.level, { onChange(draft.at(it)) }, "sell.level")
    SellRules(form, asksFirst, onChange)
    val wrong =
        listOf(draft.lastProblem, form.problem(SellForm.LAST), form.problem(SellForm.UNTIL)).any { it != null } ||
            (!asksFirst && (draft.aimProblem ?: form.problem(SellForm.AIM).takeIf { settled }) != null)
    if (form.isPrivate) {
        // Nothing is negotiated there, and nobody brings or loads it.
        AdjustRow(read?.adjustLine ?: "Until when", wrong, "sell.adjust", "Adjust preferences", tries = form.tries) {
            SellAdjust(form, asksFirst, onChange)
        }
    } else {
        AdjustRow(read?.adjustLine, wrong, "sell.adjust", tries = form.tries) { SellAdjust(form, asksFirst, onChange) }
    }
    learning?.invoke()
    WhatYouGet(read?.get.orEmpty(), settled)
    when {
        read != null ->
            WhatYouAllow(read, settled, listOfNotNull(starts, read.endsLine).joinToString(" ")) { line ->
                read.terms.auto != null && line.startsWith("Accept ")
            }
        form.reading.failed != null ->
            DealSaid(form.reading.failed, Modifier.testTag("sell.unread"), form.reading.way(onReadAgain, null, onReload))
        else -> DealNote(if (draft.isReadable) "Reading them back…" else "Check the amounts above first.")
    }
    read?.problems.orEmpty().filter { SellForm.isElsewhere(it.field) }.forEach { DealSaid(it.line) }
}

private const val LOADING = "loading"

/** Who loads, where a preference decides it (68), and the suggestion to remember it (67B). */
@Composable
internal fun SellLearning(
    form: SellForm,
    onPreference: ((memoryId: String) -> Unit)?,
    onChange: (SellDraft) -> Unit,
    onReadAgain: () -> Unit,
) {
    if (!learningIsOn()) return
    val read = form.read
    UsedHere(read?.uses.orEmpty(), LOADING, onPreference)
    // What became of it stays in its place while the terms are read again without it.
    var answered by remember { mutableStateOf<String?>(null) }
    SuggestionHere(
        read?.suggestion,
        answered,
        onAnswered = { suggestion, answer ->
            answered = answeredWords(answer)
            val who = suggestion.id.substringAfterLast(':')
            if (answer == SuggestionActionDto.ONCE && who in setOf("buyer", "seller")) {
                onChange(form.draft.copy(loading = who, loadingSaid = true, learned = SellDraft.NONE))
            } else {
                onReadAgain()
            }
        },
        onStale = onReadAgain,
    )
}

/** The item in one line: its photo, what it is called and what they ask. */
@Composable
private fun SellGoal(form: SellForm) =
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        ThingPhoto(form.photo, Modifier.size(64.dp).clip(RoundedCornerShape(12.dp)))
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            DealHeading(form.title.ifBlank { "Your item" }, Modifier.testTag("sell.title"))
            form.reading.understood?.let { read ->
                read.terms.askCents?.let { DealNote("You ask ${inDollars(it)}") }
                read.sums["ask"]?.line?.let { DealNote(it, Modifier.testTag("sell.askSum")) }
            }
        }
    }

private val STRATEGIES = listOf(SellDraft.FAST to "Sell fast", SellDraft.BALANCED to "Balanced", SellDraft.TOP to "Top price")

/** "Your rules": the least with its sum, from what it may accept, by when, and what counts most. */
@Composable
private fun SellRules(
    form: SellForm,
    asksFirst: Boolean,
    onChange: (SellDraft) -> Unit,
) = DealGroup {
    val (draft, read) = (form.draft to form.read)
    DealLabel("Your rules")
    DealRowsCard(
        rows =
            buildList<@Composable () -> Unit> {
                add { LeastRow(form, onChange) }
                if (draft.handles) {
                    add {
                        Column {
                            DollarsRow(
                                "Accept from",
                                draft.autoFrom,
                                draft.autoProblem ?: form.problem(SellForm.AUTO),
                                "sell.autoFrom",
                                note = form.help(SellForm.AUTO),
                                placeholder = "$",
                            ) { onChange(draft.copy(autoFrom = it)) }
                            SumUnder(form, "from", draft.autoFrom, "sell.autoFrom.sum")
                        }
                    }
                }
                if (asksFirst) add { SellFirst(form, onChange) }
                add {
                    DayAndHourRow(
                        "Collect by",
                        draft.by,
                        form.zone,
                        "No day",
                        "sell.by",
                        form.problem(SellForm.BY),
                        from = form.said.from(SellForm.BY),
                    ) {
                        onChange(draft.copy(by = it))
                    }
                }
                add {
                    ChoiceRow(
                        "What matters most",
                        STRATEGIES,
                        draft.strategy,
                        "sell.strategy",
                        lines = read?.strategies.orEmpty().associate { it.id to it.line },
                    ) { onChange(draft.copy(strategy = it)) }
                }
            },
    )
}

/** What a typed amount leaves them, or takes, right under it: the server's sum, pale while it is about the amount before. */
@Composable
private fun SumUnder(
    form: SellForm,
    of: String,
    typed: String,
    tag: String,
) {
    val sum = form.read?.sums?.get(of)
    if (typed.isNotBlank() && sum != null && sum.line.isNotBlank()) {
        SumLine(sum.line, form.reading.settled, Modifier.testTag(tag))
    }
}

/** The least after fees, and right under it what that means before them. */
@Composable
private fun LeastRow(
    form: SellForm,
    onChange: (SellDraft) -> Unit,
) = Column {
    val draft = form.draft
    DollarsRow(
        "Minimum after fees",
        draft.min,
        draft.minProblem ?: form.problem(SellForm.MIN),
        "sell.min",
        from = form.said.from(SellForm.MIN),
    ) { onChange(draft.copy(min = it)) }
    SumUnder(form, "least", draft.min, "sell.gross")
}

@Composable
private fun SellFirst(
    form: SellForm,
    onChange: (SellDraft) -> Unit,
) = Column {
    FirstOfferRow(form.draft.aim, form.draft.aimProblem ?: form.problem(SellForm.AIM), "sell.aim", form.draft.handles) {
        onChange(form.draft.copy(aim = it))
    }
    SumUnder(form, "target", form.draft.aim.typed, "sell.aim.sum")
}

/** What can stay closed: who loads, the offers of its own, and until when to compare. */
@Composable
private fun SellAdjust(
    form: SellForm,
    asksFirst: Boolean,
    onChange: (SellDraft) -> Unit,
) {
    val draft = form.draft
    DealRowsCard(
        rows =
            buildList<@Composable () -> Unit> {
                if (draft.negotiates) {
                    if (!asksFirst) add { SellFirst(form, onChange) }
                    add {
                        Column {
                            DollarsRow(
                                "Last offer",
                                draft.last,
                                draft.lastProblem ?: form.problem(SellForm.LAST),
                                "sell.last",
                                note = "It can stay empty.".takeIf { draft.last.isBlank() },
                            ) { onChange(draft.copy(last = it)) }
                            SumUnder(form, "last", draft.last, "sell.last.sum")
                        }
                    }
                }
                add {
                    DayAndHourRow(
                        "Compare until",
                        draft.until ?: form.reading.understood?.terms?.until,
                        form.zone,
                        "Choose",
                        "sell.until",
                        form.problem(SellForm.UNTIL),
                        canClear = draft.until != null,
                    ) { onChange(draft.copy(until = it)) }
                }
            },
    )
    if (form.isPrivate) return
    DealLabel("Loading")
    // Who loads can be a part of the listing itself: then it isn't open, and the terms follow it. A preference is no such thing.
    val understood = form.reading.understood
    val remembered = understood?.uses.orEmpty().any { it.field == LOADING }
    val said = understood?.terms?.loading
    val choices = listOf<Pair<String?, String>>("buyer" to "Buyer handles it", "seller" to "I help")
    DealSegments(
        if (draft.loading == null && said != null && !remembered) choices else choices + (null to "Leave open"),
        if (draft.loadingSaid && remembered) draft.loading else draft.loading ?: said,
        { onChange(draft.copy(loading = it, loadingSaid = true, learned = SellDraft.NONE)) },
        "sell.loading",
    )
}
