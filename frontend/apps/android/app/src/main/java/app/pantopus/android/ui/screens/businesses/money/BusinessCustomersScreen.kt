@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.businesses.money

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.businesses.BusinessCustomerDto
import app.pantopus.android.data.api.models.businesses.BusinessCustomerHistoryItemDto
import app.pantopus.android.data.api.models.businesses.InvoiceRecipientDto
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.LocalHostedInTab
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.StatusChip
import app.pantopus.android.ui.components.StatusChipVariant
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.components.actionAccent
import app.pantopus.android.ui.components.firstTapClosesKeyboard
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.businesses.quotes.QuoteSheet
import app.pantopus.android.ui.screens.businesses.quotes.QuoteSheetViewModel
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** Test tag on People you know's root. */
const val BUSINESS_CUSTOMERS_TAG = "businessCustomers.screen"

private const val LOCK_NOTE =
    "You see a first name, how each person first found you and what they bought. Never a last name, address, phone or " +
        "email. Someone who hides from you leaves this list."

/**
 * People you know (board M3): search, the chips with their counts, the list and its privacy note. A row opens the
 * person's history; a paid row there opens the payment; "Send invoice" opens the send sheet with them picked.
 *
 * Wave F §5.3 — the CRM: quick tag chips, tags and a repeat badge on each row, the team's private tags and note in the
 * history sheet, quotes in the timeline, and Message / Send quote / Send invoice by permission. Dollar figures show
 * only when the server sends them (`finance.view`).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BusinessCustomersScreen(
    canOpenPayouts: Boolean,
    onBack: () -> Unit,
    onOpenPayouts: () -> Unit,
    /** Wave F: may edit tags and the note (insights.view and inbox.reply, or owner/admin); the server may say otherwise. */
    canEditMeta: Boolean = false,
    /** Wave F: may write to a customer as the business ("Message"). */
    canMessage: Boolean = false,
    /** Wave F: opens a chat room as the business: (`roomId`, first name). */
    onOpenChat: (String, String) -> Unit = { _, _ -> },
    viewModel: BusinessCustomersViewModel = hiltViewModel(),
    sendViewModel: SendMoneyViewModel = hiltViewModel(),
    paymentViewModel: BusinessPaymentDetailViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val filter by viewModel.filter.collectAsStateWithLifecycle()
    val query by viewModel.query.collectAsStateWithLifecycle()
    val history by viewModel.history.collectAsStateWithLifecycle()
    val hub by viewModel.hub.collectAsStateWithLifecycle()
    val tag by viewModel.tag.collectAsStateWithLifecycle()
    val serverCanEdit by viewModel.serverCanEditMeta.collectAsStateWithLifecycle()
    val metaSave by viewModel.metaSave.collectAsStateWithLifecycle()
    val mayEditMeta = serverCanEdit ?: canEditMeta
    val toast = remember { ToastController() }
    var showSend by remember { mutableStateOf(false) }
    var quoteFor by remember { mutableStateOf<BusinessCustomerDto?>(null) }

    LaunchedEffect(Unit) { viewModel.load() }
    LaunchedEffect(Unit) {
        sendViewModel.sent.collect {
            toast.success(it)
            viewModel.refresh()
        }
    }
    LaunchedEffect(Unit) { viewModel.notices.collect { toast.info(it) } }
    LaunchedEffect(Unit) {
        viewModel.chats.collect { (roomId, name) ->
            viewModel.closeHistory()
            onOpenChat(roomId, name)
        }
    }

    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag(BUSINESS_CUSTOMERS_TAG)) {
        Column(Modifier.fillMaxSize()) {
            ContentDetailTopBar(title = "People you know", onBack = onBack)
            LazyColumn(
                modifier = Modifier.fillMaxSize().firstTapClosesKeyboard().testTag("businessCustomers.list"),
                contentPadding = PaddingValues(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3, bottom = Spacing.s10),
                verticalArrangement = Arrangement.spacedBy(Spacing.s3),
            ) {
                item("intro") {
                    val loaded = state as? BusinessCustomersUiState.Loaded
                    Text(
                        text =
                            buildString {
                                append("Everyone who has paid, booked or joined something with you.")
                                loaded?.let {
                                    append(" ${it.counts.all} ${if (it.counts.all == 1) "person" else "people"}, ")
                                    append("${it.counts.new} new this month.")
                                }
                            },
                        color = PantopusColors.appTextSecondary,
                        fontSize = 15.sp,
                    )
                }
                item("search") { CustomerSearchField(value = query, onChange = viewModel::setQuery) }
                item("chips") {
                    val counts = (state as? BusinessCustomersUiState.Loaded)?.counts
                    Row(
                        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                    ) {
                        CustomerFilter.entries.forEach { option ->
                            FilterChip(
                                label = counts?.let { "${option.label} · ${option.count(it)}" } ?: option.label,
                                selected = option == filter,
                                tag = "businessCustomers.chip.${option.key}",
                                onClick = { viewModel.setFilter(option) },
                            )
                        }
                    }
                }
                // Wave F: the business's own tags, once it has used some (or while one is picked).
                val tagsUsed = (state as? BusinessCustomersUiState.Loaded)?.tagsUsed.orEmpty()
                if (tagsUsed.isNotEmpty() || tag != null) {
                    item("tagChips") {
                        Row(
                            modifier =
                                Modifier.fillMaxWidth().horizontalScroll(
                                    rememberScrollState(),
                                ).testTag("businessCustomers.tagChips"),
                            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            PantopusIconImage(
                                icon = PantopusIcon.Tag,
                                contentDescription = "Tags",
                                size = 16.dp,
                                tint = PantopusColors.appTextSecondary,
                            )
                            // The picked tag stays a chip even when no one on this page carries it any more.
                            val picked = tag
                            val shown =
                                if (picked != null && tagsUsed.none { it.equals(picked, ignoreCase = true) }) {
                                    listOf(picked) + tagsUsed
                                } else {
                                    tagsUsed
                                }
                            shown.forEach { name ->
                                FilterChip(
                                    label = name,
                                    selected = name.equals(tag, ignoreCase = true),
                                    tag = "businessCustomers.tagChip.$name",
                                    onClick = { viewModel.setTag(name) },
                                )
                            }
                        }
                    }
                }
                customerItems(
                    state = state,
                    query = query,
                    onOpen = viewModel::openHistory,
                    onMore = viewModel::loadMore,
                    onRetry = viewModel::refresh,
                )
                item("lock") {
                    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3), modifier = Modifier.padding(top = Spacing.s2)) {
                        PantopusIconImage(
                            icon = PantopusIcon.Lock,
                            contentDescription = null,
                            size = 16.dp,
                            tint = PantopusColors.appTextSecondary,
                        )
                        Text(
                            LOCK_NOTE,
                            color = PantopusColors.appTextSecondary,
                            fontSize = 14.sp,
                            modifier = Modifier.testTag("businessCustomers.lockNote"),
                        )
                    }
                }
            }
        }
        ToastHost(controller = toast)
    }

    if (history != CustomerHistoryState.Hidden) {
        ModalBottomSheet(
            modifier = Modifier.sheetKeyboardRules(),
            onDismissRequest = viewModel::closeHistory,
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = PantopusColors.appBg,
        ) {
            HistorySheet(
                state = history,
                canSend = hub?.canManage == true,
                canEditMeta = mayEditMeta,
                metaSave = metaSave,
                onSaveMeta = viewModel::saveMeta,
                onMessage = viewModel::message.takeIf { canMessage },
                onSendQuote =
                    (
                        { customer: BusinessCustomerDto ->
                            viewModel.closeHistory()
                            quoteFor = customer
                        }
                    ).takeIf { hub?.canQuote == true },
                onOpenChat = { roomId, name ->
                    viewModel.closeHistory()
                    onOpenChat(roomId, name)
                },
                onRetry = viewModel::retryHistory,
                onOpenPayment = paymentViewModel::open,
                onSendInvoice = { customer ->
                    viewModel.closeHistory()
                    sendViewModel.open(
                        SendTab.Named,
                        prefill =
                            InvoiceRecipientDto(
                                id = customer.userId,
                                name = customer.firstName ?: "Customer",
                                username = "",
                                relation = "customer",
                            ),
                    )
                    showSend = true
                },
            )
        }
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
    quoteFor?.let { customer ->
        val sheet: QuoteSheetViewModel = hiltViewModel(key = "customersQuoteSheet")
        LaunchedEffect(customer.userId) { sheet.open(viewModel.business, customer.userId, customer.firstName ?: "Customer", change = null) }
        ModalBottomSheet(
            modifier = Modifier.sheetKeyboardRules(),
            onDismissRequest = { quoteFor = null },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = PantopusColors.appBg,
        ) {
            QuoteSheet(
                viewModel = sheet,
                taxOffered = hub?.switches?.invoiceTips == true,
                canOpenPayouts = canOpenPayouts,
                onOpenPayouts = {
                    quoteFor = null
                    onOpenPayouts()
                },
                onSent = {
                    quoteFor = null
                    toast.success("Quote sent.")
                    viewModel.refresh()
                },
            )
        }
    }
    PaymentDetailSheetHost(viewModel = paymentViewModel, onRefunded = {
        toast.success(it)
        viewModel.retryHistory()
    })
}

