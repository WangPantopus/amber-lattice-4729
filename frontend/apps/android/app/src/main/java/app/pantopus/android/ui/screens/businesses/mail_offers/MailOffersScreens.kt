@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "TooManyFunctions", "CyclomaticComplexMethod")

package app.pantopus.android.ui.screens.businesses.mail_offers

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.mailoffers.CampaignBudgetDto
import app.pantopus.android.data.api.models.mailoffers.CampaignFunnelStepDto
import app.pantopus.android.data.api.models.mailoffers.CampaignMetricsDto
import app.pantopus.android.data.api.models.mailoffers.MailCampaignDto
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBarAction
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import com.stripe.android.paymentsheet.rememberPaymentSheet
import java.util.Locale

/**
 * Wave E: "Mail & Offers", from the business home. The business's mail campaigns, newest first, "Send local mail"
 * (the composer sheet) for someone who may run ads, and Scan coupon. A campaign opens its page of numbers.
 */
@Composable
fun MailOffersScreen(
    businessName: String,
    canManage: Boolean,
    onBack: () -> Unit,
    onOpenCampaign: (campaignId: String) -> Unit,
    viewModel: MailOffersViewModel = hiltViewModel(),
    composer: MailCampaignComposerViewModel = hiltViewModel(),
    scanner: ScanCouponViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    // With the composer, so it is kept when the phone is turned: the payment sheet's answer comes back to its own sheet.
    val composing by composer.showing.collectAsStateWithLifecycle()
    var scanning by remember { mutableStateOf(false) }
    LifecycleResumeEffect(Unit) {
        viewModel.load()
        onPauseOrDispose { }
    }
    val compose = { composer.open() }
    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("mailOffers")) {
        Column(Modifier.fillMaxSize()) {
            ContentDetailTopBar(
                title = "Mail & Offers",
                onBack = onBack,
                action =
                    ContentDetailTopBarAction(
                        icon = PantopusIcon.ScanLine,
                        contentDescription = "Scan coupon",
                        testTag = "mailOffers.scan",
                        onClick = { scanning = true },
                    ),
            )
            when (val shown = state) {
                MailOffersUiState.Loading ->
                    Column(
                        Modifier.padding(Spacing.s4).testTag("mailOffers.loading"),
                        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
                    ) {
                        repeat(3) { Shimmer(width = 360.dp, height = 84.dp, cornerRadius = Radii.xl, modifier = Modifier.fillMaxWidth()) }
                    }
                is MailOffersUiState.Error ->
                    EmptyState(
                        icon = PantopusIcon.AlertCircle,
                        headline = "Couldn't load Mail & Offers",
                        subcopy = shown.message,
                        ctaTitle = "Try again",
                        onCta = viewModel::load,
                        tint = PantopusColors.businessBg,
                        accent = PantopusColors.business,
                        modifier = Modifier.testTag("mailOffers.error"),
                    )
                MailOffersUiState.Empty ->
                    EmptyState(
                        icon = PantopusIcon.Mail,
                        headline = "Mail the verified homes near you",
                        subcopy =
                            if (canManage) {
                                "Send a coupon or a postcard to verified homes nearby. You pay only when a home reads it, and " +
                                    "the rest of your budget is refunded."
                            } else {
                                "No mail campaigns yet. Someone who runs this business's ads can send one."
                            },
                        ctaTitle = "Send local mail".takeIf { canManage },
                        onCta = compose.takeIf { canManage },
                        tint = PantopusColors.businessBg,
                        accent = PantopusColors.business,
                        modifier = Modifier.testTag("mailOffers.empty"),
                    )
                is MailOffersUiState.Loaded ->
                    Column(
                        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Spacing.s4),
                        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
                    ) {
                        if (canManage) {
                            PrimaryButton(
                                title = "Send local mail",
                                onClick = compose,
                                modifier = Modifier.fillMaxWidth().testTag("mailOffers.compose"),
                            )
                        }
                        shown.campaigns.forEach { campaign ->
                            CampaignRow(campaign) {
                                // A saved or awaiting-payment mailer opens in the composer again, as it was left;
                                // anything that has been paid for opens on its numbers.
                                if (canManage && campaign.status in CampaignDashboardViewModel.UNPAID) {
                                    composer.openOn(campaign.id)
                                } else {
                                    onOpenCampaign(campaign.id)
                                }
                            }
                        }
                    }
            }
        }
    }
    if (composing) {
        MailCampaignComposerSheet(
            businessName = businessName,
            viewModel = composer,
            onDismiss = {
                composer.close()
                // A draft may have been saved on the way to checkout.
                viewModel.load()
            },
            onDone = { campaignId ->
                composer.close()
                viewModel.load()
                // A funded mailer opens on its numbers; a free note has no budget or funnel to show yet.
                if (campaignId != null && composer.state.value.form.isNote.not()) onOpenCampaign(campaignId)
            },
        )
    }
    if (scanning) ScanCouponSheet(viewModel = scanner, onDismiss = { scanning = false })
}

