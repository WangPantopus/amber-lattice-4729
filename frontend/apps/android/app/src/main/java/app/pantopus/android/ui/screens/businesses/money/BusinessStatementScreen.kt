@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.money

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.network.HomeDocumentTemporaryFiles
import app.pantopus.android.data.api.models.businesses.BusinessStatementDto
import app.pantopus.android.data.api.models.businesses.StatementCampaignDto
import app.pantopus.android.data.api.models.businesses.StatementChannelDto
import app.pantopus.android.data.api.models.businesses.StatementFeeCorrectionDto
import app.pantopus.android.data.api.models.businesses.StatementGiftCardOrdersDto
import app.pantopus.android.data.api.models.businesses.StatementMailSpendDto
import app.pantopus.android.data.api.models.businesses.StatementTotalsDto
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.StatusChip
import app.pantopus.android.ui.components.StatusChipVariant
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.components.shareFile
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBarAction
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/** Test tag on the statement's root. */
const val BUSINESS_STATEMENT_TAG = "businessStatement.screen"

/**
 * The statement on a phone (board M2): the month switcher, the banner of what Pantopus brought and kept, four tiles,
 * "What you sold", "How it adds up", the payouts, the sales the business recorded itself, the month by location, the
 * comparison of a month that is over, and "See the N new customers". The download button shares the month's CSV.
 */
@Composable
fun BusinessStatementScreen(
    onBack: () -> Unit,
    onOpenNewCustomers: () -> Unit,
    viewModel: BusinessStatementViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val month by viewModel.month.collectAsStateWithLifecycle()
    val sharing by viewModel.sharing.collectAsStateWithLifecycle()
    val canSeeCustomers by viewModel.canSeeCustomers.collectAsStateWithLifecycle()
    val closedMonth by viewModel.closedMonth.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val toast = remember { ToastController() }

    LaunchedEffect(Unit) { viewModel.load() }
    LaunchedEffect(Unit) { viewModel.message.collect { toast.error(it) } }
    LaunchedEffect(Unit) {
        viewModel.csv.collect { csv ->
            val uri =
                withContext(Dispatchers.IO) {
                    runCatching {
                        // The month's money belongs to this account: this folder goes at sign-out and at the next launch.
                        val folder = HomeDocumentTemporaryFiles.makeExportDirectory(context.cacheDir)
                        val file = File(folder, "pantopus-statement-${csv.month}.csv").apply { writeText(csv.text) }
                        FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
                    }.getOrNull()
                }
            if (uri == null) toast.error("Couldn't save the spreadsheet.") else context.shareFile(uri, "text/csv", "Share statement")
        }
    }

    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag(BUSINESS_STATEMENT_TAG)) {
        Column(Modifier.fillMaxSize()) {
            ContentDetailTopBar(
                title = "Statement",
                onBack = onBack,
                action =
                    ContentDetailTopBarAction(
                        icon = PantopusIcon.Download,
                        contentDescription = if (sharing) "Getting the spreadsheet" else "Share the month as a spreadsheet",
                        testTag = "businessStatement.csv",
                        onClick = viewModel::shareCsv,
                    ),
            )
            MonthSwitcher(
                label = MoneyText.monthLabel(month?.toString()) ?: "This month",
                canGoBack = month != null,
                canGoForward = viewModel.canGoForward(),
                onBack = viewModel::previousMonth,
                onForward = viewModel::nextMonth,
            )
            when (val current = state) {
                BusinessStatementUiState.Loading ->
                    Column(Modifier.padding(Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                        repeat(4) { Shimmer(width = 320.dp, height = 96.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth()) }
                    }
                is BusinessStatementUiState.Error ->
                    EmptyState(
                        icon = PantopusIcon.AlertCircle,
                        headline = "Couldn't load the statement",
                        subcopy = current.message,
                        ctaTitle = "Try again",
                        onCta = viewModel::retry,
                        tint = PantopusColors.businessBg,
                        accent = PantopusColors.business,
                        modifier = Modifier.testTag("businessStatement.error"),
                    )
                is BusinessStatementUiState.Loaded ->
                    StatementBody(
                        statement = current.statement,
                        closedMonth = closedMonth,
                        onShowComparison = viewModel::showComparison,
                        onOpenNewCustomers = onOpenNewCustomers.takeIf { canSeeCustomers },
                    )
            }
        }
        ToastHost(controller = toast)
    }
}

