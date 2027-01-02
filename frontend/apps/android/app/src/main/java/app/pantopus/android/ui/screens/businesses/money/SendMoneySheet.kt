@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.businesses.money

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.identity.MadeUpUsername
import app.pantopus.android.data.api.models.businesses.BusinessMoneyHubDto
import app.pantopus.android.data.api.models.businesses.CounterQrDto
import app.pantopus.android.data.api.models.businesses.InvoiceRecipientDto
import app.pantopus.android.ui.components.FutureDatePickerDialog
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.firstTapClosesKeyboard
import app.pantopus.android.ui.screens.scheduling.bookingpage.QrCanvas
import app.pantopus.android.ui.screens.scheduling.bookingpage.saveQrToPhotos
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * The send sheet's body (Wave A): Named customer · Pay-link · Counter QR. The host draws it inside a
 * `ModalBottomSheet` with `Modifier.sheetKeyboardRules()`. The named tab is the invoice sheet as it was (recipient,
 * line items, due date, memo) with the business's optional sales tax and "Accept tips"; the server prices everything.
 *
 * @param canOpenPayouts the signed-in person may open Payments (the owner), for "Set up payouts first".
 */
@Composable
fun SendMoneySheet(
    viewModel: SendMoneyViewModel,
    canOpenPayouts: Boolean,
    onOpenPayouts: () -> Unit,
    onDismiss: () -> Unit,
    onCopied: () -> Unit,
) {
    val hubState by viewModel.hub.collectAsStateWithLifecycle()
    val tab by viewModel.tab.collectAsStateWithLifecycle()
    val madeLink by viewModel.madeLink.collectAsStateWithLifecycle()
    val bookingId by viewModel.bookingId.collectAsStateWithLifecycle()
    val atShop by viewModel.atShop.collectAsStateWithLifecycle()

    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .imePadding()
                .navigationBarsPadding()
                .padding(Spacing.s4)
                .testTag("sendMoney.sheet"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        Text(
            text = if (atShop) "Payment code" else "Ask for payment",
            color = PantopusColors.appText,
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
        )
        when (val hub = hubState) {
            SendHubState.Loading ->
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.testTag("sendMoney.loading")) {
                    repeat(3) { Shimmer(width = 320.dp, height = 56.dp, cornerRadius = Radii.md, modifier = Modifier.fillMaxWidth()) }
                }
            is SendHubState.Failed ->
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    Text(hub.message, color = PantopusColors.error, fontSize = 13.sp)
                    TextButton(onClick = viewModel::retryHub) { Text("Try again") }
                }
            is SendHubState.Ready -> {
                val tabs = visibleTabs(hub.hub, forBooking = bookingId != null)
                if (tabs.size > 1) {
                    MoneySegmented(
                        options = tabs.map { it.label },
                        selectedIndex = tabs.indexOf(tab).coerceAtLeast(0),
                        onSelect = { viewModel.selectTab(tabs[it]) },
                        testTagPrefix = "sendMoney.tab",
                    )
                }
                val shown = tab.takeIf { it in tabs } ?: SendTab.Named
                val made = madeLink
                when {
                    shown == SendTab.Counter ->
                        CounterQrPanel(viewModel, hub.hub, onCopied) {
                            PayoutsFirst(canOpenPayouts = canOpenPayouts, onOpenPayouts = onOpenPayouts)
                        }
                    !hub.hub.canManage ->
                        Notice(
                            icon = PantopusIcon.Lock,
                            title = "You can see this business's money",
                            body = "Only someone who can manage its money can ask for a payment.",
                        )
                    !hub.hub.payoutsReady ->
                        PayoutsFirst(canOpenPayouts = canOpenPayouts, onOpenPayouts = onOpenPayouts)
                    shown == SendTab.PayLink && made != null ->
                        MadeLinkPanel(
                            link = made,
                            atShop = atShop,
                            onCopied = onCopied,
                            onAnother = viewModel::startAnotherLink.takeIf { bookingId == null },
                            onDone = onDismiss,
                        )
                    else -> BillForm(viewModel = viewModel, hub = hub.hub, tab = shown, onDismiss = onDismiss)
                }
            }
        }
        Spacer(Modifier.height(Spacing.s10))
    }
}