@Composable
private fun CampaignRow(
    campaign: MailCampaignDto,
    onOpen: () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .clickable(role = Role.Button, onClick = onOpen)
                .padding(Spacing.s4)
                .testTag("mailOffers.campaign.${campaign.id}"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Text(
                campaign.name.ifBlank { campaign.creative.headline ?: "Mailer" },
                color = PantopusColors.appText,
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            StatusPill(campaign.status)
        }
        Text(
            listOfNotNull(
                formatLabel(campaign.format),
                campaign.creative.offer?.pill,
                MoneyText.dayLabel(campaign.deliverAt)?.let { "Goes out $it" },
            ).joinToString(" · "),
            color = PantopusColors.appTextSecondary,
            fontSize = 13.sp,
        )
        Text(
            listOfNotNull(
                campaign.budgetTotalCents.takeIf { it > 0 }?.let { "${MoneyText.money(it)} budget" },
                campaign.deliveredCount.takeIf { it > 0 }?.let { "$it delivered" },
                "Fewer than 10 delivered".takeIf { campaign.deliveredCountHidden },
                campaign.reachEstimate?.takeIf { campaign.deliveredCount == 0 }?.let { "~$it verified homes" },
            ).joinToString(" · ").ifBlank { if (campaign.audienceMode == "own_customers") "Free to your customers" else "No budget yet" },
            color = PantopusColors.appTextMuted,
            fontSize = 12.sp,
        )
    }
}

private fun formatLabel(format: String?): String =
    when (format) {
        "postcard" -> "Postcard"
        "customer_note" -> "Customer note"
        else -> "Coupon"
    }

/** The campaign's status in plain words. */
internal fun statusLabel(status: String): String =
    when (status) {
        "draft" -> "Draft"
        "funding_pending" -> "Awaiting payment"
        "funded" -> "In review"
        "scheduled" -> "Scheduled"
        "dispatching" -> "Going out"
        "active" -> "Active"
        "paused" -> "Paused"
        "budget_exhausted" -> "Budget used"
        "settling" -> "Ended · settling"
        "completed" -> "Completed"
        "cancelled" -> "Cancelled"
        "disputed" -> "On hold"
        else -> status.replace('_', ' ').replaceFirstChar { it.titlecase(Locale.US) }
    }

@Composable
private fun StatusPill(status: String) {
    val (ink, fill) =
        when (status) {
            "active", "dispatching" -> PantopusColors.success to PantopusColors.successBg
            "paused", "budget_exhausted", "funding_pending", "funded" -> PantopusColors.warningStrong to PantopusColors.warmAmberBg
            "disputed", "cancelled" -> PantopusColors.error to PantopusColors.errorBg
            "scheduled" -> PantopusColors.info to PantopusColors.infoBg
            else -> PantopusColors.appTextSecondary to PantopusColors.appSurfaceSunken
        }
    Text(
        statusLabel(status),
        color = ink,
        fontSize = 11.sp,
        fontWeight = FontWeight.Bold,
        modifier =
            Modifier.clip(
                RoundedCornerShape(Radii.pill),
            ).background(fill).padding(horizontal = Spacing.s2, vertical = 2.dp).testTag("mailOffers.status"),
    )
}

/**
 * Wave E: one campaign's page (spec §2, surface 3). The budget meter, the status with Pause, Resume and End, the
 * funnel from delivered to redeemed, sales, and what the same homes would have cost on paper. Every number is an
 * aggregate from the server; a count behind too few homes is withheld, and no home or person is ever named.
 */