@Composable
private fun MonthSwitcher(
    label: String,
    canGoBack: Boolean,
    canGoForward: Boolean,
    onBack: () -> Unit,
    onForward: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s2, vertical = Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ArrowButton(PantopusIcon.ChevronLeft, "Previous month", canGoBack, "businessStatement.prev", onBack)
        Text(
            label,
            color = PantopusColors.appText,
            fontSize = 22.sp,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center,
            modifier = Modifier.weight(1f).testTag("businessStatement.month"),
        )
        ArrowButton(PantopusIcon.ChevronRight, "Next month", canGoForward, "businessStatement.next", onForward)
    }
}

@Composable
private fun ArrowButton(
    icon: PantopusIcon,
    label: String,
    enabled: Boolean,
    tag: String,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .size(44.dp)
                .clip(RoundedCornerShape(Radii.pill))
                .clickable(enabled = enabled, onClick = onClick)
                .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(
            icon = icon,
            contentDescription = label,
            size = 22.dp,
            tint = if (enabled) PantopusColors.appText else PantopusColors.appTextMuted,
        )
    }
}

@Composable
private fun StatementBody(
    statement: BusinessStatementDto,
    closedMonth: ClosedMonthUiState,
    onShowComparison: () -> Unit,
    onOpenNewCustomers: (() -> Unit)?,
) {
    val totals = statement.totals
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s10)
                .testTag("businessStatement.body"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Banner(statement)
        TotalsTiles(totals)

        if (statement.byChannel.isNotEmpty()) {
            MoneySectionHeader(title = "What you sold")
            MoneyCard(modifier = Modifier.testTag("businessStatement.sold")) {
                statement.byChannel.forEachIndexed { index, channel ->
                    if (index > 0) HorizontalDivider(color = PantopusColors.appBorderSubtle)
                    ChannelRow(channel)
                }
            }
            if (totals.refundedCents > 0) {
                Text("Paid and kept are after refunds.", color = PantopusColors.appTextSecondary, fontSize = 13.sp)
            }
        } else if (statement.recordedByYou != null) {
            MoneySectionHeader(title = "What you sold")
            Text("No payments through Pantopus this month.", color = PantopusColors.appTextSecondary, fontSize = 13.sp)
        }

        AddsUp(totals)

        if (statement.feeCorrections.isNotEmpty()) FeeCorrections(statement.feeCorrections)

        statement.giftCardOrders?.takeIf { it.orders > 0 }?.let { GiftCardOrders(it) }

        Payouts(statement)

        statement.recordedByYou?.let { RecordedByYou(it, statement.month) }
        if (statement.byLocation.isNotEmpty()) SalesByLocation(statement.byLocation)
        if (statement.closedMonthReport) ClosedMonth(closedMonth, onShowComparison)

        // A month with no sales can still have had a campaign.
        statement.mailSpend?.takeIf { it.campaigns.isNotEmpty() }?.let { MailCampaigns(it, statement.netAfterMailCents) }

        val newCount = statement.headline.pantopusNew
        if (onOpenNewCustomers != null && newCount > 0) {
            Box(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 52.dp)
                        .clip(RoundedCornerShape(Radii.lg))
                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                        .background(PantopusColors.appSurface)
                        .clickable(onClick = onOpenNewCustomers)
                        .testTag("businessStatement.newCustomers"),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    "See the $newCount new ${if (newCount == 1) "customer" else "customers"}",
                    color = PantopusColors.appText,
                    fontSize = 16.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }
}