private fun visibleTabs(
    hub: BusinessMoneyHubDto,
    forBooking: Boolean,
): List<SendTab> =
    when {
        !hub.switches.payLinks -> listOf(SendTab.Named)
        forBooking -> listOf(SendTab.PayLink)
        else -> SendTab.entries.toList()
    }

@Composable
private fun Notice(
    icon: PantopusIcon,
    title: String,
    body: String,
    content: @Composable () -> Unit = {},
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.businessBg)
                .padding(Spacing.s3),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 18.dp, tint = PantopusColors.business)
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Text(title, color = PantopusColors.appText, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            Text(body, color = PantopusColors.appTextSecondary, fontSize = 13.sp)
            content()
        }
    }
}

/** "Set up payouts first", with the way to the Payments screen for whoever may open it. */
@Composable
internal fun PayoutsFirst(
    canOpenPayouts: Boolean,
    onOpenPayouts: () -> Unit,
) {
    Notice(
        icon = PantopusIcon.Landmark,
        title = "Set up payouts first",
        body =
            if (canOpenPayouts) {
                "Connect a payout account so the money you ask for can reach this business."
            } else {
                "The business's owner needs to connect a payout account before anyone can ask for a payment."
            },
    ) {
        if (canOpenPayouts) {
            Text(
                text = "Set up payouts",
                color = PantopusColors.business,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                modifier =
                    Modifier
                        .padding(top = Spacing.s1)
                        .clip(RoundedCornerShape(Radii.sm))
                        .clickable(onClick = onOpenPayouts)
                        .padding(vertical = Spacing.s1)
                        .testTag("sendMoney.setUpPayouts"),
            )
        }
    }
}

// ─── The bill (named invoice and pay-link) ───────────────────────────