@Composable
fun CampaignDashboardScreen(
    canManage: Boolean,
    onBack: () -> Unit,
    viewModel: CampaignDashboardViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    var confirmEnd by remember { mutableStateOf(false) }
    LifecycleResumeEffect(Unit) {
        viewModel.load()
        onPauseOrDispose { }
    }
    LaunchedEffect(Unit) { viewModel.notice.collect { (text, failed) -> if (failed) toast.error(text) else toast.success(text) } }
    // A campaign saved but not paid yet is paid from here, through the same Stripe sheet as the composer's.
    val context = LocalContext.current
    val paymentSheet = rememberPaymentSheet { result -> viewModel.onCheckoutOutcome(StripePaymentSheets.checkoutOutcome(result)) }
    LaunchedEffect(Unit) {
        viewModel.checkout.collect { sheet ->
            paymentSheet.presentWithPaymentIntent(
                paymentIntentClientSecret = sheet.clientSecret.orEmpty(),
                configuration =
                    StripePaymentSheets.paymentConfiguration(
                        context = context,
                        customerId = sheet.customerId,
                        ephemeralKey = sheet.ephemeralKey,
                        publishableKey = sheet.publishableKey,
                    ),
            )
        }
    }
    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("campaignDashboard")) {
        Column(Modifier.fillMaxSize()) {
            ContentDetailTopBar(
                title = (state as? CampaignDashboardUiState.Loaded)?.metrics?.campaign?.name?.takeIf { it.isNotBlank() } ?: "Campaign",
                onBack = onBack,
                action =
                    ContentDetailTopBarAction(
                        icon = PantopusIcon.RefreshCw,
                        contentDescription = "Refresh",
                        testTag = "campaignDashboard.refresh",
                        onClick = viewModel::load,
                    ),
            )
            when (val shown = state) {
                CampaignDashboardUiState.Loading ->
                    Column(
                        Modifier.padding(Spacing.s4).testTag("campaignDashboard.loading"),
                        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
                    ) {
                        Shimmer(width = 360.dp, height = 110.dp, cornerRadius = Radii.xl, modifier = Modifier.fillMaxWidth())
                        Shimmer(width = 360.dp, height = 220.dp, cornerRadius = Radii.xl, modifier = Modifier.fillMaxWidth())
                    }
                is CampaignDashboardUiState.Error ->
                    EmptyState(
                        icon = PantopusIcon.AlertCircle,
                        headline = "Couldn't load this campaign",
                        subcopy = shown.message,
                        ctaTitle = "Try again",
                        onCta = viewModel::load,
                        tint = PantopusColors.businessBg,
                        accent = PantopusColors.business,
                    )
                is CampaignDashboardUiState.Loaded ->
                    DashboardBody(
                        metrics = shown.metrics,
                        working = shown.working,
                        canManage = canManage,
                        onAct = { action -> if (action == "end") confirmEnd = true else viewModel.act(action) },
                        onFund = viewModel::fund,
                    )
            }
        }
        ToastHost(controller = toast)
    }
    if (confirmEnd) {
        val metrics = (state as? CampaignDashboardUiState.Loaded)?.metrics
        val refundable = metrics?.budget?.refundableCents
        // A free note has no budget: nothing goes back to a card.
        val isNote = metrics?.campaign?.format == "customer_note"
        AlertDialog(
            onDismissRequest = { confirmEnd = false },
            title = { Text(if (isNote) "End this note?" else "End this campaign?") },
            text = {
                Text(
                    if (isNote) {
                        "It leaves everyone's Mail now. This can't be undone."
                    } else {
                        "Residents keep the coupons they saved, and no more reads are billed. " +
                            (
                                refundable?.takeIf { it > 0 }?.let {
                                    "About ${MoneyText.money(it)} of unspent budget goes back to your card in about two days."
                                }
                                    ?: "Any unspent budget goes back to your card in about two days."
                            )
                    },
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirmEnd = false
                        viewModel.act("end")
                    },
                    modifier = Modifier.testTag("campaignDashboard.end.confirm"),
                ) { Text(if (isNote) "End note" else "End and refund", color = PantopusColors.error) }
            },
            dismissButton = { TextButton(onClick = { confirmEnd = false }) { Text("Keep running") } },
        )
    }
}

