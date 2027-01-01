@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.OfferFormDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.TimeOnlyPickerDialog
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealFooter
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.bid.otherClock
import app.pantopus.android.ui.screens.deals.bid.zoned
import app.pantopus.android.ui.screens.deals.handle.dayWords
import app.pantopus.android.ui.screens.deals.handle.hourWords
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.theme.PantopusColors
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZonedDateTime

private const val PAGE = "Your offer"
private const val MOST_WORDS = 500

/** A buyer's offer on an item: the form (30A, 30B) and, once it is filled in, the review (05A). */
@Composable
fun ItemOfferScreen(
    onBack: () -> Unit,
    /** Closes the form, with what the listing under it says. */
    onSent: (said: String) -> Unit,
    onAddHome: () -> Unit,
    viewModel: ItemOfferViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    LaunchedEffect(ui.sent) { ui.sent?.let(onSent) }
    BackHandler(enabled = ui.seen != null) { viewModel.edit() }
    val form = ui.form
    val seen = ui.seen
    when {
        ui.closed != null || form == null || ui.loading -> OfferWaiting(ui, onBack, viewModel::load)
        seen != null -> ReviewItemOffer(ui, form, seen, online, viewModel, onAddHome)
        else -> WriteItemOffer(ui, form, online, viewModel, onBack, onAddHome)
    }
}

@Composable
private fun OfferWaiting(
    ui: ItemOfferUi,
    onBack: () -> Unit,
    onRetry: () -> Unit,
) = CarePage(title = PAGE, onBack = onBack, modifier = Modifier.testTag("itemOffer.page")) {
    when {
        ui.closed != null ->
            DealGroup {
                DealCard(ui.closed, null, Modifier.testTag("itemOffer.closed"))
                CareButton("Back to the listing", onBack, Modifier.fillMaxWidth(), kind = CareButtonKind.Outlined)
            }
        ui.failed -> DealCouldntLoad(onRetry, busy = ui.loading)
        else -> CareRowsPlaceholder(rows = 5)
    }
}

@Composable
@Suppress("LongParameterList")
private fun WriteItemOffer(
    ui: ItemOfferUi,
    form: OfferFormDto,
    online: Boolean,
    viewModel: ItemOfferViewModel,
    onBack: () -> Unit,
    onAddHome: () -> Unit,
) {
    val draft = ui.draft
    CarePage(
        title = PAGE,
        onBack = onBack,
        modifier = Modifier.testTag("itemOffer.page"),
        footer = {
            DealFooter(
                primary =
                    DealAction(
                        "Review your offer",
                        viewModel::look,
                        enabled = online && ui.wrong == null && ui.isFree,
                        busy = ui.working,
                        tag = "itemOffer.look",
                    ),
                quiet = DealAction("Not now", onBack, tag = "itemOffer.notNow"),
                why = if (online) ui.wrong else DealWords.OFFLINE,
            )
        },
    ) {
        ui.changes?.let { WhatChanged(it) }
        OfferProblem(ui, onAddHome)
        DealHeading(form.title, Modifier.testTag("itemOffer.title"))
        ItemTermsFields(form, draft, viewModel::change, form.free, form.askingLine, anyTime = true, buyer = true, onAddHome = onAddHome)
        OpenUntil(form, draft, viewModel::change)
        PantopusTextField(
            label = "Add a note (optional)",
            value = draft.note,
            onValueChange = { viewModel.change(draft.copy(note = it.take(MOST_WORDS))) },
            minLines = 2,
            fieldTestTag = "itemOffer.note",
            namesTheField = true,
        )
    }
}

@Composable
private fun OfferProblem(
    ui: ItemOfferUi,
    onAddHome: () -> Unit,
) = ui.problem?.let { words ->
    DealCard(words, null, Modifier.testTag("itemOffer.problem"), tone = DealTone.Warn, live = true) {
        if (ui.needsHome) CareTextAction("Add your home", onAddHome)
    }
}

/** What they had read or chosen beside what the seller says now: nothing goes out over a change without a look at it. */
@Composable
private fun WhatChanged(changes: List<SeenChange>) =
    DealGroup(Modifier.testTag("itemOffer.changed")) {
        DealCard(
            "The listing changed. Look at it before you go on.",
            "Nothing was sent. Your price and note are still here.",
            tone = DealTone.Warn,
            live = true,
        )
        changes.forEach { change ->
            val before: (@Composable (Modifier) -> Unit)? =
                change.was?.let { was -> { place -> DealCard(if (change.chosen) "You chose" else "You read", was, place) } }
            val now: @Composable (
                Modifier,
            ) -> Unit = { place -> DealCard("The seller changed", change.now, place, tone = DealTone.Warn) }
            when {
                before == null -> now(Modifier)
                largestText ->
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        before(Modifier)
                        now(Modifier)
                    }
                else ->
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        before(Modifier.weight(1f))
                        now(Modifier.weight(1f))
                    }
            }
        }
    }

