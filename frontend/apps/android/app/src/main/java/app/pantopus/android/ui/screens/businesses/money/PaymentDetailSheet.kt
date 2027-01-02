@file:Suppress("PackageNaming", "MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.businesses.money

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.businesses.BusinessMoneyHubDto
import app.pantopus.android.data.api.models.businesses.BusinessPaymentDto
import app.pantopus.android.data.api.models.businesses.RefundableDto
import app.pantopus.android.ui.components.DestructiveButton
import app.pantopus.android.ui.components.MailDraft
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.composeMail
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * The payment detail and refund sheet (Wave A). Draws the server's lines in order (deductions as it signs them), the
 * payout text and, for someone who can manage the money with refunds on, Full / Part with the server's limit. After a
 * payout the refund is closed with the server's words and a way to reach Pantopus support.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PaymentDetailSheetHost(
    viewModel: BusinessPaymentDetailViewModel,
    onRefunded: (String) -> Unit,
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val hub by viewModel.hub.collectAsStateWithLifecycle()
    val form by viewModel.form.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { viewModel.refunded.collect { onRefunded(it) } }
    if (state == PaymentDetailState.Hidden) return
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = viewModel::close,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .imePadding()
                    .navigationBarsPadding()
                    .padding(Spacing.s4)
                    .testTag("paymentDetail.sheet"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            when (val current = state) {
                is PaymentDetailState.Loading ->
                    repeat(4) { Shimmer(width = 320.dp, height = 40.dp, cornerRadius = Radii.md, modifier = Modifier.fillMaxWidth()) }
                is PaymentDetailState.Error -> {
                    Text(current.message, color = PantopusColors.error, fontSize = 14.sp)
                    TextButton(onClick = viewModel::retry) { Text("Try again") }
                }
                is PaymentDetailState.Loaded -> PaymentBody(current.payment, hub, form, viewModel)
                PaymentDetailState.Hidden -> Unit
            }
            Spacer(Modifier.height(Spacing.s6))
        }
    }
}

@Composable
private fun PaymentBody(
    payment: BusinessPaymentDto,
    hub: BusinessMoneyHubDto?,
    form: RefundForm,
    viewModel: BusinessPaymentDetailViewModel,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Text(
            listOfNotNull(payment.kindText.ifBlank { null }, payment.customer?.name).joinToString(" · "),
            color = PantopusColors.appTextSecondary,
            fontSize = 13.sp,
        )
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Text(
                payment.paidText,
                color = PantopusColors.appText,
                fontSize = 26.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.weight(1f).testTag("paymentDetail.paid"),
            )
            PayoutChip(payment.payout)
        }
        listOfNotNull(MoneyText.dayLabel(payment.capturedAt), payment.methodText).takeIf { it.isNotEmpty() }?.let {
            Text(it.joinToString(" · "), color = PantopusColors.appTextSecondary, fontSize = 12.5.sp)
        }
    }
    MoneyCard {
        payment.lines.forEach { line ->
            if (line.key == "yours") HorizontalDivider(color = PantopusColors.appBorderSubtle)
            MoneyLineRow(line)
        }
    }
    payment.feeQuestion?.let { FeeQuestionCard(it, viewModel) }
    payment.payoutText?.let {
        Text(it, color = PantopusColors.appTextSecondary, fontSize = 13.sp, modifier = Modifier.testTag("paymentDetail.payout"))
    }
    val refundable = payment.refundable
    val canRefund = hub?.let { it.canManage && it.switches.invoiceRefunds } == true
    if (canRefund && refundable != null) {
        RefundSection(payment, refundable, form, viewModel)
    }
}