@Composable
private fun BillForm(
    viewModel: SendMoneyViewModel,
    hub: BusinessMoneyHubDto,
    tab: SendTab,
    onDismiss: () -> Unit,
) {
    val recipient by viewModel.recipient.collectAsStateWithLifecycle()
    val recipientQuery by viewModel.recipientQuery.collectAsStateWithLifecycle()
    val recipientOptions by viewModel.recipientOptions.collectAsStateWithLifecycle()
    val isSearchingRecipients by viewModel.isSearchingRecipients.collectAsStateWithLifecycle()
    val recipientSearchError by viewModel.recipientSearchError.collectAsStateWithLifecycle()
    val lineItems by viewModel.lineItems.collectAsStateWithLifecycle()
    val tax by viewModel.tax.collectAsStateWithLifecycle()
    val tipsOn by viewModel.tipsOn.collectAsStateWithLifecycle()
    val dueDate by viewModel.dueDate.collectAsStateWithLifecycle()
    val memo by viewModel.memo.collectAsStateWithLifecycle()
    val customerLabel by viewModel.customerLabel.collectAsStateWithLifecycle()
    val recipientEmail by viewModel.recipientEmail.collectAsStateWithLifecycle()
    val isSending by viewModel.isSending.collectAsStateWithLifecycle()
    val sendError by viewModel.sendError.collectAsStateWithLifecycle()
    val atShop by viewModel.atShop.collectAsStateWithLifecycle()

    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s4)) {
        if (tab == SendTab.Named) {
            LaunchedEffect(Unit) { if (recipient == null) viewModel.searchRecipients(immediately = true) }
            RecipientPicker(
                recipient = recipient,
                query = recipientQuery,
                options = recipientOptions,
                isSearching = isSearchingRecipients,
                error = recipientSearchError,
                onRetry = { viewModel.searchRecipients(immediately = true) },
                onQueryChange = viewModel::setRecipientQuery,
                onSelect = viewModel::selectRecipient,
                onClear = viewModel::clearRecipient,
            )
        } else {
            if (!hub.verifiedPublished) {
                Notice(
                    icon = PantopusIcon.Info,
                    title = "Pay-links need a verified business",
                    body = "A pay-link works once Pantopus has verified your business and its page is published.",
                )
            }
            Text(
                text =
                    if (atShop) {
                        "They scan the code at your shop and pay once, by card."
                    } else {
                        "A single-use link anyone can pay by card. Share it, or email it once."
                    },
                color = PantopusColors.appTextSecondary,
                fontSize = 13.sp,
            )
            PantopusTextField(
                label = "Who it's for (only your team sees this)",
                value = customerLabel,
                onValueChange = viewModel::setCustomerLabel,
                placeholder = "e.g. Maya, front porch",
                fieldTestTag = "sendMoney.customerLabel",
            )
            if (!atShop) {
                PantopusTextField(
                    label = "Email it (optional)",
                    value = recipientEmail,
                    onValueChange = viewModel::setRecipientEmail,
                    placeholder = "name@example.com",
                    keyboardType = KeyboardType.Email,
                    fieldTestTag = "sendMoney.email",
                )
            }
        }

        LineItemsEditor(
            lineItems = lineItems,
            onUpdate = viewModel::updateLineItem,
            onAdd = viewModel::addLineItem,
            onRemove = viewModel::removeLineItem,
        )

        if (hub.switches.invoiceTips) {
            PantopusTextField(
                label = "Sales tax (optional)",
                value = tax,
                onValueChange = viewModel::setTax,
                placeholder = "0.00",
                keyboardType = KeyboardType.Decimal,
                fieldTestTag = "sendMoney.tax",
            )
            MoneySwitchRow(
                title = "Accept tips",
                subtitle = "Your customer can add a tip when they pay.",
                checked = tipsOn,
                onCheckedChange = viewModel::setTipsOn,
                testTag = "sendMoney.tips",
            )
        }

        DueDateRow(date = dueDate, onPick = viewModel::setDueDate)

        PantopusTextField(
            label = "Memo (optional)",
            value = memo,
            onValueChange = viewModel::setMemo,
            placeholder = "Note to recipient…",
            fieldTestTag = "createInvoice.memo",
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        )

        val quote by viewModel.quote.collectAsStateWithLifecycle()
        SenderFeeLines(quote = quote)

        sendError?.let { error ->
            Text(
                text = error,
                color = PantopusColors.error,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.testTag("createInvoice.error"),
            )
        }

        PrimaryButton(
            title =
                when {
                    tab == SendTab.Named -> "Send invoice"
                    atShop -> "Show the code"
                    else -> "Make pay-link"
                },
            onClick = { viewModel.send(onSent = onDismiss) },
            isLoading = isSending,
            modifier = Modifier.fillMaxWidth().testTag("createInvoice.submit"),
        )
    }
}

