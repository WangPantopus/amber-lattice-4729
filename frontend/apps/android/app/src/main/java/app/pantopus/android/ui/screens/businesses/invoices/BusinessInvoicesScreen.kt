@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.businesses.invoices

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.OfflineBannerHost
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.businesses.money.BusinessPaymentDetailViewModel
import app.pantopus.android.ui.screens.businesses.money.KindBadge
import app.pantopus.android.ui.screens.businesses.money.LinkActions
import app.pantopus.android.ui.screens.businesses.money.PaymentDetailSheetHost
import app.pantopus.android.ui.screens.businesses.money.SendMoneySheet
import app.pantopus.android.ui.screens.businesses.money.SendMoneyViewModel
import app.pantopus.android.ui.screens.businesses.money.SendTab
import app.pantopus.android.ui.screens.businesses.payments.ActionToast
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBarAction
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** Test tag on the Business Invoices root container. */
const val BUSINESS_INVOICES_TAG = "businessInvoices.screen"

/**
 * A10.7 owner surface — "Invoices". Status-filter chips over a paged list
 * of invoice cards (recipient · dates · total · status pill · line items ·
 * platform fee), a "New invoice" sheet, and a destructive Void behind a
 * confirm. Mirrors RN `InvoicesTab.tsx` and iOS `BusinessInvoicesView`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BusinessInvoicesScreen(
    onBack: () -> Unit,
    /** `finance.manage`: sending and voiding. Without it the list is read-only, as the server's rules are. */
    canManage: Boolean = false,
    canOpenPayouts: Boolean = false,
    onOpenPayouts: () -> Unit = {},
    viewModel: BusinessInvoicesViewModel = hiltViewModel(),
    sendViewModel: SendMoneyViewModel = hiltViewModel(),
    paymentViewModel: BusinessPaymentDetailViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val action by viewModel.action.collectAsStateWithLifecycle()
    val filter by viewModel.filter.collectAsStateWithLifecycle()
    val online by viewModel.isOnline.collectAsStateWithLifecycle()
    val paymentsOn by viewModel.paymentsOn.collectAsStateWithLifecycle()

    var showCreateSheet by remember { mutableStateOf(false) }
    var voidTarget by remember { mutableStateOf<BusinessInvoiceRow?>(null) }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val openSend = {
        sendViewModel.open(SendTab.Named)
        showCreateSheet = true
    }

    LaunchedEffect(Unit) { viewModel.load() }
    LaunchedEffect(Unit) {
        sendViewModel.sent.collect {
            viewModel.showSucceeded(it)
            viewModel.refresh()
        }
    }

    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag(BUSINESS_INVOICES_TAG)) {
        Column(Modifier.fillMaxSize()) {
            ContentDetailTopBar(
                title = "Invoices",
                onBack = onBack,
                action =
                    ContentDetailTopBarAction(
                        icon = PantopusIcon.Plus,
                        contentDescription = "New invoice",
                        onClick = openSend,
                    ).takeIf { canManage },
            )
            OfflineBannerHost(isOffline = !online) {
                Column(Modifier.fillMaxSize()) {
                    FilterRail(selected = filter, onSelect = viewModel::setFilter)
                    when (val current = state) {
                        BusinessInvoicesUiState.Loading -> InvoicesLoading()
                        is BusinessInvoicesUiState.Loaded ->
                            InvoicesList(
                                rows = current.rows,
                                pageError = current.pageError,
                                onEndReached = viewModel::loadMoreIfNeeded,
                                onVoid = ({ row: BusinessInvoiceRow -> voidTarget = row }).takeIf { canManage },
                                // A paid row opens its payment only while the business's payment reads are on.
                                onOpenPayment = paymentViewModel::open.takeIf { paymentsOn },
                                onCopied = { viewModel.showSucceeded("Link copied.") },
                            )
                        BusinessInvoicesUiState.Empty ->
                            EmptyState(
                                icon = PantopusIcon.ReceiptText,
                                headline =
                                    if (filter == BusinessInvoiceFilter.All) {
                                        "No invoices yet"
                                    } else {
                                        "No ${filter.label.lowercase()} invoices"
                                    },
                                subcopy = "Create an invoice to bill a customer after service delivery.",
                                ctaTitle = "New invoice".takeIf { canManage },
                                onCta = openSend.takeIf { canManage },
                                tint = PantopusColors.businessBg,
                                accent = PantopusColors.business,
                                modifier = Modifier.testTag("businessInvoices.empty"),
                            )
                        is BusinessInvoicesUiState.Error ->
                            EmptyState(
                                icon = PantopusIcon.AlertCircle,
                                headline = "Couldn't load invoices",
                                subcopy = current.message,
                                ctaTitle = "Try again",
                                onCta = viewModel::refresh,
                                tint = PantopusColors.businessBg,
                                accent = PantopusColors.business,
                                modifier = Modifier.testTag("businessInvoices.error"),
                            )
                    }
                }
            }
        }

        when (val current = action) {
            is BusinessInvoicesAction.Succeeded ->
                ActionToast(
                    message = current.message,
                    background = PantopusColors.success,
                    onDismiss = viewModel::clearAction,
                    modifier = Modifier.align(Alignment.BottomCenter),
                )
            is BusinessInvoicesAction.Failed ->
                ActionToast(
                    message = current.message,
                    background = PantopusColors.error,
                    onDismiss = viewModel::clearAction,
                    modifier = Modifier.align(Alignment.BottomCenter),
                )
            else -> Unit
        }
    }

    voidTarget?.let { target ->
        AlertDialog(
            onDismissRequest = { voidTarget = null },
            title = { Text("Void invoice?") },
            text = {
                Text(
                    "The ${target.totalLabel} invoice to ${target.recipientName} can't be collected " +
                        "once voided. This cannot be undone.",
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        viewModel.voidInvoice(target.id)
                        voidTarget = null
                    },
                    modifier = Modifier.testTag("businessInvoices_voidConfirm"),
                ) {
                    Text("Void ${target.totalLabel} invoice", color = PantopusColors.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { voidTarget = null }) { Text("Keep invoice") }
            },
        )
    }

    if (showCreateSheet) {
        ModalBottomSheet(
            modifier = Modifier.sheetKeyboardRules(),
            onDismissRequest = { showCreateSheet = false },
            sheetState = sheetState,
            containerColor = PantopusColors.appBg,
        ) {
            SendMoneySheet(
                viewModel = sendViewModel,
                canOpenPayouts = canOpenPayouts,
                onOpenPayouts = {
                    showCreateSheet = false
                    onOpenPayouts()
                },
                onDismiss = { showCreateSheet = false },
                onCopied = { viewModel.showSucceeded("Link copied.") },
            )
        }
    }
    PaymentDetailSheetHost(viewModel = paymentViewModel, onRefunded = {
        viewModel.showSucceeded(it)
        viewModel.refresh()
    })
}