/** "Offer open until": as long as it can be, or a day and an hour before that. */
@Composable
private fun OpenUntil(
    form: OfferFormDto,
    draft: ItemTermsDraft,
    onChange: (ItemTermsDraft) -> Unit,
) = DealGroup {
    val now = ZonedDateTime.now(form.clock)
    val mostHours = form.expires?.mostHours ?: 0
    val longest = draft.longest(form, mostHours, now)
    val until = draft.until.zoned(form.clock)
    var open by remember { mutableStateOf(false) }
    var day by rememberSaveable { mutableStateOf<String?>(null) }
    Box {
        DealRowsCard(
            rows =
                listOf {
                    DealRow(
                        "Offer open until",
                        "${nearDay(until ?: longest)} · ${hourWords(until ?: longest)}",
                        Modifier.testTag("itemOffer.until"),
                        onClick = { open = true },
                    )
                },
        )
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = PantopusColors.appSurface) {
            UntilChoice("As long as it can be", "itemOffer.until.longest") {
                open = false
                onChange(draft.copy(until = null))
            }
            generateSequence(now.toLocalDate()) { it.plusDays(1) }.takeWhile { it <= longest.toLocalDate() }.forEach { one ->
                UntilChoice(
                    if (one == now.toLocalDate()) "Today, at …" else "${dayWords(one.atStartOfDay(form.clock))}, at …",
                    "itemOffer.until.$one",
                ) {
                    open = false
                    day = one.toString()
                }
            }
        }
    }
    draft.untilProblem(form, mostHours, now)?.let { DealProblem(it) } ?: form.expires?.line?.let { DealNote(it) }
    day?.let { on ->
        TimeOnlyPickerDialog(
            initial = LocalTime.NOON,
            onSelect = {
                onChange(draft.copy(until = LocalDate.parse(on).atTime(it).atZone(form.clock).toInstant().toString()))
                day = null
            },
            onDismiss = { day = null },
        )
    }
}

@Composable
private fun UntilChoice(
    label: String,
    tag: String,
    onClick: () -> Unit,
) = DropdownMenuItem(
    text = { Text(label, fontSize = 16.sp, color = PantopusColors.appText) },
    onClick = onClick,
    modifier = Modifier.testTag(tag),
)

/** The whole of it, in the server's words: this exactly is what the button sends. */
@Composable
@Suppress("LongParameterList")
private fun ReviewItemOffer(
    ui: ItemOfferUi,
    form: OfferFormDto,
    seen: SeenOffer,
    online: Boolean,
    viewModel: ItemOfferViewModel,
    onAddHome: () -> Unit,
) = CarePage(
    title = "Review your offer",
    onBack = viewModel::edit,
    modifier = Modifier.testTag("itemOffer.review"),
    footer = {
        DealFooter(
            primary =
                DealAction(
                    seen.review.button,
                    viewModel::send,
                    enabled = online && ui.isFree,
                    busy = ui.working,
                    tag = "itemOffer.send",
                ),
            quiet = DealAction("Change terms", viewModel::edit, enabled = !ui.working, tag = "itemOffer.edit"),
            why = DealWords.OFFLINE.takeIf { !online },
        )
    },
) {
    OfferProblem(ui, onAddHome)
    DealGroup {
        DealHeading(seen.review.title, Modifier.testTag("itemOffer.reviewTitle"))
        DealNote(listOfNotNull("${form.title}.", form.askingLine.takeIf { !form.free }).joinToString(" "))
    }
    DealRows(seen.review.rows, Modifier.testTag("itemOffer.rows"))
    form.clock.otherClock()?.let { DealNote("Times are where it is: $it.") }
    ui.draft.note.trim().takeIf { it.isNotEmpty() }?.let { DealCard("Your note", it) }
    seen.review.warnings.forEach { warning ->
        DealCard(
            warning.title ?: warning.line,
            warning.line.takeIf { warning.title != null },
            Modifier.testTag("itemOffer.warning.${warning.kind}"),
            tone = if (warning.kind == "hours") DealTone.Warn else DealTone.Info,
        )
    }
    seen.review.note?.let { DealNote(it, Modifier.testTag("itemOffer.agree")) }
}