@Composable
private fun LineItemsEditor(
    lineItems: List<InvoiceLineItemDraft>,
    onUpdate: (key: Long, description: String?, amount: String?, quantity: String?) -> Unit,
    onAdd: () -> Unit,
    onRemove: (Long) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        Text(
            text = "LINE ITEMS",
            color = PantopusColors.appTextSecondary,
            fontSize = 10.5.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.8.sp,
        )
        lineItems.forEach { item ->
            Column(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(Radii.md))
                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.md))
                        .background(PantopusColors.appSurface)
                        .padding(Spacing.s3),
                verticalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    PantopusTextField(
                        label = "Description",
                        value = item.description,
                        onValueChange = { onUpdate(item.key, it, null, null) },
                        placeholder = "What are you billing for?",
                        modifier = Modifier.weight(1f),
                        fieldTestTag = "createInvoice.description",
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    )
                    if (lineItems.size > 1) {
                        Box(
                            modifier =
                                Modifier
                                    .padding(top = 18.dp)
                                    .clickable { onRemove(item.key) }
                                    .testTag("createInvoice.removeLineItem"),
                        ) {
                            PantopusIconImage(
                                icon = PantopusIcon.Trash2,
                                contentDescription = "Remove line item",
                                size = 18.dp,
                                tint = PantopusColors.error,
                            )
                        }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    PantopusTextField(
                        label = "Amount ($)",
                        value = item.amount,
                        onValueChange = { onUpdate(item.key, null, it, null) },
                        placeholder = "0.00",
                        keyboardType = KeyboardType.Decimal,
                        modifier = Modifier.weight(1f),
                        fieldTestTag = "createInvoice.amount",
                    )
                    PantopusTextField(
                        label = "Qty",
                        value = item.quantity,
                        onValueChange = { onUpdate(item.key, null, null, it) },
                        placeholder = "1",
                        keyboardType = KeyboardType.Number,
                        modifier = Modifier.width(84.dp),
                    )
                }
            }
        }
        Row(
            modifier = Modifier.clickable(onClick = onAdd).testTag("createInvoice.addLineItem"),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            PantopusIconImage(icon = PantopusIcon.PlusCircle, contentDescription = null, size = 18.dp, tint = PantopusColors.business)
            Text(text = "Add line item", color = PantopusColors.business, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}

private val DUE_FORMAT: DateTimeFormatter = DateTimeFormatter.ofPattern("EEE, MMM d, yyyy", Locale.US)

/** The due date, picked with the system date picker (today onward); never typed. */
@Composable
internal fun DueDateRow(
    date: LocalDate?,
    onPick: (LocalDate?) -> Unit,
) {
    var picking by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Text(text = "Due date (optional)", color = PantopusColors.appTextSecondary, fontSize = 12.sp)
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.md))
                    .background(PantopusColors.appSurface)
                    .clickable { picking = true }
                    .padding(horizontal = Spacing.s3)
                    .testTag("createInvoice.dueDate"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(icon = PantopusIcon.Calendar, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextSecondary)
            Text(
                text = date?.format(DUE_FORMAT) ?: "Choose a date",
                color = if (date == null) PantopusColors.appTextMuted else PantopusColors.appText,
                fontSize = 14.sp,
                modifier = Modifier.weight(1f),
            )
            if (date != null) {
                Box(
                    modifier =
                        Modifier
                            .clip(RoundedCornerShape(Radii.pill))
                            .clickable { onPick(null) }
                            .padding(Spacing.s1)
                            .testTag("createInvoice.dueDate.clear"),
                ) {
                    PantopusIconImage(
                        icon = PantopusIcon.X,
                        contentDescription = "Clear due date",
                        size = 14.dp,
                        tint = PantopusColors.appTextSecondary,
                    )
                }
            }
        }
    }
    if (picking) {
        FutureDatePickerDialog(
            initial = date,
            onSelect = {
                onPick(it)
                picking = false
            },
            onDismiss = { picking = false },
            confirmLabel = "Done",
        )
    }
}

// ─── A pay-link, made ────────────────────────────────────────────────

