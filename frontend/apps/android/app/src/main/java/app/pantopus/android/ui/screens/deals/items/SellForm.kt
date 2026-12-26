@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.deals.AutomaticYesDto
import app.pantopus.android.data.api.models.deals.DealLevelDto
import app.pantopus.android.data.api.models.deals.ItemPreviewResponse
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.FutureDateTimePickerDialogs
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealLevels
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNumberRow
import app.pantopus.android.ui.screens.deals.DealPermission
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealSegments
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.ReadingOf
import app.pantopus.android.ui.screens.deals.bid.cleanDollars
import app.pantopus.android.ui.screens.deals.bid.zoned
import app.pantopus.android.ui.screens.deals.handle.untilWords
import java.time.ZoneId

/** What stands on "Sell with Pantopus" (04A): the terms as they are typed, and as the server reads them. */
data class SellForm(
    val title: String = "",
    val draft: SellDraft = SellDraft(),
    val reading: ReadingOf<ItemPreviewResponse> = ReadingOf(),
    /** They tried to go on: now also what is missing is said. */
    val tried: Boolean = false,
) {
    val read: ItemPreviewResponse? get() = reading.read
    val zone: ZoneId get() = read?.terms?.zone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()

    /** What was read is exactly what is on the screen, and nothing of it is wrong. */
    val isReady: Boolean
        get() = reading.settled && read?.problems?.isEmpty() == true && draft.isReadable && draft.autoProblem == null

    /** What is missing is said once they tried to go on; what doesn't fit, at once. */
    fun problem(field: String): String? {
        val typed =
            when (field) {
                AIM -> draft.aim.isNotBlank()
                AUTO -> draft.autoFrom.isNotBlank()
                else -> true
            }
        return read?.problems?.firstOrNull { it.field == field }?.line?.takeIf { tried || typed }
    }

    /** After a tap on the button: the first thing in the way, over it. */
    val missing: String?
        get() = if (tried && reading.settled) read?.problems?.firstOrNull()?.line ?: draft.autoProblem else null

    override fun toString(): String = "SellForm"

    companion object {
        const val AIM = "target_cents"
        const val AUTO = "auto"
        private val OWN_ROWS = setOf("min_net_cents", "by", "until", AIM, "last_cents", AUTO)

        internal fun isElsewhere(field: String?): Boolean = field !in OWN_ROWS
    }
}

/**
 * The least after fees, until when, who loads and what counts most; with "Negotiate for me" also what to come down to, and where
 * the server offers it one automatic yes (drawing 35). The whole permission stands above the button.
 */
@Composable
internal fun SellFields(
    form: SellForm,
    /** "Good condition", when the listing was filled in from photos. */
    photos: String?,
    /** "I’ll start now." */
    starts: String,
    onChange: (SellDraft) -> Unit,
    onReadAgain: () -> Unit,
) {
    val (draft, read) = (form.draft to form.read)
    DealGroup {
        DealHeading(form.title.ifBlank { "Your item" }, Modifier.testTag("sell.title"))
        photos?.let { DealCard("From your photos", "$it. Check the details before posting.") }
        read?.let { DealRows(it.summary.filter { row -> row.label in PUBLIC }, Modifier.testTag("sell.public")) }
    }
    OwnTerms(form, onChange)
    DealGroup {
        DealLabel("Selling strategy")
        DealSegments(STRATEGIES, draft.strategy, { onChange(draft.copy(strategy = it)) }, "sell.strategy")
        read?.strategies?.firstOrNull { it.id == draft.strategy }?.line?.let { DealNote(it) }
    }
    val canNegotiate = read?.levels.orEmpty().any { it.id == DealLevelDto.NEGOTIATE && it.offered }
    if (canNegotiate || draft.negotiates) {
        DealGroup {
            DealLabel("What can I do for you?")
            DealLevels(
                read?.levels.orEmpty(),
                if (draft.negotiates) DealLevelDto.NEGOTIATE else DealLevelDto.ASSIST,
                { onChange(draft.copy(negotiates = it == DealLevelDto.NEGOTIATE)) },
                "sell.level",
            )
        }
    }
    if (draft.negotiates) ComeDown(form, onChange)
    read?.automatic?.takeIf { it.offered }?.let { SayYes(it, form, onChange) }
    Permission(form, starts, onReadAgain)
}

private val PUBLIC = setOf("Who can see it", "Asking price")
private val STRATEGIES = listOf(SellDraft.FAST to "Sell fast", SellDraft.BALANCED to "Balanced", SellDraft.TOP to "Top price")