@Composable
private fun TotalsTiles(totals: StatementTotalsDto) {
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        val customers = if (totals.customers == 1) "customer" else "customers"
        Tile("Sales", "${totals.sales}", "to ${totals.customers} $customers", Modifier.weight(1f))
        Tile(
            "Paid by customers",
            MoneyText.money(totals.paidCents),
            "${MoneyText.money(totals.refundedCents)} refunded".takeIf { totals.refundedCents > 0 },
            Modifier.weight(1f),
        )
    }
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        Tile(
            "Pantopus kept",
            MoneyText.money(totals.pantopusFeeCents),
            "+ ${MoneyText.money(totals.cardFeeCents)} card fees".takeIf { totals.cardFeeCents > 0 },
            Modifier.weight(1f),
        )
        Tile(
            "Paid out to you",
            MoneyText.money(totals.paidOutCents),
            "${MoneyText.money(totals.waitingCents)} on its way".takeIf { totals.waitingCents > 0 },
            Modifier.weight(1f),
        )
    }
}

/** "How it adds up": paid, less refunds and fees, is yours; then where yours is; then what was included. */
@Composable
private fun AddsUp(totals: StatementTotalsDto) {
    MoneySectionHeader(title = "How it adds up")
    MoneyCard(modifier = Modifier.testTag("businessStatement.addsUp")) {
        MoneyValueRow("Paid by customers", MoneyText.money(totals.paidCents))
        HorizontalDivider(color = PantopusColors.appBorderSubtle)
        MoneyValueRow("Refunded", MoneyText.money(-totals.refundedCents))
        HorizontalDivider(color = PantopusColors.appBorderSubtle)
        MoneyValueRow("Pantopus kept", MoneyText.money(-totals.pantopusFeeCents))
        HorizontalDivider(color = PantopusColors.appBorderSubtle)
        MoneyValueRow("Card fees", MoneyText.money(-totals.cardFeeCents))
        if (totals.taxHeldCents > 0) {
            HorizontalDivider(color = PantopusColors.appBorderSubtle)
            MoneyValueRow("Sales tax Pantopus sends in", MoneyText.money(-totals.taxHeldCents))
        }
        HorizontalDivider(color = PantopusColors.appBorderSubtle)
        if (totals.feeCorrectedCents != 0) {
            MoneyValueRow("Fees corrected", signedMoney(totals.feeCorrectedCents))
            HorizontalDivider(color = PantopusColors.appBorderSubtle)
        }
        MoneyValueRow("Yours", MoneyText.money(totals.yoursCents), bold = true)
    }
    MoneyCard {
        MoneyValueRow("Paid out", MoneyText.money(totals.paidOutCents))
        HorizontalDivider(color = PantopusColors.appBorderSubtle)
        MoneyValueRow("On its way", MoneyText.money(totals.waitingCents))
        if (totals.disputedHeldCents > 0) {
            HorizontalDivider(color = PantopusColors.appBorderSubtle)
            MoneyValueRow("Held in disputes", MoneyText.money(totals.disputedHeldCents))
        }
    }
    // Less what Pantopus sends in, which has its own line above.
    val taxCollected = totals.taxCents - totals.taxHeldCents
    if (totals.tipsCents > 0 || totals.tipCardFeeCents > 0 || taxCollected > 0) {
        MoneyCard(modifier = Modifier.testTag("businessStatement.included")) {
            Text("Included above", color = PantopusColors.appTextSecondary, fontSize = 12.5.sp)
            if (totals.tipsCents > 0) MoneyValueRow("Tips", MoneyText.money(totals.tipsCents))
            if (totals.tipCardFeeCents > 0) MoneyValueRow("Card fee on tips", MoneyText.money(-totals.tipCardFeeCents))
            if (taxCollected > 0) MoneyValueRow("Sales tax you collected", MoneyText.money(taxCollected))
        }
    }
}

/** "+ $9.80"; after a later refund a corrected fee can be "− $0.67". */
internal fun signedMoney(cents: Int): String = (if (cents < 0) "− " else "+ ") + MoneyText.money(kotlin.math.abs(cents))