@Composable
private fun MadeLinkPanel(
    link: MadePayLink,
    atShop: Boolean,
    onCopied: () -> Unit,
    onAnother: (() -> Unit)?,
    onDone: () -> Unit,
) {
    var showQr by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3), modifier = Modifier.testTag("sendMoney.madeLink")) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            PantopusIconImage(icon = PantopusIcon.CheckCircle, contentDescription = null, size = 20.dp, tint = PantopusColors.success)
            Text(
                "${if (atShop) "Scan to pay" else "Pay-link ready"} · ${link.totalText}",
                color = PantopusColors.appText,
                fontSize = 16.sp,
                fontWeight = FontWeight.Bold,
            )
        }
        if (!atShop) {
            Text(
                link.url,
                color = PantopusColors.appTextSecondary,
                fontSize = 13.sp,
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(Radii.md))
                        .background(PantopusColors.appSurfaceSunken)
                        .padding(Spacing.s3)
                        .testTag("sendMoney.madeLink.url"),
            )
            LinkActions(url = link.url, onCopied = onCopied, onShowQr = { showQr = !showQr }, testTagPrefix = "sendMoney.madeLink")
            link.emailLine?.let {
                Text(
                    it,
                    color = if (link.emailSent) PantopusColors.success else PantopusColors.warning,
                    fontSize = 13.sp,
                    modifier = Modifier.testTag("sendMoney.madeLink.email"),
                )
            }
        }
        if (showQr || atShop) {
            QrPlate(url = link.url, modifier = Modifier.align(Alignment.CenterHorizontally))
        }
        PrimaryButton(title = "Done", onClick = onDone, modifier = Modifier.fillMaxWidth().testTag("sendMoney.madeLink.done"))
        onAnother?.let { GhostButton(title = "Make another", onClick = it, modifier = Modifier.fillMaxWidth()) }
    }
}

@Composable
private fun QrPlate(
    url: String,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier =
            modifier
                .size(232.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .padding(Spacing.s3),
    ) {
        QrCanvas(url = url, modifier = Modifier.fillMaxWidth().aspectRatio(1f).testTag("money.qr"))
    }
}

// ─── The counter QR ──────────────────────────────────────────────────

@Composable
private fun CounterQrPanel(
    viewModel: SendMoneyViewModel,
    hub: BusinessMoneyHubDto,
    onCopied: () -> Unit,
    payoutsFirst: @Composable () -> Unit,
) {
    val counter by viewModel.counter.collectAsStateWithLifecycle()
    val error by viewModel.counterError.collectAsStateWithLifecycle()
    val saving by viewModel.counterSaving.collectAsStateWithLifecycle()
    val current = counter
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3), modifier = Modifier.testTag("sendMoney.counter")) {
        Text(
            "Customers scan this at your counter, type the amount and pay by card.",
            color = PantopusColors.appTextSecondary,
            fontSize = 13.sp,
        )
        when {
            current != null ->
                CounterQrBody(current, hub, saving, onCopied, onTips = viewModel::setCounterTips, payoutsFirst = payoutsFirst)
            error != null -> Unit
            else ->
                Shimmer(width = 232.dp, height = 232.dp, cornerRadius = Radii.lg, modifier = Modifier.align(Alignment.CenterHorizontally))
        }
        error?.let {
            Text(it, color = PantopusColors.error, fontSize = 13.sp, modifier = Modifier.testTag("sendMoney.counter.error"))
            if (current == null) TextButton(onClick = viewModel::loadCounter) { Text("Try again") }
        }
    }
}

@Composable
private fun CounterQrBody(
    counter: CounterQrDto,
    hub: BusinessMoneyHubDto,
    saving: Boolean,
    onCopied: () -> Unit,
    onTips: (Boolean) -> Unit,
    payoutsFirst: @Composable () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        when {
            counter.ready -> Unit
            // Home's "Take payment" opens here: without payouts the same card as the other ways to be paid (lead ruling L44).
            !hub.payoutsReady -> payoutsFirst()
            else -> counter.notReadyText?.let { Notice(icon = PantopusIcon.Info, title = "Not ready yet", body = it) }
        }
        val url = counter.url
        if (url != null) {
            QrPlate(url = url, modifier = Modifier.align(Alignment.CenterHorizontally))
            Text(
                url,
                color = PantopusColors.appTextSecondary,
                fontSize = 12.5.sp,
                modifier = Modifier.align(Alignment.CenterHorizontally).testTag("sendMoney.counter.url"),
            )
            LinkActions(
                url = url,
                onCopied = onCopied,
                modifier = Modifier.align(Alignment.CenterHorizontally),
                testTagPrefix = "sendMoney.counter",
            )
            GhostButton(
                title = "Save QR to print",
                onClick = { scope.launch { saveQrToPhotos(context, url, "pantopus-counter-qr") } },
                modifier = Modifier.fillMaxWidth().testTag("sendMoney.counter.save"),
            )
        }
        if (counter.tipsAvailable) {
            HorizontalDivider(color = PantopusColors.appBorderSubtle)
            MoneySwitchRow(
                title = "Ask for a tip",
                subtitle = "After the amount, the customer picks a tip or no tip.",
                checked = counter.tipsOn,
                onCheckedChange = onTips,
                enabled = hub.canManage && !saving,
                testTag = "sendMoney.counter.tips",
            )
        }
    }
}