/** The list's loading, error, empty and loaded rows, by [state]. */
private fun LazyListScope.customerItems(
    state: BusinessCustomersUiState,
    query: String,
    onOpen: (BusinessCustomerDto) -> Unit,
    onMore: () -> Unit,
    onRetry: () -> Unit,
) {
    when (state) {
        BusinessCustomersUiState.Loading ->
            item("loading") {
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    repeat(4) {
                        Shimmer(width = 320.dp, height = 84.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
                    }
                }
            }
        is BusinessCustomersUiState.Error ->
            item("error") {
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    Text(state.message, color = PantopusColors.error, fontSize = 14.sp)
                    TextButton(onClick = onRetry) { Text("Try again") }
                }
            }
        is BusinessCustomersUiState.Loaded ->
            if (state.customers.isEmpty()) {
                item("empty") {
                    EmptyState(
                        icon = PantopusIcon.Users,
                        headline = if (query.isBlank()) "No one here yet" else "No one by that name",
                        subcopy =
                            if (query.isBlank()) {
                                "People appear here once they pay, book or join something with you."
                            } else {
                                "Search matches the start of a first name."
                            },
                        tint = PantopusColors.businessBg,
                        accent = PantopusColors.business,
                        modifier = Modifier.heightIn(max = 320.dp).testTag("businessCustomers.empty"),
                    )
                }
            } else {
                item("rows") {
                    MoneyCard(modifier = Modifier.testTag("businessCustomers.rows")) {
                        state.customers.forEachIndexed { index, customer ->
                            if (index > 0) HorizontalDivider(color = PantopusColors.appBorderSubtle)
                            CustomerRow(customer, onOpen = { onOpen(customer) })
                        }
                    }
                    if (state.hasMore && state.pageError == null) {
                        TextButton(onClick = onMore, modifier = Modifier.testTag("businessCustomers.more")) {
                            Text("Show more", color = PantopusColors.business, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
                state.pageError?.let { message ->
                    item("pageError") {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(message, color = PantopusColors.error, fontSize = 13.sp, modifier = Modifier.weight(1f))
                            TextButton(onClick = onMore) { Text("Try again") }
                        }
                    }
                }
            }
    }
}

@Composable
private fun CustomerSearchField(
    value: String,
    onChange: (String) -> Unit,
) {
    Row(
        modifier =
            Modifier
                .keepsKeyboard()
                .fillMaxWidth()
                .heightIn(min = 44.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .padding(horizontal = Spacing.s3),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PantopusIconImage(icon = PantopusIcon.Search, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextSecondary)
        BasicTextField(
            value = value,
            onValueChange = onChange,
            singleLine = true,
            textStyle = PantopusTextStyle.body.copy(color = PantopusColors.appText),
            cursorBrush = SolidColor(PantopusColors.business),
            keyboardOptions = KeyboardOptions(KeyboardCapitalization.Words, autoCorrectEnabled = false, imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { defaultKeyboardAction(ImeAction.Done) }),
            modifier = Modifier.weight(1f).testTag("businessCustomers.search"),
            decorationBox = { inner ->
                if (value.isEmpty()) Text("Search by first name", style = PantopusTextStyle.body, color = PantopusColors.appTextMuted)
                inner()
            },
        )
        if (value.isNotEmpty()) {
            Box(
                modifier =
                    Modifier
                        .size(22.dp)
                        .clip(CircleShape)
                        .background(PantopusColors.appSurfaceSunken)
                        .clickable { onChange("") }
                        .semantics { contentDescription = "Clear search" },
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(icon = PantopusIcon.X, contentDescription = null, size = 12.dp, tint = PantopusColors.appTextSecondary)
            }
        }
    }
}

@Composable
private fun FilterChip(
    label: String,
    selected: Boolean,
    tag: String,
    onClick: () -> Unit,
) {
    val lit = actionAccent()
    Text(
        text = label,
        color = if (selected) lit else PantopusColors.appText,
        fontSize = 15.sp,
        fontWeight = FontWeight.SemiBold,
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(
                    when {
                        !selected -> Color.Transparent
                        LocalHostedInTab.current -> PantopusColors.businessBg
                        else -> PantopusColors.infoBg
                    },
                )
                .border(1.dp, if (selected) lit else PantopusColors.appTextSecondary, RoundedCornerShape(Radii.pill))
                .clickable(onClick = onClick)
                .padding(horizontal = Spacing.s4, vertical = Spacing.s2)
                .testTag(tag),
    )
}

/** The avatar's tint for a first name: one of the identity tints, the same for the same name. */
private fun avatarTint(name: String): Pair<Color, Color> {
    val tints =
        listOf(
            PantopusColors.infoBg to PantopusColors.info,
            PantopusColors.successBg to PantopusColors.success,
            PantopusColors.errorBg to PantopusColors.error,
            PantopusColors.warningBg to PantopusColors.warning,
            PantopusColors.businessBg to PantopusColors.business,
            PantopusColors.homeBg to PantopusColors.home,
        )
    return tints[Math.floorMod(name.hashCode(), tints.size)]
}

@Composable
private fun Initial(name: String) {
    val (bg, fg) = avatarTint(name)
    Box(modifier = Modifier.size(48.dp).clip(CircleShape).background(bg), contentAlignment = Alignment.Center) {
        Text(name.take(1).uppercase(), color = fg, fontSize = 17.sp, fontWeight = FontWeight.Bold)
    }
}

/** "Pantopus · the task board" or "You brought them · your invoice"; with no way known, who brought them alone. */
@Composable
private fun WayBadge(customer: BusinessCustomerDto) {
    val pantopus = customer.broughtBy == "pantopus"
    val way =
        customer.wayText
            ?: MoneyText.wayLabel(customer.wayIn, customer.firstFeature).takeIf { customer.wayIn != null || customer.firstFeature != null }
    StatusChip(
        text = listOfNotNull(if (pantopus) "Pantopus" else "You brought them", way).joinToString(" · "),
        variant = if (pantopus) StatusChipVariant.Info else StatusChipVariant.Neutral,
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CustomerRow(
    customer: BusinessCustomerDto,
    onOpen: () -> Unit,
) {
    val name = customer.firstName ?: "Customer"
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clickable(onClick = onOpen)
                .padding(vertical = Spacing.s3)
                .testTag("businessCustomers.row.${customer.userId}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        Initial(name)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                Text(
                    name,
                    color = PantopusColors.appText,
                    fontSize = 17.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.weight(1f, fill = false),
                )
                // Wave F: a repeat customer's badge.
                if (customer.paidCount >= 2) {
                    StatusChip(text = "${customer.paidCount} visits", variant = StatusChipVariant.Success)
                }
            }
            Text(
                // The dollar total only when the server sends it (finance.view); everyone else sees the count.
                listOfNotNull("${customer.paidCount} paid", customer.paidText, customer.lastText).joinToString(" · "),
                color = PantopusColors.appTextSecondary,
                fontSize = 14.sp,
            )
            // The chip may take the whole line: "since" goes under it then.
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                verticalArrangement = Arrangement.spacedBy(Spacing.s1),
            ) {
                WayBadge(customer)
                MoneyText.sinceLabel(customer.firstMet)?.let {
                    Text(
                        "since $it",
                        color = PantopusColors.appTextSecondary,
                        fontSize = 13.sp,
                        modifier = Modifier.align(Alignment.CenterVertically),
                    )
                }
            }
            customer.tags?.takeIf { it.isNotEmpty() }?.let { TagPills(it, onRemove = null, max = 3) }
        }
    }
}

// ─── History sheet ───────────────────────────────────────────────────

@Composable
private fun HistorySheet(
    state: CustomerHistoryState,
    canSend: Boolean,
    canEditMeta: Boolean,
    metaSave: CustomerMetaSave,
    onSaveMeta: (BusinessCustomerDto, List<String>, String) -> Unit,
    onMessage: ((BusinessCustomerDto) -> Unit)?,
    onSendQuote: ((BusinessCustomerDto) -> Unit)?,
    onOpenChat: (String, String) -> Unit,
    onRetry: () -> Unit,
    onOpenPayment: (String) -> Unit,
    onSendInvoice: (BusinessCustomerDto) -> Unit,
) {
    val customer =
        when (state) {
            is CustomerHistoryState.Loading -> state.customer
            is CustomerHistoryState.Error -> state.customer
            is CustomerHistoryState.Loaded -> state.history.customer
            CustomerHistoryState.Hidden -> return
        }
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .navigationBarsPadding()
                .padding(Spacing.s4)
                .testTag("businessCustomers.history"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        HistoryHeader(customer)
        // Wave F: Message, Send quote and Send invoice, each only for someone who may.
        HistoryActions(
            onMessage = onMessage?.let { { it(customer) } },
            onSendQuote = onSendQuote?.let { { it(customer) } },
            onSendInvoice = { onSendInvoice(customer) }.takeIf { canSend && customer.canInvoice },
        )
        if (state is CustomerHistoryState.Loaded) {
            CustomerMetaSection(
                customer = customer,
                canEdit = canEditMeta,
                save = metaSave,
                onSave = { tags, note -> onSaveMeta(customer, tags, note) },
            )
        }
        MoneySectionHeader(title = "History")
        when (state) {
            is CustomerHistoryState.Loading ->
                repeat(3) { Shimmer(width = 320.dp, height = 48.dp, cornerRadius = Radii.md, modifier = Modifier.fillMaxWidth()) }
            is CustomerHistoryState.Error -> {
                Text(state.message, color = PantopusColors.error, fontSize = 14.sp)
                TextButton(onClick = onRetry) { Text("Try again") }
            }
            is CustomerHistoryState.Loaded ->
                if (state.history.history.isEmpty()) {
                    Text("Nothing yet.", color = PantopusColors.appTextSecondary, fontSize = 14.sp)
                } else {
                    HistoryTimeline(
                        items = state.history.history,
                        onOpenChat = { room -> onOpenChat(room, customer.firstName ?: "Customer") },
                        onOpenPayment = onOpenPayment,
                    )
                }
            CustomerHistoryState.Hidden -> Unit
        }
        Spacer(Modifier.height(Spacing.s6))
    }
}

private val OPENABLE = setOf("paid", "refunded")

/** The person at the top of the sheet: their initial, first name, what they paid (money only with finance) and way in. */
@Composable
private fun HistoryHeader(customer: BusinessCustomerDto) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        Initial(customer.firstName ?: "Customer")
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Text(customer.firstName ?: "Customer", color = PantopusColors.appText, fontSize = 18.sp, fontWeight = FontWeight.Bold)
            Text(
                listOfNotNull(
                    "${customer.paidCount} paid",
                    customer.paidText,
                    MoneyText.sinceLabel(customer.firstMet)?.let { "since $it" },
                ).joinToString(" · "),
                color = PantopusColors.appTextSecondary,
                fontSize = 13.sp,
            )
            WayBadge(customer)
        }
    }
}

