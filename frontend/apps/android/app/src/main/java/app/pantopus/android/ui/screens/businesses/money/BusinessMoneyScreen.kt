@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.businesses.money

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.businesses.BusinessInvoiceDto
import app.pantopus.android.data.api.models.businesses.BusinessMoneyHubDto
import app.pantopus.android.data.api.models.businesses.BusinessPaymentDto
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.OfflineBannerHost
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.businesses.owner_dashboard.components.OwnerNavRow
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBarAction
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** Test tag on the Money hub's root. */
const val BUSINESS_MONEY_TAG = "businessMoney.screen"

/**
 * The Money hub (Wave A), from the owner screen's "Money & legal": the ways to be paid (Counter QR, Pay link, Send
 * invoice), Overview (this month's Paid out, On its way and Tips), Recent payments (each opens its detail and refund
 * sheet), Invoices & links, Statement, People you know and Payouts (the Stripe Connect screen as it was). What shows
 * follows `GET /money`.
 *
 * @param canOpenPayouts the signed-in person is the owner, whom the payout account belongs to.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BusinessMoneyScreen(
    canOpenPayouts: Boolean,
    onBack: () -> Unit,
    onOpenInvoices: () -> Unit,
    onOpenStatement: () -> Unit,
    onOpenCustomers: () -> Unit,
    onOpenPayouts: () -> Unit,
    viewModel: BusinessMoneyViewModel = hiltViewModel(),
    sendViewModel: SendMoneyViewModel = hiltViewModel(),
    paymentViewModel: BusinessPaymentDetailViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val online by viewModel.isOnline.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    var showSend by remember { mutableStateOf(false) }

    LifecycleResumeEffect(Unit) {
        viewModel.load()
        onPauseOrDispose { }
    }
    LaunchedEffect(Unit) {
        sendViewModel.sent.collect {
            toast.success(it)
            viewModel.refresh()
        }
    }
    // A link named a payment here: it opens once the server has let this person see the money.
    val wanted by BusinessPaymentWanted.wanted.collectAsStateWithLifecycle()
    val loaded = state is BusinessMoneyUiState.Loaded
    LaunchedEffect(wanted, loaded) { if (loaded) paymentViewModel.openWanted() }
    val openSend = { tab: SendTab ->
        sendViewModel.open(tab)
        showSend = true
    }
    val canManage = (state as? BusinessMoneyUiState.Loaded)?.content?.hub?.canManage == true

    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag(BUSINESS_MONEY_TAG)) {
        Column(Modifier.fillMaxSize()) {
            ContentDetailTopBar(
                title = "Money",
                onBack = onBack,
                action =
                    if (canManage) {
                        ContentDetailTopBarAction(
                            icon = PantopusIcon.Plus,
                            contentDescription = "Ask for payment",
                            testTag = "businessMoney.add",
                            onClick = { openSend(SendTab.Named) },
                        )
                    } else {
                        null
                    },
            )
            OfflineBannerHost(isOffline = !online) {
                when (val current = state) {
                    BusinessMoneyUiState.Loading -> MoneyLoading()
                    is BusinessMoneyUiState.Error ->
                        EmptyState(
                            icon = PantopusIcon.AlertCircle,
                            headline = "Couldn't load your money",
                            subcopy = current.message,
                            ctaTitle = "Try again",
                            onCta = { viewModel.refresh(showLoading = true) },
                            tint = PantopusColors.businessBg,
                            accent = PantopusColors.business,
                            modifier = Modifier.testTag("businessMoney.error"),
                        )
                    is BusinessMoneyUiState.Loaded ->
                        MoneyHubList(
                            content = current.content,
                            canOpenPayouts = canOpenPayouts,
                            onSend = openSend,
                            onOpenPayment = paymentViewModel::open,
                            onOpenInvoices = onOpenInvoices,
                            onOpenStatement = onOpenStatement,
                            onOpenCustomers = onOpenCustomers,
                            onOpenPayouts = onOpenPayouts,
                            onCopied = { toast.info("Link copied.") },
                            onRetry = { viewModel.refresh() },
                        )
                }
            }
        }
        ToastHost(controller = toast)
    }

    if (showSend) {
        ModalBottomSheet(
            modifier = Modifier.sheetKeyboardRules(),
            onDismissRequest = { showSend = false },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = PantopusColors.appBg,
        ) {
            SendMoneySheet(
                viewModel = sendViewModel,
                canOpenPayouts = canOpenPayouts,
                onOpenPayouts = {
                    showSend = false
                    onOpenPayouts()
                },
                onDismiss = { showSend = false },
                onCopied = { toast.info("Link copied.") },
            )
        }
    }
    PaymentDetailSheetHost(viewModel = paymentViewModel, onRefunded = {
        toast.success(it)
        viewModel.refresh()
    })
}

@Composable
private fun MoneyLoading() {
    Column(
        modifier = Modifier.fillMaxSize().padding(Spacing.s4).testTag("businessMoney.loading"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            repeat(3) { Shimmer(width = 104.dp, height = 72.dp, cornerRadius = Radii.lg, modifier = Modifier.weight(1f)) }
        }
        repeat(4) { Shimmer(width = 320.dp, height = 88.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth()) }
    }
}

@Composable
private fun MoneyHubList(
    content: BusinessMoneyContent,
    canOpenPayouts: Boolean,
    onSend: (SendTab) -> Unit,
    onOpenPayment: (String) -> Unit,
    onOpenInvoices: () -> Unit,
    onOpenStatement: () -> Unit,
    onOpenCustomers: () -> Unit,
    onOpenPayouts: () -> Unit,
    onCopied: () -> Unit,
    onRetry: () -> Unit,
) {
    val hub = content.hub
    LazyColumn(
        modifier = Modifier.fillMaxSize().testTag("businessMoney.list"),
        contentPadding = PaddingValues(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s10),
    ) {
        waysToBePaid(hub, canOpenPayouts, onSend, onOpenPayouts)
        item("overview") {
            Overview(content = content, onRetry = onRetry)
        }
        if (hub.showsPayments) {
            item("paymentsHeader") { MoneySectionHeader(title = "Recent payments") }
            content.paymentsError?.let { error -> item("paymentsError") { SectionError(error.message, onRetry) } }
            if (content.paymentsError == null && content.payments.isEmpty()) {
                item("paymentsEmpty") { QuietLine("No payments yet.") }
            }
            items(content.payments, key = { "payment.${it.id}" }) { payment ->
                PaymentRow(payment = payment, onOpen = { onOpenPayment(payment.id) })
            }
        }
        item("invoicesHeader") {
            MoneySectionHeader(
                title = "Invoices & links",
                actionLabel = "See all".takeIf { content.invoicesTotal > 0 },
                onAction = onOpenInvoices,
            )
        }
        content.invoicesError?.let { error -> item("invoicesError") { SectionError(error.message, onRetry) } }
        if (content.invoicesError == null && content.invoices.isEmpty()) {
            item("invoicesEmpty") { QuietLine("Nothing sent yet. Ask for a payment with a named invoice, a pay-link or your counter QR.") }
        }
        items(content.invoices, key = { "invoice.${it.id}" }) { invoice ->
            val paymentId = invoice.paymentId?.takeIf { (invoice.status == "paid" || invoice.refund != null) && hub.showsPayments }
            InvoiceLinkRow(
                invoice = invoice,
                onOpenPayment = paymentId?.let { id -> { onOpenPayment(id) } },
                onCopied = onCopied,
            )
        }
        if (hub.showsStatement) {
            item("statement") {
                Column {
                    MoneySectionHeader(title = "Statement")
                    OwnerNavRow(
                        icon = PantopusIcon.FileText,
                        title = "Statement",
                        subtitle = "What you sold, what Pantopus kept and what was paid out, month by month",
                        testTagValue = "businessMoney.statementRow",
                        onOpen = onOpenStatement,
                    )
                }
            }
        }
        if (hub.showsCustomers) {
            item("customers") {
                Column {
                    MoneySectionHeader(title = "Customers")
                    OwnerNavRow(
                        icon = PantopusIcon.Users,
                        title = "People you know",
                        subtitle = "Everyone who has paid, booked or joined something with you",
                        testTagValue = "businessMoney.customersRow",
                        onOpen = onOpenCustomers,
                    )
                }
            }
        }
        if (canOpenPayouts) {
            item("payouts") {
                Column {
                    MoneySectionHeader(title = "Payouts")
                    OwnerNavRow(
                        icon = PantopusIcon.Landmark,
                        title = "Payouts",
                        subtitle =
                            if (hub.payoutsReady) {
                                "Your payout account and Stripe dashboard"
                            } else {
                                "Connect Stripe so this business can get paid"
                            },
                        testTagValue = "businessMoney.payoutsRow",
                        onOpen = onOpenPayouts,
                    )
                }
            }
        }
    }
}

/** First on the page: the ways to be paid and, until payouts are connected, what has to come before them. */
private fun LazyListScope.waysToBePaid(
    hub: BusinessMoneyHubDto,
    canOpenPayouts: Boolean,
    onSend: (SendTab) -> Unit,
    onOpenPayouts: () -> Unit,
) {
    if (hub.canManage || hub.switches.payLinks) {
        item("ways") { WaysToBePaid(canManage = hub.canManage, payLinks = hub.switches.payLinks, onSend = onSend) }
    }
    if (hub.canManage && !hub.payoutsReady) {
        item("payoutsFirst") {
            Column(Modifier.padding(top = Spacing.s4)) { PayoutsFirst(canOpenPayouts = canOpenPayouts, onOpenPayouts = onOpenPayouts) }
        }
    }
}