/** The fees corrected in the month: their sales stay as they were, in the month they were made. */
@Composable
private fun FeeCorrections(corrections: List<StatementFeeCorrectionDto>) {
    MoneySectionHeader(title = "Fees corrected")
    Text(
        "These sales were to customers of your own. The sales themselves stay as they were.",
        color = PantopusColors.appTextSecondary,
        fontSize = 13.sp,
    )
    MoneyCard(modifier = Modifier.testTag("businessStatement.feeCorrections")) {
        corrections.forEach {
            MoneyValueRow(
                it.what,
                signedMoney(it.cents),
                sub = "Sold ${MoneyText.dayLabel(it.soldOn) ?: it.soldOn}, corrected ${MoneyText.dayLabel(it.on) ?: it.on}",
            )
        }
    }
}

/** Orders gift cards paid for: what they came to, and the tax and tips in it, which the totals above don't hold. */
@Composable
private fun GiftCardOrders(orders: StatementGiftCardOrdersDto) {
    MoneySectionHeader(title = "Paid with your gift cards")
    MoneyCard(modifier = Modifier.testTag("businessStatement.giftCardOrders")) {
        MoneyValueRow(if (orders.orders == 1) "1 order" else "${orders.orders} orders", MoneyText.money(orders.paidCents))
        if (orders.taxCents > 0) MoneyValueRow("Sales tax in it", MoneyText.money(orders.taxCents))
        if (orders.tipsCents > 0) MoneyValueRow("Tips in it", MoneyText.money(orders.tipsCents))
    }
    Text(
        "Not in the totals above: you were paid when the gift cards were sold.",
        color = PantopusColors.appTextSecondary,
        fontSize = 13.sp,
    )
}

@Composable
private fun Payouts(statement: BusinessStatementDto) {
    val totals = statement.totals
    if (statement.payouts.isNotEmpty() || totals.waitingCents > 0) {
        MoneySectionHeader(title = "Payouts")
        MoneyCard(modifier = Modifier.testTag("businessStatement.payouts")) {
            statement.payouts.forEachIndexed { index, payout ->
                if (index > 0) HorizontalDivider(color = PantopusColors.appBorderSubtle)
                MoneyValueRow(MoneyText.dayLabel(payout.sentOn) ?: "Sent", MoneyText.money(payout.cents))
            }
            if (totals.waitingCents > 0) {
                if (statement.payouts.isNotEmpty()) HorizontalDivider(color = PantopusColors.appBorderSubtle)
                MoneyValueRow("On its way", MoneyText.money(totals.waitingCents))
            }
        }
    }
}

/** "Mail campaigns": what the business paid Pantopus to send mail, apart from its sales, and what is left after it. */
@Composable
private fun MailCampaigns(
    spend: StatementMailSpendDto,
    netAfterCents: Int?,
) {
    MoneySectionHeader(title = "Mail campaigns")
    Text("What you paid Pantopus to send mail. Not part of the totals above.", color = PantopusColors.appTextSecondary, fontSize = 13.sp)
    MoneyCard(modifier = Modifier.testTag("businessStatement.mail")) {
        spend.campaigns.forEachIndexed { index, campaign ->
            if (index > 0) HorizontalDivider(color = PantopusColors.appBorderSubtle)
            MoneyValueRow(campaign.name ?: "Campaign", MoneyText.money(campaign.netCents), sub = movedIn(campaign))
        }
        if (spend.campaigns.size > 1) {
            HorizontalDivider(color = PantopusColors.appBorderSubtle)
            MoneyValueRow("All campaigns", MoneyText.money(spend.netCents))
        }
        netAfterCents?.let {
            HorizontalDivider(color = PantopusColors.appBorderSubtle)
            MoneyValueRow("Yours, less mail campaigns", MoneyText.money(it), bold = true)
        }
    }
}