@Composable
private fun RefundSection(
    payment: BusinessPaymentDto,
    refundable: RefundableDto,
    form: RefundForm,
    viewModel: BusinessPaymentDetailViewModel,
) {
    val context = LocalContext.current
    var confirming by remember { mutableStateOf(false) }
    MoneySectionHeader(title = "Refund")
    if (!refundable.canRefund) {
        Text(
            refundable.closedText ?: "This payment can't be refunded here.",
            color = PantopusColors.appTextSecondary,
            fontSize = 14.sp,
            modifier = Modifier.testTag("paymentDetail.refundClosed"),
        )
        if (refundable.closedReason == "refund_window_closed") SupportLink { context.composeMail(SUPPORT_DRAFT) }
        return
    }
    val modes =
        buildList {
            if (refundable.fullAllowed) add(RefundMode.Full)
            if (refundable.canPartial) add(RefundMode.Part)
        }
    if (modes.size > 1) {
        MoneySegmented(
            options = modes.map { if (it == RefundMode.Full) "Full" else "Part" },
            selectedIndex = modes.indexOf(form.mode).coerceAtLeast(0),
            onSelect = { viewModel.setMode(modes[it]) },
            testTagPrefix = "paymentDetail.mode",
        )
    }
    refundable.packageCredit?.let {
        Text("${it.used} of ${it.total} sessions used · ${it.remaining} left", color = PantopusColors.appTextSecondary, fontSize = 13.sp)
    }
    if (form.mode == RefundMode.Part) {
        PantopusTextField(
            label = "Amount to refund ($)",
            value = form.partText,
            onValueChange = viewModel::setPartText,
            placeholder = "Up to ${MoneyText.money(refundable.maxPartialCents)}",
            keyboardType = KeyboardType.Decimal,
            fieldTestTag = "paymentDetail.partAmount",
        )
    } else {
        Text(
            "Refunds all that's left: ${MoneyText.money(refundable.leftCents)}.",
            color = PantopusColors.appTextSecondary,
            fontSize = 13.sp,
        )
    }
    payment.tipNote?.let {
        Text(it, color = PantopusColors.appTextSecondary, fontSize = 13.sp, modifier = Modifier.testTag("paymentDetail.tipNote"))
    }
    form.error?.let { Text(it, color = PantopusColors.error, fontSize = 13.sp, modifier = Modifier.testTag("paymentDetail.refundError")) }
    if (form.needsSupport) SupportLink { context.composeMail(SUPPORT_DRAFT) }
    DestructiveButton(
        title = if (form.mode == RefundMode.Full) "Refund ${MoneyText.money(refundable.leftCents)}" else "Refund",
        onClick = {
            viewModel.requestedCents().fold(onSuccess = { confirming = true }, onFailure = { viewModel.refund() })
        },
        isLoading = form.isRefunding,
        modifier = Modifier.fillMaxWidth().testTag("paymentDetail.refund"),
    )
    if (confirming) {
        val amountText = viewModel.requestedCents().getOrNull()?.let(MoneyText::money) ?: MoneyText.money(refundable.leftCents)
        AlertDialog(
            onDismissRequest = { confirming = false },
            title = { Text("Refund $amountText?") },
            text = {
                Text("${payment.customer?.name ?: "The customer"} gets $amountText back on their card. This can't be undone.")
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirming = false
                        viewModel.refund()
                    },
                    modifier = Modifier.testTag("paymentDetail.refundConfirm"),
                ) { Text("Refund $amountText", color = PantopusColors.error) }
            },
            dismissButton = { TextButton(onClick = { confirming = false }) { Text("Keep it") } },
        )
    }
}

@Composable
private fun SupportLink(onClick: () -> Unit) {
    TextButton(onClick = onClick, modifier = Modifier.testTag("paymentDetail.support")) {
        Text("Contact Pantopus support", color = PantopusColors.business, fontWeight = FontWeight.SemiBold)
    }
}

private val SUPPORT_DRAFT =
    MailDraft(
        subject = "Refund after payout",
        body = "I'd like to refund a payment that has already been paid out.",
        recipients = listOf("support@pantopus.com"),
    )