/** What is only the seller's: the least, the day, who loads, and until when to compare. */
@Composable
private fun OwnTerms(
    form: SellForm,
    onChange: (SellDraft) -> Unit,
) = DealGroup {
    val draft = form.draft
    DealRowsCard(
        rows =
            listOf(
                {
                    DealNumberRow(
                        "Minimum after fees",
                        draft.min,
                        { onChange(draft.copy(min = cleanDollars(it))) },
                        before = "$",
                        decimal = true,
                        problem = draft.minProblem ?: form.problem("min_net_cents"),
                        tag = "sell.min",
                    )
                },
                {
                    DayAndHourRow("Collect by", draft.by, form.zone, "No day", "sell.by", form.problem("by")) {
                        onChange(draft.copy(by = it))
                    }
                },
                {
                    DayAndHourRow(
                        "Compare until",
                        draft.until ?: form.read?.terms?.until,
                        form.zone,
                        "Choose",
                        "sell.until",
                        form.problem("until"),
                        canClear = draft.until != null,
                    ) { onChange(draft.copy(until = it)) }
                },
            ),
    )
    val gross = form.read?.grossCents?.let { " It means ${inDollars(it)} or more for the item, paid by card." }.orEmpty()
    DealNote("Your minimum stays private.$gross", Modifier.testTag("sell.private"))
    DealLabel("Loading")
    DealSegments(
        listOf("buyer" to "Buyer handles it", "seller" to "I help", null to "Leave open"),
        draft.loading,
        { onChange(draft.copy(loading = it)) },
        "sell.loading",
    )
}

/** A day and an hour, on the clock where the item is; with a way to take it out again. */
@Composable
@Suppress("LongParameterList")
internal fun DayAndHourRow(
    label: String,
    at: String?,
    zone: ZoneId,
    none: String,
    tag: String,
    problem: String?,
    canClear: Boolean = at != null,
    onPick: (String?) -> Unit,
) {
    var picking by rememberSaveable { mutableStateOf(false) }
    androidx.compose.foundation.layout.Column {
        DealRow(label, untilWords(at, zone) ?: none, Modifier.testTag(tag), onClick = { picking = true })
        if (canClear) CareTextAction("Clear", { onPick(null) }, Modifier.testTag("$tag.clear"))
        problem?.let { DealProblem(it, Modifier.testTag("$tag.problem")) }
    }
    if (picking) {
        FutureDateTimePickerDialogs(
            initial = at.zoned(zone)?.toLocalDateTime(),
            onPicked = {
                onPick(it.atZone(zone).toInstant().toString())
                picking = false
            },
            onDismiss = { picking = false },
        )
    }
}

@Composable
private fun ComeDown(
    form: SellForm,
    onChange: (SellDraft) -> Unit,
) = DealGroup {
    val draft = form.draft
    DealLabel("How I negotiate")
    DealRowsCard(
        rows =
            listOf(
                {
                    DealNumberRow(
                        "Come down to first",
                        draft.aim,
                        { onChange(draft.copy(aim = cleanDollars(it))) },
                        before = "$",
                        placeholder = "$",
                        decimal = true,
                        problem = draft.aimProblem ?: form.problem(SellForm.AIM),
                        tag = "sell.aim",
                    )
                },
                {
                    DealNumberRow(
                        "Last offer",
                        draft.last,
                        { onChange(draft.copy(last = cleanDollars(it))) },
                        before = "$",
                        decimal = true,
                        problem = draft.lastProblem ?: form.problem("last_cents"),
                        tag = "sell.last",
                    )
                },
            ),
    )
    DealNote("The first is my first offer to a buyer, for the item. The second is my last one, and can stay empty.")
}

/** One automatic yes, on a switch of its own: off each time a new permission is given. */
@Composable
private fun SayYes(
    offered: AutomaticYesDto,
    form: SellForm,
    onChange: (SellDraft) -> Unit,
) = DealGroup {
    val draft = form.draft
    DealLabel("Say yes for me")
    OnOffCard(
        offered.title,
        offered.line,
        draft.auto,
        { onChange(draft.copy(auto = it)) },
        "sell.auto",
        rows = {
            DealNumberRow(
                "For the item, at least",
                draft.autoFrom,
                { onChange(draft.copy(autoFrom = cleanDollars(it))) },
                before = "$",
                placeholder = "$",
                decimal = true,
                problem = draft.autoProblem.takeIf { form.tried || draft.autoFrom.isNotBlank() } ?: form.problem(SellForm.AUTO),
                tag = "sell.autoFrom",
            )
        },
        keepsLine = true,
    ) {}
}

@Composable
private fun Permission(
    form: SellForm,
    starts: String,
    onReadAgain: () -> Unit,
) {
    val read = form.read
    when {
        read != null ->
            DealPermission(
                read,
                form.reading.settled,
                "What buyers see",
            ) { line -> read.terms.auto != null && line.startsWith("Accept ") }
        form.reading.failed != null ->
            DealCard(form.reading.failed, null, Modifier.testTag("sell.unread"), tone = DealTone.Warn, live = true) {
                CareTextAction(DealWords.TRY_AGAIN, onReadAgain)
            }
        else -> DealNote(if (form.draft.isReadable) "Reading them back…" else "Check the amounts above first.")
    }
    DealCard(
        if (read?.terms?.auto != null) "I accept only what you allowed." else "You accept.",
        listOfNotNull(starts, read?.endsLine).joinToString(" "),
        Modifier.testTag("sell.lastWord"),
        tone = DealTone.Info,
    )
    DealNote(DealWords.PROMISE)
    read?.problems.orEmpty().filter { SellForm.isElsewhere(it.field) }.forEach { DealSaid(it.line) }
}