@Composable
private fun Overview(
    content: BusinessMoneyContent,
    onRetry: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        MoneySectionHeader(title = listOfNotNull("Overview", MoneyText.monthLabel(content.month)).joinToString(" · "))
        val totals = content.totals
        if (totals != null) {
            // The three tiles share the tallest one's height, so a label that wraps doesn't leave them ragged.
            Row(
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                modifier = Modifier.height(IntrinsicSize.Min).testTag("businessMoney.overview"),
            ) {
                OverviewTile("Paid out this month", MoneyText.money(totals.paidOutCents), Modifier.weight(1f).fillMaxHeight())
                OverviewTile("On its way", MoneyText.money(totals.waitingCents), Modifier.weight(1f).fillMaxHeight())
                OverviewTile("Tips", MoneyText.money(totals.tipsCents), Modifier.weight(1f).fillMaxHeight())
            }
        }
        content.totalsError?.let { SectionError(it.message, onRetry) }
    }
}

/**
 * The ways to be paid, first on the page (lead ruling L20): each opens the send sheet on its own tab. Sending needs
 * [canManage]; the counter code is for whoever sees the money while pay-links are on.
 */
@Composable
private fun WaysToBePaid(
    canManage: Boolean,
    payLinks: Boolean,
    onSend: (SendTab) -> Unit,
) {
    // One height for the three, so a label that wraps doesn't leave them ragged.
    Row(
        modifier =
            Modifier
                .padding(top = Spacing.s3)
                .fillMaxWidth()
                .height(IntrinsicSize.Min)
                .testTag("businessMoney.ways"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        val way = Modifier.weight(1f).fillMaxHeight()
        if (payLinks) WayButton(PantopusIcon.QrCode, "Counter QR", "businessMoney.counterQr", way) { onSend(SendTab.Counter) }
        if (payLinks && canManage) WayButton(PantopusIcon.Link, "Pay link", "businessMoney.payLink", way) { onSend(SendTab.PayLink) }
        if (canManage) WayButton(PantopusIcon.ReceiptText, "Send invoice", "businessMoney.send", way) { onSend(SendTab.Named) }
    }
}

@Composable
private fun OverviewTile(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier =
            modifier
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .padding(horizontal = Spacing.s3, vertical = Spacing.s3),
        verticalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(label, color = PantopusColors.appTextSecondary, fontSize = 11.5.sp, maxLines = 2)
        Text(
            value,
            color = PantopusColors.appText,
            fontSize = 16.sp,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun WayButton(
    icon: PantopusIcon,
    label: String,
    tag: String,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    Column(
        modifier =
            modifier
                .heightIn(min = 68.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.businessBg)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s1, vertical = Spacing.s3)
                .testTag(tag),
        verticalArrangement = Arrangement.spacedBy(5.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 20.dp, tint = PantopusColors.business)
        Text(
            label,
            color = PantopusColors.appText,
            fontSize = 13.sp,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun PaymentRow(
    payment: BusinessPaymentDto,
    onOpen: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(bottom = Spacing.s2)
                .clip(RoundedCornerShape(Radii.lg))
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .clickable(onClick = onOpen)
                .padding(14.dp)
                .testTag("businessMoney.payment.${payment.id}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                listOfNotNull(payment.customer?.name, payment.kindText.ifBlank { null }).joinToString(" · "),
                color = PantopusColors.appText,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                listOfNotNull(MoneyText.dayLabel(payment.capturedAt), "yours ${payment.yoursText}").joinToString(" · "),
                color = PantopusColors.appTextSecondary,
                fontSize = 12.5.sp,
            )
        }
        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Text(payment.paidText, color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.Bold)
            PayoutChip(payment.payout)
        }
    }
}

/** Who an invoice, pay-link or counter payment is from or for, as the business sees it. */
internal fun invoiceParty(invoice: BusinessInvoiceDto): String =
    when (invoice.kind) {
        "pay_link" -> invoice.customerLabel?.trim()?.ifEmpty { null } ?: invoice.recipient?.name ?: invoice.recipientEmail ?: "Pay-link"
        "counter_qr" -> invoice.recipient?.name ?: "At the counter"
        else -> invoice.recipient?.displayName("Unknown") ?: "Unknown"
    }

@Composable
internal fun InvoiceLinkRow(
    invoice: BusinessInvoiceDto,
    onOpenPayment: (() -> Unit)?,
    onCopied: () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(bottom = Spacing.s2)
                .clip(RoundedCornerShape(Radii.lg))
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .then(if (onOpenPayment != null) Modifier.clickable(onClick = onOpenPayment) else Modifier)
                .padding(14.dp)
                .testTag("businessMoney.invoice.${invoice.id}"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    invoiceParty(invoice),
                    color = PantopusColors.appText,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                )
                Text(
                    listOfNotNull(
                        MoneyText.dayLabel(invoice.createdAt),
                        invoice.lineItems.firstOrNull()?.description?.takeIf { it.isNotBlank() },
                    ).joinToString(" · "),
                    color = PantopusColors.appTextSecondary,
                    fontSize = 12.5.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Text(MoneyText.money(invoice.totalCents), color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.Bold)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalAlignment = Alignment.CenterVertically) {
            KindBadge(invoice.kind)
            InvoiceStatusChip(invoice.shownStatus)
            if (invoice.tipsOn) Text("Tips on", color = PantopusColors.appTextSecondary, fontSize = 12.sp)
        }
        invoice.payLinkUrl?.let { url -> LinkActions(url = url, onCopied = onCopied, testTagPrefix = "businessMoney.link.${invoice.id}") }
    }
}

@Composable
private fun QuietLine(text: String) {
    Text(text, color = PantopusColors.appTextSecondary, fontSize = 13.sp, modifier = Modifier.padding(bottom = Spacing.s2))
}

@Composable
internal fun SectionError(
    message: String,
    onRetry: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(bottom = Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(message, color = PantopusColors.error, fontSize = 13.sp, modifier = Modifier.weight(1f))
        Text(
            "Try again",
            color = PantopusColors.business,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.clip(RoundedCornerShape(Radii.sm)).clickable(onClick = onRetry).padding(Spacing.s1),
        )
    }
}
