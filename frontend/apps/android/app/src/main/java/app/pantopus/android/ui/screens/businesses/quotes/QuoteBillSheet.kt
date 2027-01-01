@file:Suppress("MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.businesses.quotes

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteBillPreviewBillDto
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteBillPreviewDto
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.businesses.money.DueDateRow
import app.pantopus.android.ui.screens.businesses.money.MoneySwitchRow
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.businesses.money.PayoutsFirst
import app.pantopus.android.ui.screens.businesses.money.SendQuoteUi
import app.pantopus.android.ui.screens.businesses.money.SenderFeeLines
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * The final bill's sheet (Wave C): already filled in by the server from the accepted quote, so Send is the only thing
 * left to do; more lines, sales tax, tips and a due date if wanted. The host draws it inside a `ModalBottomSheet`.
 */
@Composable
internal fun QuoteBillSheet(
    viewModel: QuoteBillViewModel,
    canOpenPayouts: Boolean,
    onOpenPayouts: () -> Unit,
    onSent: () -> Unit,
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .imePadding()
                .navigationBarsPadding()
                .padding(horizontal = Spacing.s4)
                .padding(bottom = Spacing.s5)
                .testTag("quoteBill"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        QuoteSheetTitle(title = "Final bill", subtitle = ui.card?.customer?.name.orEmpty())
        val preview = ui.preview
        val loadError = ui.loadError
        when {
            preview != null -> QuoteBillForm(viewModel, ui, preview, canOpenPayouts, onOpenPayouts, onSent)
            loadError != null -> {
                Text(text = loadError, color = PantopusColors.appTextSecondary, fontSize = 14.sp)
                GhostButton(title = "Try again", onClick = viewModel::retry)
            }
            else -> repeat(3) { Shimmer(width = 320.dp, height = 56.dp, cornerRadius = Radii.md, modifier = Modifier.fillMaxWidth()) }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun QuoteBillForm(
    viewModel: QuoteBillViewModel,
    ui: QuoteBillUi,
    preview: BusinessQuoteBillPreviewDto,
    canOpenPayouts: Boolean,
    onOpenPayouts: () -> Unit,
    onSent: () -> Unit,
) {
    val bill = preview.bill
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s4)) {
        BillLines(bill, stale = ui.refreshing)
        ui.extraLines.forEach { line ->
            QuoteLineFields(
                line = line,
                onDescription = { viewModel.setDescription(line.key, it) },
                onAmount = { viewModel.setAmount(line.key, it) },
                onRemove = { viewModel.removeLine(line.key) },
            )
        }
        ui.tax?.let { tax ->
            QuoteExtraField(removeLabel = "Go back to the quote's sales tax", onRemove = { viewModel.setTax(null) }) { fill ->
                PantopusTextField(
                    label = "Sales tax",
                    value = tax,
                    onValueChange = viewModel::setTax,
                    placeholder = "$0.00",
                    modifier = fill,
                    fieldTestTag = "quoteBill.tax.field",
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
                )
            }
        }
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            // The server takes up to this many added lines on a final bill.
            if (ui.extraLines.size < MAX_EXTRA_LINES) QuoteAddChip("Add a line", "quoteBill.addLine", viewModel::addLine)
            if (ui.tax == null && bill.tipsAvailable == true) {
                // What is typed replaces the whole bill's tax, so the field opens with it, as on the iPhone.
                val tax = bill.taxCents?.takeIf { it > 0 }?.let(MoneyText::dollarsField).orEmpty()
                QuoteAddChip("Sales tax", "quoteBill.tax") { viewModel.setTax(tax) }
            }
        }
        if (bill.tipsAvailable == true) {
            MoneySwitchRow(
                title = "Accept tips",
                subtitle = "Your customer can add a tip when they pay.",
                checked = ui.tipsOn ?: (bill.tipsOn == true),
                onCheckedChange = viewModel::setTipsOn,
                testTag = "quoteBill.tips",
            )
        }
        DueDateRow(date = ui.dueDate, onPick = viewModel::setDueDate)
        preview.quote?.let { SenderFeeLines(quote = SendQuoteUi(quote = it, loading = ui.refreshing), tagPrefix = "quoteBill") }
        if (!preview.payoutsReady) PayoutsFirst(canOpenPayouts = canOpenPayouts, onOpenPayouts = onOpenPayouts)
        (ui.error ?: ui.loadError)?.let { QuoteSheetError(it, "quoteBill.error") }
        PrimaryButton(
            title = "Send final bill",
            onClick = { viewModel.send(onSent) },
            isLoading = ui.sending,
            isEnabled = preview.payoutsReady,
            modifier = Modifier.fillMaxWidth().testTag("quoteBill.send"),
        )
    }
}

/** What the customer will be asked for, and what they already paid. */
@Composable
private fun BillLines(
    bill: BusinessQuoteBillPreviewBillDto,
    stale: Boolean,
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.appSurface)
                .padding(Spacing.s3)
                .alpha(if (stale) 0.55f else 1f),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        bill.lines.forEach { line ->
            val count = line.quantity ?: 1
            val words = line.description.orEmpty() + if (count > 1) " × $count" else ""
            BillLine(words, line.totalText ?: line.amountText.orEmpty())
        }
        bill.taxText?.takeIf { (bill.taxCents ?: 0) > 0 }?.let { BillLine("Sales tax", it) }
        bill.totalText?.let {
            HorizontalDivider(color = PantopusColors.appBorderSubtle)
            BillLine("Total", it, bold = true)
        }
        bill.depositPaidText?.takeIf { (bill.depositPaidCents ?: 0) > 0 }?.let {
            Text(text = "$it deposit already paid", color = PantopusColors.appTextSecondary, fontSize = 13.sp)
        }
    }
}

@Composable
private fun BillLine(
    label: String,
    amount: String,
    bold: Boolean = false,
) {
    val weight = if (bold) FontWeight.Bold else FontWeight.Normal
    Row(
        modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text(text = label, color = PantopusColors.appText, fontSize = 14.sp, fontWeight = weight, modifier = Modifier.weight(1f))
        Text(text = amount, color = PantopusColors.appText, fontSize = 14.sp, fontWeight = weight)
    }
}

/** `extra_lines` on `POST …/quotes/{id}/bill` (`backend/routes/quotes.js`). */
private const val MAX_EXTRA_LINES = 20