// ─── Recipient picker (named invoice) ────────────────────────────────

/**
 * The invoice's recipient, picked from the people this crew already knows
 * (`GET …/invoice-recipients`); their id is what's sent. Mirrors iOS
 * `CreateBusinessInvoiceSheet.recipientSection` and the web `InvoicesTab`.
 */
@Composable
internal fun RecipientPicker(
    recipient: InvoiceRecipientDto?,
    query: String,
    options: List<InvoiceRecipientDto>,
    isSearching: Boolean,
    error: String?,
    onRetry: () -> Unit,
    onQueryChange: (String) -> Unit,
    onSelect: (InvoiceRecipientDto) -> Unit,
    onClear: () -> Unit,
    /** Said when nobody matches; a quote's picker says it for quotes. */
    noOne: String =
        "No one found. You can invoice your customers, people you’ve invoiced, booked or worked for, " +
            "people who messaged your business, and your connections.",
) {
    if (recipient != null) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(text = "Recipient", color = PantopusColors.appTextSecondary, fontSize = 12.sp)
                Text(text = "*", color = PantopusColors.error, fontSize = 12.sp)
            }
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(Radii.md))
                        .background(PantopusColors.appSurface)
                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.md))
                        .padding(Spacing.s3)
                        .testTag("createInvoice.recipient.chosen"),
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                RecipientInitials(recipient.name)
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = recipient.name,
                        color = PantopusColors.appText,
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                    )
                    MadeUpUsername.handle(recipient.username)?.let { handle ->
                        Text(text = handle, color = PantopusColors.appTextSecondary, fontSize = 11.5.sp, maxLines = 1)
                    }
                }
                Box(
                    modifier =
                        Modifier
                            .clip(RoundedCornerShape(Radii.pill))
                            .clickable(onClick = onClear)
                            .padding(Spacing.s2)
                            .testTag("createInvoice.recipient.change"),
                ) {
                    PantopusIconImage(
                        icon = PantopusIcon.X,
                        contentDescription = "Change recipient",
                        size = 16.dp,
                        tint = PantopusColors.appTextSecondary,
                    )
                }
            }
        }
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        PantopusTextField(
            label = "Recipient",
            value = query,
            onValueChange = onQueryChange,
            placeholder = "Search people you know",
            isRequired = true,
            fieldTestTag = "createInvoice.recipient",
        )
        // While typing, the first tap on a person only puts the keyboard away.
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .firstTapClosesKeyboard()
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorderSubtle, RoundedCornerShape(Radii.md)),
        ) {
            if (error != null) {
                Text(text = error, color = PantopusColors.error, modifier = Modifier.padding(Spacing.s3))
                TextButton(onClick = onRetry) { Text("Try again") }
            } else if (options.isEmpty()) {
                Text(
                    text = if (isSearching) "Searching…" else noOne,
                    color = PantopusColors.appTextMuted,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(Spacing.s3).testTag("createInvoice.recipient.empty"),
                )
            } else {
                options.forEachIndexed { index, person ->
                    Row(
                        modifier =
                            Modifier
                                .fillMaxWidth()
                                .clickable { onSelect(person) }
                                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                                .testTag("createInvoice.recipient.option"),
                        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RecipientInitials(person.name)
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = person.name,
                                color = PantopusColors.appText,
                                fontSize = 13.5.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                            )
                            Text(
                                text =
                                    listOfNotNull(MadeUpUsername.handle(person.username), relationLabel(person.relation))
                                        .filter { it.isNotEmpty() }
                                        .joinToString(" · "),
                                color = PantopusColors.appTextSecondary,
                                fontSize = 11.5.sp,
                                maxLines = 1,
                            )
                        }
                    }
                    if (index < options.lastIndex) {
                        HorizontalDivider(thickness = 1.dp, color = PantopusColors.appBorderSubtle)
                    }
                }
            }
        }
    }
}

