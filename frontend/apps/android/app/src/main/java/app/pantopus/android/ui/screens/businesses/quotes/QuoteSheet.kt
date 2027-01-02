@file:Suppress("MagicNumber", "LongMethod", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.quotes

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.FutureDatePickerDialog
import app.pantopus.android.ui.components.FutureDateTimePickerDialogs
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PantopusFieldState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.businesses.money.PayoutsFirst
import app.pantopus.android.ui.screens.businesses.money.SenderFeeLines
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * The quote sheet's body (Wave C): what it's for, the price and Send; a deposit, a time, a note and the rest one tap
 * away each. The host draws it inside a `ModalBottomSheet` with `Modifier.sheetKeyboardRules()`.
 */
@Composable
internal fun QuoteSheet(
    viewModel: QuoteSheetViewModel,
    /** Sales tax is offered where the invoice sheet offers it. */
    taxOffered: Boolean,
    canOpenPayouts: Boolean,
    onOpenPayouts: () -> Unit,
    onSent: () -> Unit,
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val loadError = ui.loadError
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .imePadding()
                .navigationBarsPadding()
                .padding(horizontal = Spacing.s4)
                .padding(bottom = Spacing.s5)
                .testTag("quoteSheet"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        QuoteSheetTitle(title = if (ui.changing) "Change quote" else "New quote", subtitle = ui.customerName)
        when {
            ui.loading -> repeat(3) { Shimmer(width = 320.dp, height = 56.dp, cornerRadius = Radii.md, modifier = Modifier.fillMaxWidth()) }
            loadError != null -> {
                Text(text = loadError, color = PantopusColors.appTextSecondary, fontSize = 14.sp)
                GhostButton(title = "Try again", onClick = viewModel::retryLoad)
            }
            else -> QuoteForm(viewModel, ui, taxOffered, canOpenPayouts, onOpenPayouts, onSent)
        }
    }
}

@Composable
internal fun QuoteSheetTitle(
    title: String,
    subtitle: String,
) {
    Column {
        Text(
            text = title,
            color = PantopusColors.appText,
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.semantics { heading() },
        )
        if (subtitle.isNotBlank()) Text(text = "For $subtitle", color = PantopusColors.appTextSecondary, fontSize = 13.sp)
    }
}

@Composable
private fun QuoteForm(
    viewModel: QuoteSheetViewModel,
    ui: QuoteSheetUi,
    taxOffered: Boolean,
    canOpenPayouts: Boolean,
    onOpenPayouts: () -> Unit,
    onSent: () -> Unit,
) {
    val draft = ui.draft
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s4)) {
        draft.lines.forEach { line ->
            QuoteLineFields(
                line = line,
                onDescription = { viewModel.setDescription(line.key, it) },
                onAmount = { viewModel.setAmount(line.key, it) },
                onRemove = { viewModel.removeLine(line.key) }.takeIf { draft.lines.size > 1 },
            )
        }
        if (QuoteExtra.Deposit in draft.shown) DepositField(viewModel, ui)
        if (QuoteExtra.When in draft.shown) {
            ui.asked?.whenText?.let { Text("They asked for: $it", color = PantopusColors.appTextSecondary, fontSize = 14.sp) }
            WhenField(viewModel, draft, ui.timeZone)
        }
        draft.visits?.let { VisitFields(it, viewModel::setVisits) }
        if (QuoteExtra.Note in draft.shown) NoteField(viewModel, draft)
        if (QuoteExtra.GoodUntil in draft.shown) GoodUntilField(viewModel, draft)
        if (QuoteExtra.Tax in draft.shown) TaxField(viewModel, draft)
        ExtraChips(viewModel, draft, taxOffered)
        if (draft.visits != null) VisitPreview(draft.customerNote)
        SenderFeeLines(quote = ui.money, tagPrefix = "quoteSheet")
        if (ui.needsPayouts) PayoutsFirst(canOpenPayouts = canOpenPayouts, onOpenPayouts = onOpenPayouts)
        ui.error?.let { QuoteSheetError(it, "quoteSheet.error") }
        PrimaryButton(
            title = if (ui.changing) "Send new quote" else "Send quote",
            onClick = { viewModel.send(onSent) },
            isLoading = ui.sending,
            isEnabled = !ui.needsPayouts,
            modifier = Modifier.fillMaxWidth().testTag("quoteSheet.send"),
        )
    }
}