/** Wave F: Message and Send quote side by side, Send invoice under them; each only when given. */
@Composable
private fun HistoryActions(
    onMessage: (() -> Unit)?,
    onSendQuote: (() -> Unit)?,
    onSendInvoice: (() -> Unit)?,
) {
    if (onMessage != null || onSendQuote != null) {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.fillMaxWidth()) {
            onMessage?.let {
                SheetAction("Message", PantopusIcon.MessageCircle, it, "businessCustomers.history.message", Modifier.weight(1f))
            }
            onSendQuote?.let {
                SheetAction("Send quote", PantopusIcon.FileText, it, "businessCustomers.history.sendQuote", Modifier.weight(1f))
            }
        }
    }
    if (onSendInvoice != null) {
        PrimaryButton(
            title = "Send invoice",
            onClick = onSendInvoice,
            modifier = Modifier.fillMaxWidth().testTag("businessCustomers.history.sendInvoice"),
        )
    }
}

/** The dealings, newest first: a quote opens its chat (Wave F), a paid row its payment for someone who sees money. */
@Composable
private fun HistoryTimeline(
    items: List<BusinessCustomerHistoryItemDto>,
    onOpenChat: (String) -> Unit,
    onOpenPayment: (String) -> Unit,
) {
    MoneyCard {
        items.forEachIndexed { index, item ->
            if (index > 0) HorizontalDivider(color = PantopusColors.appBorderSubtle)
            // A payment opens only for someone who sees money: the server leaves amounts out otherwise.
            val paymentId =
                item.paymentId?.takeIf {
                    item.status in OPENABLE && (item.amountCents != null || item.amountText != null)
                }
            val room = item.chatRoomId?.takeIf { item.kind == "quote" && it.isNotBlank() }
            val open: (() -> Unit)? =
                when {
                    room != null -> {
                        { onOpenChat(room) }
                    }
                    paymentId != null -> {
                        { onOpenPayment(paymentId) }
                    }
                    else -> null
                }
            HistoryRow(item, onOpen = open, openLabel = if (room != null) "Open the chat" else "Open payment")
        }
    }
}