/** "$50.00 paid · $12.40 unspent, sent back · 31 reads used $37.60": what moved in the month. */
private fun movedIn(campaign: StatementCampaignDto): String? =
    listOfNotNull(
        "${MoneyText.money(campaign.paidCents)} paid".takeIf { campaign.paidCents != 0 },
        "${MoneyText.money(campaign.refundedCents)} unspent, sent back".takeIf { campaign.refundedCents != 0 },
        "${MoneyText.money(campaign.disputedCents)} taken back by your bank".takeIf { campaign.disputedCents > 0 },
        "${MoneyText.money(-campaign.disputedCents)} of a dispute returned".takeIf { campaign.disputedCents < 0 },
        "${campaign.reads} ${if (campaign.reads == 1) "read" else "reads"} used ${MoneyText.money(campaign.usedCents)}"
            .takeIf { campaign.reads > 0 },
    ).joinToString(" · ").ifEmpty { null }

@Composable
private fun Banner(statement: BusinessStatementDto) {
    val headline = statement.headline
    val brought = headline.pantopusCustomers
    val title =
        when (brought) {
            0 -> "Pantopus brought you no new customers this month."
            1 ->
                if (headline.pantopusNew == 1) {
                    "Pantopus brought you 1 customer, new to you."
                } else {
                    "Pantopus brought you 1 customer this month."
                }
            else -> "Pantopus brought you $brought customers, ${headline.pantopusNew} of them new to you."
        }
    val body =
        buildString {
            if (brought > 0) {
                append("It kept ${MoneyText.money(headline.pantopusFeeCents)} on their sales")
                // The server's own figure per customer (board M2): the app never divides money itself.
                headline.pantopusFeePerCustomerCents?.let { append(", or ${MoneyText.money(it)} a customer") }
                append(". ")
            }
            append("It kept ${MoneyText.money(headline.ownFeeCents)} on sales to customers you brought yourself.")
        }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.infoBg)
                .padding(Spacing.s4)
                .testTag("businessStatement.banner"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(
            modifier = Modifier.size(40.dp).clip(RoundedCornerShape(Radii.md)).background(PantopusColors.primary600),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = PantopusIcon.UserPlus, contentDescription = null, size = 20.dp, tint = PantopusColors.appTextInverse)
        }
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1), modifier = Modifier.weight(1f)) {
            Text(title, color = PantopusColors.appText, fontSize = 17.sp, fontWeight = FontWeight.Bold)
            Text(body, color = PantopusColors.appTextSecondary, fontSize = 14.sp)
        }
    }
}

@Composable
private fun Tile(
    label: String,
    value: String,
    sub: String?,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier =
            modifier
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurfaceSunken)
                .padding(Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(label, color = PantopusColors.appTextSecondary, fontSize = 13.sp)
        Text(value, color = PantopusColors.appText, fontSize = 22.sp, fontWeight = FontWeight.Bold, maxLines = 1)
        Text(sub ?: " ", color = PantopusColors.appTextSecondary, fontSize = 12.5.sp, maxLines = 1)
    }
}

@Composable
private fun ChannelRow(channel: StatementChannelDto) {
    val pantopus = channel.broughtBy == "pantopus"
    val rate = MoneyText.rate(channel.ratePct)
    val badge =
        listOfNotNull(if (pantopus) "Pantopus brought them" else "You brought them", rate).joinToString(" · ") +
            if (!channel.cardFeeIncluded && channel.cardFeeCents > 0) " + card fee" else ""
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s2).testTag("businessStatement.channel.${channel.feature}"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Text("${channel.label} · ${channel.sales}", color = PantopusColors.appText, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
            StatusChip(text = badge, variant = if (pantopus) StatusChipVariant.Info else StatusChipVariant.Neutral)
        }
        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(MoneyText.money(channel.netPaidCents), color = PantopusColors.appText, fontSize = 17.sp, fontWeight = FontWeight.Bold)
            Text("kept ${MoneyText.money(channel.pantopusFeeCents)}", color = PantopusColors.appTextSecondary, fontSize = 13.sp)
            if (channel.cardFeeIncluded) {
                Text("card fee included", color = PantopusColors.appTextSecondary, fontSize = 12.sp)
            } else if (channel.cardFeeCents > 0) {
                Text("+ ${MoneyText.money(channel.cardFeeCents)} card fee", color = PantopusColors.appTextSecondary, fontSize = 12.sp)
            }
        }
    }
}