@Composable
private fun RecipientInitials(name: String) {
    Box(
        modifier = Modifier.size(32.dp).clip(RoundedCornerShape(Radii.pill)).background(PantopusColors.business),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = name.take(1).uppercase(),
            color = PantopusColors.appTextInverse,
            fontSize = 12.sp,
            fontWeight = FontWeight.Bold,
        )
    }
}

/** The row's second line after the username. */
private fun relationLabel(relation: String): String =
    when (relation) {
        "invoiced" -> "Invoiced before"
        "customer" -> "Your customer"
        "booked" -> "Booked with you"
        "hired" -> "Hired you"
        "messaged" -> "Messaged you"
        "connection" -> "Your connection"
        else -> ""
    }

// ─── What the money comes to (money loop, Dec 3) ─────────────────────

/** The server's tag suffix for each quote line: `createInvoice.fee.<suffix>`, as on the iPhone. */
private fun feeLineTag(key: String): String =
    when (key) {
        "customer_pays" -> "customerPays"
        "pantopus_fee" -> "pantopusKeeps"
        "card_fee" -> "cardFee"
        "you_get" -> "youGet"
        else -> key
    }

/**
 * What the customer pays, what Pantopus keeps and why, the card fee and what reaches the business, then when it is
 * paid out: the server's lines in its order. Nothing shows until a line of the bill is complete. A newer quote on its
 * way dims the last one; a failed one says so in a line.
 */
@Composable
internal fun SenderFeeLines(
    quote: SendQuoteUi,
    tagPrefix: String = "createInvoice",
) {
    val shown = quote.quote
    if (shown == null) {
        if (quote.error != null) {
            Text(
                text = quote.error,
                color = PantopusColors.appTextSecondary,
                fontSize = 13.sp,
                modifier = Modifier.testTag("$tagPrefix.feesError"),
            )
        }
        return
    }
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.appSurfaceSunken)
                .padding(Spacing.s3)
                .alpha(if (quote.loading) 0.55f else 1f)
                .testTag("$tagPrefix.fees"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        shown.lines.forEach { line ->
            val total = line.key == "you_get"
            Row(
                modifier = Modifier.fillMaxWidth().testTag("$tagPrefix.fee.${feeLineTag(line.key)}"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = line.label,
                    color = if (total) PantopusColors.appText else PantopusColors.appTextSecondary,
                    fontSize = 14.sp,
                    fontWeight = if (total) FontWeight.Bold else FontWeight.Normal,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    text = line.text,
                    color = PantopusColors.appText,
                    fontSize = 14.sp,
                    fontWeight = if (total) FontWeight.Bold else FontWeight.Medium,
                )
            }
        }
        shown.payoutText?.takeIf { it.isNotBlank() }?.let { payout ->
            Text(
                text = payout,
                color = PantopusColors.appTextSecondary,
                fontSize = 12.5.sp,
                modifier = Modifier.testTag("$tagPrefix.fee.payout"),
            )
        }
    }
}