/** An outlined action in the history sheet (Message, Send quote). */
@Composable
private fun SheetAction(
    title: String,
    icon: PantopusIcon,
    onClick: () -> Unit,
    tag: String,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier =
            modifier
                .heightIn(min = 44.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .border(1.dp, PantopusColors.business, RoundedCornerShape(Radii.lg))
                .clickable(onClick = onClick)
                .padding(horizontal = Spacing.s3, vertical = 10.dp)
                .testTag(tag),
        horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 16.dp, tint = PantopusColors.business)
        Text(title, color = PantopusColors.business, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun HistoryRow(
    item: BusinessCustomerHistoryItemDto,
    onOpen: (() -> Unit)?,
    openLabel: String = "Open payment",
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .then(if (onOpen != null) Modifier.clickable(onClick = onOpen) else Modifier)
                .padding(vertical = Spacing.s2)
                .testTag("businessCustomers.history.row"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(item.what, color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            // Tips and refunds are dollars too: drawn only on a row that carries its amount (finance.view, F-INV-4).
            val hasMoney = item.amountCents != null || item.amountText != null
            val extras =
                listOfNotNull(
                    MoneyText.dayLabel(item.at),
                    item.tipCents?.takeIf { hasMoney && it > 0 }?.let { "tip ${MoneyText.money(it)}" },
                    item.refundedCents?.takeIf { hasMoney && it > 0 }?.let { "${MoneyText.money(it)} refunded" },
                )
            Text(extras.joinToString(" · "), color = PantopusColors.appTextSecondary, fontSize = 12.5.sp)
        }
        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            item.amountText?.let { Text(it, color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.Bold) }
            HistoryStatus(item.status)
        }
        if (onOpen != null) {
            PantopusIconImage(
                icon = PantopusIcon.ChevronRight,
                contentDescription = openLabel,
                size = 16.dp,
                tint = PantopusColors.appTextMuted,
            )
        }
    }
}

@Composable
private fun HistoryStatus(status: String) {
    val (label, variant) =
        when (status) {
            "paid" -> "Paid" to StatusChipVariant.Success
            "refunded" -> "Refunded" to StatusChipVariant.Neutral
            "open" -> "Open" to StatusChipVariant.Info
            // Wave F quotes.
            "accepted" -> "Accepted" to StatusChipVariant.Success
            "sent" -> "Sent" to StatusChipVariant.Info
            "declined" -> "Declined" to StatusChipVariant.Neutral
            else -> status.replace('_', ' ').replaceFirstChar(Char::uppercase) to StatusChipVariant.Neutral
        }
    StatusChip(text = label, variant = variant)
}
