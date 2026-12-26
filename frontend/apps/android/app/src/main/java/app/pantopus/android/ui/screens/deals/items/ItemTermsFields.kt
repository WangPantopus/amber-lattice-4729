@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.deals.ItemChoices
import app.pantopus.android.data.api.models.deals.ItemHoursDto
import app.pantopus.android.data.api.models.deals.ItemTermsDto
import app.pantopus.android.data.api.models.deals.ItemWayDto
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.FutureDatePickerDialog
import app.pantopus.android.ui.components.TimeOnlyPickerDialog
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNumberRow
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSegments
import app.pantopus.android.ui.screens.deals.SumLine
import app.pantopus.android.ui.screens.deals.bid.cleanDollars
import app.pantopus.android.ui.screens.deals.bid.otherClock
import app.pantopus.android.ui.screens.deals.bid.rangeWords
import app.pantopus.android.ui.screens.deals.bid.zoned
import app.pantopus.android.ui.screens.deals.handle.hourWords
import app.pantopus.android.ui.screens.deals.talk.startingAt
import java.time.LocalDate
import java.time.LocalTime

/** Of the seller's next days, before "More days". */
private const val FIRST_DAYS = 3
private const val DAY = "day"
private const val FROM = "from"
private const val TO = "to"
private val NOON: LocalTime = LocalTime.NOON

/**
 * The fields of an offer on an item (drawing 30): its price, how it changes hands, when, and who loads. The same for an offer
 * that is sent and for one that is only discussed. A way that can't be chosen is gray, with the server's reason.
 */
@Composable
@Suppress("LongParameterList")
internal fun ItemTermsFields(
    choices: ItemChoices,
    draft: ItemTermsDraft,
    onChange: (ItemTermsDraft) -> Unit,
    free: Boolean,
    /** "They ask $450." */
    asking: String?,
    anyTime: Boolean,
    buyer: Boolean,
    /** A seller's: "You receive $344.25 after the card fee". */
    leaves: String? = null,
    /** Whether it can be brought to them hangs on where they live. */
    onAddHome: (() -> Unit)? = null,
) {
    if (!free) {
        DealGroup {
            DealRowsCard(
                rows =
                    listOf {
                        Column {
                            DealNumberRow(
                                "Price for the item",
                                draft.price,
                                { onChange(draft.copy(price = cleanDollars(it))) },
                                before = "$",
                                placeholder = "$",
                                decimal = true,
                                tag = "itemTerms.price",
                            )
                            leaves?.let { SumLine(it, settled = true, Modifier.testTag("itemTerms.sum")) }
                        }
                    },
            )
            asking?.let { DealNote(it) }
        }
    }
    DealGroup {
        DealLabel("How")
        choices.ways.forEach { way -> WayChoice(way, draft, onChange, buyer, onAddHome) }
        if (draft.way == ItemTermsDto.DELIVERY) {
            DealNote("You settle where to bring it in Messages, after a yes. No address goes into an offer.")
        }
    }
    WhenFields(choices, draft, onChange, anyTime && draft.way == ItemTermsDto.PICKUP, buyer)
    val loading = choices.loading?.choices.orEmpty()
    if (draft.way == ItemTermsDto.PICKUP && loading.isNotEmpty()) {
        DealGroup {
            DealLabel("Who loads it?")
            DealSegments(loading.map { it.value to it.label }, draft.loading, { onChange(draft.copy(loading = it)) }, "itemTerms.loading")
        }
    }
}

@Composable
private fun WayChoice(
    way: ItemWayDto,
    draft: ItemTermsDraft,
    onChange: (ItemTermsDraft) -> Unit,
    buyer: Boolean,
    onAddHome: (() -> Unit)?,
) {
    val onTop = "Comes on top of ${if (buyer) "your price" else "the price of the item"}."
    // Another way has other hours.
    DealChoice(
        way.label,
        if (way.enabled) onTop.takeIf { way.priceCents > 0 } else way.why,
        chosen = way.enabled && draft.way == way.handoff,
        onChoose = { if (draft.way != way.handoff) onChange(draft.copy(way = way.handoff, pick = null)) },
        modifier = Modifier.testTag("itemTerms.way.${way.handoff}"),
        enabled = way.enabled,
    )
    if (!way.enabled && onAddHome != null && way.why?.startsWith("Add your home") == true) {
        CareTextAction("Add your home", onAddHome, Modifier.testTag("itemTerms.addHome"))
    }
}