@Composable
private fun DashboardBody(
    metrics: CampaignMetricsDto,
    working: String?,
    canManage: Boolean,
    onAct: (String) -> Unit,
    onFund: () -> Unit,
) {
    val campaign = metrics.campaign
    val isNote = campaign.format == "customer_note"
    // Only a coupon is clipped, used or brings recorded sales. A postcard still has its comparison with paper.
    val hasCoupon = !isNote && !metrics.sales.suppressed
    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Card {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                StatusPill(campaign.status)
                Text(
                    listOfNotNull(
                        MoneyText.dayLabel(campaign.startsAt)?.let { "Out $it" },
                        MoneyText.dayLabel(campaign.endsAt)?.let { "ends $it" },
                    ).joinToString(" · "),
                    color = PantopusColors.appTextSecondary,
                    fontSize = 13.sp,
                    modifier = Modifier.weight(1f),
                )
            }
            metrics.budget?.let { BudgetMeter(it, ended = campaign.status in setOf("settling", "completed", "cancelled")) }
                ?: Text(
                    if (isNote) {
                        "A free note to your own customers and followers. Nothing is charged."
                    } else {
                        "Not paid for yet. It goes out only once its budget is paid; you pay just for verified reads and the rest " +
                            "is refunded."
                    },
                    color = PantopusColors.appTextSecondary,
                    fontSize = 13.sp,
                )
            if (canManage && campaign.status in CampaignDashboardViewModel.UNPAID && !isNote) {
                PrimaryButton(
                    title = "Pay and schedule",
                    onClick = onFund,
                    isLoading = working == CampaignDashboardViewModel.FUND,
                    isEnabled = working == null,
                    modifier = Modifier.fillMaxWidth().testTag("campaignDashboard.fund"),
                )
            }
            val hasControls = campaign.canPause || campaign.canResume || campaign.canEnd
            if (canManage && hasControls) {
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    if (campaign.canPause) {
                        GhostButton(
                            "Pause",
                            { onAct("pause") },
                            Modifier.weight(1f).testTag("campaignDashboard.pause"),
                            working == "pause",
                            working == null,
                        )
                    }
                    if (campaign.canResume) {
                        GhostButton(
                            "Resume",
                            { onAct("resume") },
                            Modifier.weight(1f).testTag("campaignDashboard.resume"),
                            working == "resume",
                            working == null,
                        )
                    }
                    if (campaign.canEnd) {
                        GhostButton(
                            if (isNote) "End note" else "End and refund",
                            { onAct("end") },
                            Modifier.weight(1f).testTag("campaignDashboard.end"),
                            working == "end",
                            working == null,
                        )
                    }
                }
            }
        }
        Card {
            CardTitle(if (hasCoupon) "From mailbox to sale" else "In the mailbox")
            val delivered = metrics.funnel.firstOrNull { it.key == "delivered" }?.count
            metrics.funnel.forEach { step -> FunnelBar(step, delivered) }
            val online = metrics.redeemed.online
            val inStore = metrics.redeemed.inStore
            if (hasCoupon && (online.count != null || inStore.count != null)) {
                Text(
                    "Redeemed: ${online.count ?: "–"} on Pantopus · ${inStore.count ?: "–"} in store",
                    color = PantopusColors.appTextSecondary,
                    fontSize = 12.sp,
                    modifier = Modifier.testTag("campaignDashboard.redeemedSplit"),
                )
            }
            Text(
                metrics.privacyNote
                    ?: "Totals only. A count under ${metrics.kAnonymityMin} homes is withheld, and no home or person is ever shown.",
                color = PantopusColors.appTextMuted,
                fontSize = 12.sp,
            )
        }
        if (!isNote) {
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                if (hasCoupon) {
                    Stat(
                        "Sales from this mail",
                        metrics.sales.attributedText ?: "–",
                        PantopusColors.appText,
                        Modifier.weight(1f).testTag("campaignDashboard.sales"),
                    )
                    Stat(
                        "Return on spend",
                        metrics.sales.roas?.let {
                            String.format(Locale.US, "%.1fx", it)
                        } ?: "–",
                        PantopusColors.success,
                        Modifier.weight(1f),
                    )
                }
                Stat(
                    "Saved vs. paper",
                    metrics.paperComparison.savedText ?: "–",
                    PantopusColors.primary600,
                    Modifier.weight(1f).testTag("campaignDashboard.saved"),
                )
            }
        }
        metrics.sales.note?.takeIf { hasCoupon }?.let {
            Text(it, color = PantopusColors.appTextSecondary, fontSize = 13.sp, modifier = Modifier.testTag("campaignDashboard.salesNote"))
        }
        val paper = metrics.paperComparison.takeIf { !isNote && !it.suppressed }
        val delivered = metrics.funnel.firstOrNull { it.key == "delivered" }?.count
        val redeemed = metrics.funnel.firstOrNull { it.key == "redeemed" }?.count
        if (paper?.paperCostText != null && delivered != null) {
            Card(modifier = Modifier.testTag("campaignDashboard.paper")) {
                CardTitle("Against paper")
                Text(
                    buildString {
                        append("Sending $delivered paper postcards would cost about ${paper.paperCostText}.")
                        if ((paper.savedCents ?: 0) > 0) append(" You saved ${paper.savedText}")
                        if (redeemed != null && redeemed > 0) {
                            append(if ((paper.savedCents ?: 0) > 0) " and" else " You")
                            append(" brought in $redeemed verified ${if (redeemed == 1) "order" else "orders"}")
                            metrics.sales.costPerCustomerCents?.let { append(" at ${MoneyText.money(it)} a customer") }
                        }
                        append(".")
                    },
                    color = PantopusColors.appText,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                )
            }
        }
    }
}