// ─── Filter chips ─────────────────────────────────────────────────────

@Composable
private fun FilterRail(
    selected: BusinessInvoiceFilter,
    onSelect: (BusinessInvoiceFilter) -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        BusinessInvoiceFilter.entries.forEach { option ->
            val active = option == selected
            Text(
                text = option.label,
                color = if (active) PantopusColors.appTextInverse else PantopusColors.appTextSecondary,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(if (active) PantopusColors.business else PantopusColors.appSurface)
                        .border(
                            1.dp,
                            if (active) Color.Transparent else PantopusColors.appBorder,
                            RoundedCornerShape(Radii.pill),
                        ).clickable { onSelect(option) }
                        .padding(horizontal = Spacing.s3, vertical = 6.dp)
                        .testTag("businessInvoices.filter.${option.name.lowercase()}"),
            )
        }
    }
}

// ─── Loading ──────────────────────────────────────────────────────────

@Composable
private fun InvoicesLoading() {
    Column(
        modifier = Modifier.fillMaxSize().padding(horizontal = Spacing.s4).testTag("businessInvoices.loading"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        repeat(4) {
            Shimmer(width = 320.dp, height = 132.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
        }
    }
}

// ─── List ─────────────────────────────────────────────────────────────

@Composable
private fun InvoicesList(
    rows: List<BusinessInvoiceRow>,
    pageError: String?,
    onEndReached: () -> Unit,
    onVoid: ((BusinessInvoiceRow) -> Unit)?,
    onOpenPayment: ((String) -> Unit)?,
    onCopied: () -> Unit,
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize().testTag("businessInvoices.list"),
        contentPadding = PaddingValues(Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        items(rows, key = { it.id }) { row ->
            InvoiceCard(
                row = row,
                onVoid = onVoid?.let { void -> { void(row) } },
                onOpenPayment = row.paymentId?.let { id -> onOpenPayment?.let { open -> { open(id) } } },
                onCopied = onCopied,
            )
            if (row.id == rows.lastOrNull()?.id) {
                LaunchedEffect(row.id) { onEndReached() }
            }
        }
        if (pageError != null) {
            item(key = "pageError") {
                Column {
                    Text(text = pageError, color = PantopusColors.error)
                    TextButton(onClick = onEndReached) { Text("Try again") }
                }
            }
        }
    }
}

@Composable
private fun InvoiceCard(
    row: BusinessInvoiceRow,
    onVoid: (() -> Unit)?,
    onOpenPayment: (() -> Unit)?,
    onCopied: () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .then(if (onOpenPayment != null) Modifier.clickable(onClick = onOpenPayment) else Modifier)
                .padding(14.dp)
                .testTag("businessInvoices.row.${row.id}"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = row.recipientName,
                    color = PantopusColors.appText,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                Text(
                    text = listOfNotNull(row.createdLabel, row.dueLabel).joinToString(" · "),
                    color = PantopusColors.appTextSecondary,
                    fontSize = 13.sp,
                )
            }
            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                Text(
                    text = row.totalLabel,
                    color = PantopusColors.appText,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                )
                StatusPill(status = row.status, label = row.statusLabel)
            }
        }
        if (row.kind != "invoice") KindBadge(row.kind)

        row.memo?.let { memo ->
            Text(
                text = memo,
                color = PantopusColors.appTextSecondary,
                fontSize = 13.sp,
                fontStyle = FontStyle.Italic,
            )
        }

        HorizontalDivider(thickness = 1.dp, color = PantopusColors.appBorderSubtle)

        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            row.lineItems.forEach { item ->
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(text = item.title, color = PantopusColors.appTextSecondary, fontSize = 13.sp)
                    Text(text = item.amountLabel, color = PantopusColors.appTextSecondary, fontSize = 13.sp)
                }
            }
            row.taxLabel?.let { tax ->
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(text = "Sales tax", color = PantopusColors.appTextSecondary, fontSize = 13.sp)
                    Text(text = tax, color = PantopusColors.appTextSecondary, fontSize = 13.sp)
                }
            }
            row.tipLabel?.let { tip ->
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(text = "Tip", color = PantopusColors.appTextSecondary, fontSize = 13.sp)
                    Text(text = tip, color = PantopusColors.appTextSecondary, fontSize = 13.sp)
                }
            }
            row.refundedLabel?.let { refunded ->
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(text = "Refunded", color = PantopusColors.appTextSecondary, fontSize = 13.sp)
                    Text(text = refunded, color = PantopusColors.appTextSecondary, fontSize = 13.sp)
                }
            }
            row.feeLabel?.let { fee ->
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(text = "Platform fee", color = PantopusColors.appTextMuted, fontSize = 12.sp)
                    Text(text = fee, color = PantopusColors.appTextMuted, fontSize = 12.sp)
                }
            }
        }

        row.payLinkUrl?.let { url -> LinkActions(url = url, onCopied = onCopied, testTagPrefix = "businessInvoices.link.${row.id}") }

        if (row.canVoid && onVoid != null) {
            Text(
                text = "Void invoice",
                color = PantopusColors.error,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                modifier =
                    Modifier
                        .clickable(onClick = onVoid)
                        .testTag("businessInvoices.void.${row.id}"),
            )
        }
    }
}

@Composable
private fun StatusPill(
    status: String,
    label: String,
) {
    Text(
        text = label,
        color = statusForeground(status),
        fontSize = 11.sp,
        fontWeight = FontWeight.SemiBold,
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(statusBackground(status))
                .padding(horizontal = Spacing.s2, vertical = 2.dp),
    )
}

private fun statusForeground(status: String): Color =
    when (status) {
        "paid" -> PantopusColors.success
        "void" -> PantopusColors.error
        "overdue" -> PantopusColors.warning
        "sent", "viewed", "partly_refunded" -> PantopusColors.info
        else -> PantopusColors.appTextSecondary
    }

private fun statusBackground(status: String): Color =
    when (status) {
        "paid" -> PantopusColors.successBg
        "void" -> PantopusColors.errorBg
        "overdue" -> PantopusColors.warningBg
        "sent", "viewed", "partly_refunded" -> PantopusColors.infoBg
        else -> PantopusColors.appBorderSubtle
    }