@Composable
internal fun QuoteSheetError(
    message: String,
    tag: String,
) {
    Text(
        text = message,
        color = PantopusColors.error,
        fontSize = 13.sp,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag(tag),
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ExtraChips(
    viewModel: QuoteSheetViewModel,
    draft: QuoteDraft,
    taxOffered: Boolean,
) {
    var pickingTime by remember { mutableStateOf(false) }
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        if (draft.lines.size < MAX_LINES) QuoteAddChip("Add a line", "quoteSheet.addLine", viewModel::addLine)
        if (draft.visits == null && !draft.note.contains(QuoteVisitTerms.FIRST_VISIT)) {
            QuoteAddChip("Visit terms", "quoteSheet.visits") { viewModel.setVisits(QuoteVisitTerms()) }
        }
        EXTRAS.filter { (extra, _, _) -> extra !in draft.shown && (extra != QuoteExtra.Tax || taxOffered) }.forEach { (extra, label, tag) ->
            // When has nothing to show until a time is picked, so it opens the picker.
            QuoteAddChip(label, tag) { if (extra == QuoteExtra.When) pickingTime = true else viewModel.show(extra) }
        }
    }
    if (pickingTime) {
        FutureDateTimePickerDialogs(
            initial = null,
            onPicked = {
                pickingTime = false
                viewModel.setStart(it)
            },
            onDismiss = { pickingTime = false },
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DepositField(
    viewModel: QuoteSheetViewModel,
    ui: QuoteSheetUi,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        QuoteExtraField(removeLabel = "Remove the deposit", onRemove = { viewModel.hide(QuoteExtra.Deposit) }) { fill ->
            PantopusTextField(
                label = "Deposit, paid when they accept",
                value = ui.draft.deposit,
                onValueChange = viewModel::setDeposit,
                placeholder = "$0.00",
                state = ui.depositError?.let { PantopusFieldState.Error(it) } ?: PantopusFieldState.Default,
                modifier = fill,
                fieldTestTag = "quoteSheet.deposit.field",
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
            )
        }
        val typed = MoneyText.centsFromDollars(ui.draft.deposit.trim())
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            ui.depositChoices.forEach { choice ->
                val cents = choice.cents ?: return@forEach
                val words = listOfNotNull(choice.label, choice.text).joinToString(" · ")
                QuoteChoiceChip(words, typed == cents, "quoteSheet.deposit.$cents") { viewModel.chooseDeposit(cents) }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun WhenField(
    viewModel: QuoteSheetViewModel,
    draft: QuoteDraft,
    timeZone: String?,
) {
    var picking by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        QuoteExtraField(removeLabel = "Remove the time", onRemove = { viewModel.hide(QuoteExtra.When) }) { fill ->
            QuotePickerBox(
                label = "When",
                value = draft.startAt?.format(WHEN_FORMAT),
                placeholder = "Choose a day and time",
                tag = "quoteSheet.when.field",
                modifier = fill,
            ) { picking = true }
        }
        if (zoneOf(timeZone) != ZoneId.systemDefault()) {
            Text(text = "The time where the business is.", color = PantopusColors.appTextSecondary, fontSize = 12.sp)
        }
        Text(text = "How long (optional)", color = PantopusColors.appTextSecondary, fontSize = 12.sp)
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            // A quote being changed may be for a length that isn't one of these.
            val lengths = (DURATIONS + listOfNotNull(draft.durationMin)).distinct().sorted()
            lengths.forEach { minutes ->
                val chosen = draft.durationMin == minutes
                QuoteChoiceChip(durationWords(minutes), chosen, "quoteSheet.duration.$minutes") {
                    viewModel.setDuration(minutes.takeUnless { chosen })
                }
            }
        }
    }
    if (picking) {
        FutureDateTimePickerDialogs(
            initial = draft.startAt,
            onPicked = {
                picking = false
                viewModel.setStart(it)
            },
            onDismiss = { picking = false },
        )
    }
}

@Composable
private fun NoteField(
    viewModel: QuoteSheetViewModel,
    draft: QuoteDraft,
) {
    QuoteExtraField(removeLabel = "Remove the note", onRemove = { viewModel.hide(QuoteExtra.Note) }) { fill ->
        PantopusTextField(
            label = "Note",
            value = draft.note,
            onValueChange = viewModel::setNote,
            modifier = fill,
            fieldTestTag = "quoteSheet.note.field",
            minLines = 2,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        )
    }
}

@Composable
private fun GoodUntilField(
    viewModel: QuoteSheetViewModel,
    draft: QuoteDraft,
) {
    var picking by remember { mutableStateOf(false) }
    QuoteExtraField(removeLabel = "Go back to 14 days", onRemove = { viewModel.hide(QuoteExtra.GoodUntil) }) { fill ->
        QuotePickerBox(
            label = "Good until",
            value = draft.goodUntil?.format(DAY_FORMAT),
            placeholder = "Choose a day",
            tag = "quoteSheet.goodUntil.field",
            modifier = fill,
        ) { picking = true }
    }
    if (picking) {
        FutureDatePickerDialog(
            initial = draft.goodUntil,
            onSelect = {
                picking = false
                viewModel.setGoodUntil(it)
            },
            onDismiss = { picking = false },
            confirmLabel = "Done",
        )
    }
}

@Composable
private fun TaxField(
    viewModel: QuoteSheetViewModel,
    draft: QuoteDraft,
) {
    QuoteExtraField(removeLabel = "Remove the sales tax", onRemove = { viewModel.hide(QuoteExtra.Tax) }) { fill ->
        PantopusTextField(
            label = "Sales tax",
            value = draft.tax,
            onValueChange = viewModel::setTax,
            placeholder = "$0.00",
            modifier = fill,
            fieldTestTag = "quoteSheet.tax.field",
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
        )
    }
}

/** "30 min", "1 hr", "1 hr 30 min". */
internal fun durationWords(minutes: Int): String {
    val hours = minutes / 60
    val rest = minutes % 60
    return listOfNotNull("$hours hr".takeIf { hours > 0 }, "$rest min".takeIf { rest > 0 }).joinToString(" ")
}

private val EXTRAS =
    listOf(
        Triple(QuoteExtra.Deposit, "Deposit", "quoteSheet.deposit"),
        Triple(QuoteExtra.When, "When", "quoteSheet.when"),
        Triple(QuoteExtra.Note, "Note", "quoteSheet.note"),
        Triple(QuoteExtra.GoodUntil, "Good until", "quoteSheet.goodUntil"),
        Triple(QuoteExtra.Tax, "Sales tax", "quoteSheet.tax"),
    )

private val DURATIONS = listOf(30, 60, 120, 180, 240, 480)
private const val MAX_LINES = 20
private val WHEN_FORMAT: DateTimeFormatter = DateTimeFormatter.ofPattern("EEE, MMM d · h:mm a", Locale.US)
private val DAY_FORMAT: DateTimeFormatter = DateTimeFormatter.ofPattern("EEE, MMM d, yyyy", Locale.US)