/** One of the seller's next days, or another day and time; from when until when under it. */
@Composable
@Suppress("LongParameterList")
internal fun WhenFields(
    choices: ItemChoices,
    draft: ItemTermsDraft,
    onChange: (ItemTermsDraft) -> Unit,
    anyTime: Boolean,
    buyer: Boolean,
    /** No later day can be chosen. */
    last: LocalDate? = null,
) = DealGroup {
    val hours = choices.way(draft.way)?.hours.orEmpty()
    val chosen = hours.indexOfFirst { it.startsAt == draft.pick }
    var all by rememberSaveable { mutableStateOf(false) }
    val shown = if (all || chosen >= FIRST_DAYS) hours else hours.take(FIRST_DAYS)
    DealLabel("When")
    shown.forEachIndexed { index, one ->
        DealChoice(
            one.label,
            null,
            chosen = one.startsAt == draft.pick,
            onChoose = { onChange(draft.taking(one, choices.clock)) },
            modifier = Modifier.testTag("itemTerms.hours.$index"),
        )
    }
    if (hours.size > shown.size) CareTextAction("More days", { all = true }, Modifier.testTag("itemTerms.moreDays"))
    DealChoice(
        if (hours.isEmpty()) "A day and a time" else "Another day or time",
        when {
            hours.isNotEmpty() -> null
            buyer -> "They haven’t said when. Suggest a time."
            else -> "Suggest a time."
        },
        chosen = draft.pick == ItemTermsDraft.OTHER,
        onChoose = { onChange(draft.copy(pick = ItemTermsDraft.OTHER)) },
        modifier = Modifier.testTag("itemTerms.other"),
    )
    if (anyTime) {
        DealChoice(
            "Any time",
            "You settle the hour later, in Messages.",
            chosen = draft.pick == ItemTermsDraft.ANY,
            onChoose = { onChange(draft.copy(pick = ItemTermsDraft.ANY)) },
            modifier = Modifier.testTag("itemTerms.any"),
        )
    }
    if (draft.pick != null && draft.pick != ItemTermsDraft.ANY) TimeRows(choices, draft, onChange, hours.getOrNull(chosen), buyer, last)
    choices.clock.otherClock()?.let { DealNote("Times are where it is: $it.") }
}

/** From when until when: also outside the seller's own hours, and then it says so. */
@Composable
@Suppress("LongParameterList")
private fun TimeRows(
    choices: ItemChoices,
    draft: ItemTermsDraft,
    onChange: (ItemTermsDraft) -> Unit,
    theirs: ItemHoursDto?,
    buyer: Boolean,
    last: LocalDate?,
) {
    var picking by rememberSaveable { mutableStateOf<String?>(null) }
    val time = draft.time
    DealRowsCard(
        rows =
            buildList<@Composable () -> Unit> {
                if (theirs == null) {
                    add {
                        DealRow(
                            "Day",
                            time.day?.let { nearDay(it.atTime(NOON).atZone(choices.clock)) } ?: "Choose",
                            Modifier.testTag("itemTerms.day"),
                            onClick = { picking = DAY },
                        )
                    }
                }
                add { DealRow("From", time.from.words(choices), Modifier.testTag("itemTerms.from"), onClick = { picking = FROM }) }
                add { DealRow("To", time.to.words(choices), Modifier.testTag("itemTerms.to"), onClick = { picking = TO }) }
            },
    )
    val opens = theirs?.startsAt.zoned(choices.clock)
    val closes = theirs?.endsAt.zoned(choices.clock)
    if (opens != null && closes != null) {
        val outside = draft.start(choices)?.isBefore(opens) == true || draft.end(choices)?.isAfter(closes) == true
        val hours = "${if (buyer) "their" else "your"} hours: ${rangeWords(opens, closes)}."
        if (outside) DealProblem("That’s outside $hours") else DealNote(hours.replaceFirstChar { it.uppercase() })
    }
    when (picking) {
        DAY ->
            FutureDatePickerDialog(
                initial = time.day,
                onSelect = {
                    onChange(draft.copy(time = time.copy(day = it)))
                    picking = null
                },
                onDismiss = { picking = null },
                latest = last,
                confirmLabel = "Done",
            )
        FROM, TO ->
            TimeOnlyPickerDialog(
                initial = (if (picking == FROM) time.from else time.to) ?: NOON,
                onSelect = {
                    onChange(draft.copy(time = if (picking == FROM) time.startingAt(it, null) else time.copy(to = it)))
                    picking = null
                },
                onDismiss = { picking = null },
            )
    }
}

private fun LocalTime?.words(choices: ItemChoices): String =
    this?.let { hourWords(LocalDate.now().atTime(it).atZone(choices.clock)) } ?: "Choose"