@Composable
private fun BudgetMeter(
    budget: CampaignBudgetDto,
    ended: Boolean,
) {
    val share = if (budget.fundedCents > 0) (budget.spentCents.toFloat() / budget.fundedCents).coerceIn(0f, 1f) else 0f
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1), modifier = Modifier.testTag("campaignDashboard.budget")) {
        Text(
            "${budget.spentText} spent of ${budget.fundedText}",
            color = PantopusColors.appText,
            fontSize = 17.sp,
            fontWeight = FontWeight.ExtraBold,
        )
        Box(Modifier.fillMaxWidth().height(10.dp).clip(RoundedCornerShape(Radii.pill)).background(PantopusColors.appSurfaceSunken)) {
            Box(Modifier.fillMaxWidth(share).height(10.dp).clip(RoundedCornerShape(Radii.pill)).background(PantopusColors.business))
        }
        Text(
            "${budget.billedReads} of ${budget.totalReads} verified reads" +
                (budget.releasedReads.takeIf { it > 0 }?.let { " · $it failed review and were credited back" } ?: ""),
            color = PantopusColors.appTextSecondary,
            fontSize = 12.sp,
        )
        Text(
            if (budget.refundNote != null) {
                budget.refundNote.orEmpty()
            } else if (budget.refundedCents > 0) {
                "${MoneyText.money(budget.refundedCents)} was refunded to your card."
            } else if (budget.refundPendingCents > 0) {
                "${MoneyText.money(budget.refundPendingCents)} is on its way back to your card."
            } else if (ended) {
                "${MoneyText.money(budget.refundableCents)} unspent goes back to your card about two days after the end."
            } else {
                "${MoneyText.money(budget.refundableCents)} goes back to your card if it stays unspent."
            },
            color = PantopusColors.appTextSecondary,
            fontSize = 12.sp,
        )
    }
}

@Composable
private fun FunnelBar(
    step: CampaignFunnelStepDto,
    delivered: Int?,
) {
    val count = step.count
    val share =
        when {
            count == null -> 0f
            step.key == "delivered" -> 1f
            delivered != null && delivered > 0 -> (count.toFloat() / delivered).coerceIn(0f, 1f)
            else -> 0f
        }
    val tint =
        when (step.key) {
            "clipped" -> PantopusColors.warning
            "redeemed" -> PantopusColors.success
            else -> PantopusColors.business
        }
    Column(verticalArrangement = Arrangement.spacedBy(3.dp), modifier = Modifier.testTag("campaignDashboard.funnel.${step.key}")) {
        Row {
            Text(step.label, color = PantopusColors.appText, fontSize = 13.sp, modifier = Modifier.weight(1f))
            Text(
                when {
                    // It, or a number you could work out from it, covers too few homes: it can be above ten itself.
                    step.suppressed || count == null -> "Kept private"
                    step.rateOfDelivered != null -> String.format(Locale.US, "%d (%.1f%%)", count, step.rateOfDelivered)
                    else -> "$count"
                },
                color = if (step.suppressed) PantopusColors.appTextMuted else PantopusColors.appText,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
            )
        }
        Box(Modifier.fillMaxWidth().height(8.dp).clip(RoundedCornerShape(Radii.pill)).background(PantopusColors.appSurfaceSunken)) {
            if (share > 0f) Box(Modifier.fillMaxWidth(share).height(8.dp).clip(RoundedCornerShape(Radii.pill)).background(tint))
        }
    }
}

@Composable
private fun Card(
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .padding(Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) { content() }
}

@Composable
private fun CardTitle(text: String) {
    Text(text, color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.Bold, modifier = Modifier.semantics { heading() })
}

@Composable
private fun Stat(
    label: String,
    value: String,
    valueColor: Color,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier =
            modifier
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .padding(Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(label, color = PantopusColors.appTextSecondary, fontSize = 11.sp, lineHeight = 14.sp)
        Text(value, color = valueColor, fontSize = 17.sp, fontWeight = FontWeight.ExtraBold)
    }
}
