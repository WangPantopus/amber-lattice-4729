@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "TooManyFunctions", "LongParameterList", "CyclomaticComplexMethod")
@file:OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)

package app.pantopus.android.ui.screens.businesses.insights

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.businesses.BusinessInsightsCustomersDto
import app.pantopus.android.data.api.models.businesses.BusinessInsightsMomentsDto
import app.pantopus.android.data.api.models.businesses.BusinessInsightsPulseRepliesDto
import app.pantopus.android.data.api.models.businesses.BusinessInsightsRevenueDto
import app.pantopus.android.data.api.models.businesses.BusinessLocalPotentialDto
import app.pantopus.android.ui.components.InviteLinks
import app.pantopus.android.ui.components.LocalHostedInTab
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.shareText
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** Test tag on the Insights screen's root. Mirrors iOS `businessInsights`. */
const val BUSINESS_INSIGHTS_TAG = "businessInsights"

/**
 * Wave F §5.2 — Business Insights, inside the owner dashboard's frame (`OwnerViewMode.Insights`). A 7d · 30d · 90d
 * switch over the KPI row and six cards: views and where people found you, the discovery counts, Pulse & Moments,
 * quotes and bookings, customers and retention, and verified homes nearby. Each card draws only what the server says
 * is on, a section the server couldn't answer shows a quiet line, and a brand-new business sees one warm card with
 * three things to do (plus verified homes nearby, useful from day one). Pull down to read again past the server's
 * cache. Mirrors web `InsightsTab.tsx` and iOS `BusinessInsightsView.swift`.
 *
 * A null action hides its button: the owner frame passes only what this person may do.
 */
@Composable
fun BusinessInsightsScreen(
    onBack: () -> Unit,
    onOpenCustomers: (() -> Unit)? = null,
    /** The Money hub's monthly statement; null (no finance, or its switch is off) hides the link. */
    onOpenStatement: (() -> Unit)? = null,
    onShareMoment: (() -> Unit)? = null,
    onOpenAsks: (() -> Unit)? = null,
    /** Wave E's Digital Mailbox campaigns; null keeps the card at "Coming soon". */
    onOpenMailCampaigns: (() -> Unit)? = null,
    viewModel: BusinessInsightsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val period by viewModel.period.collectAsStateWithLifecycle()
    val refreshing by viewModel.refreshing.collectAsStateWithLifecycle()
    val radius by viewModel.radius.collectAsStateWithLifecycle()
    val username by viewModel.username.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val palette = insightsPalette
    LaunchedEffect(Unit) { viewModel.load() }

    val sharePage: (() -> Unit)? =
        username?.let { name -> { context.shareText(InviteLinks.businessUrl(name), "Share your page") } }

    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .background(palette.background)
                .testTag(BUSINESS_INSIGHTS_TAG),
    ) {
        InsightsTopBar(onBack = onBack)
        PeriodSwitcher(selected = period, onSelect = viewModel::selectPeriod)
        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = viewModel::refresh,
            modifier = Modifier.fillMaxWidth().weight(1f),
        ) {
            Column(
                modifier =
                    Modifier
                        .fillMaxSize()
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = Spacing.s4)
                        .padding(top = Spacing.s3, bottom = 120.dp),
                verticalArrangement = Arrangement.spacedBy(Spacing.s3),
            ) {
                when (val current = state) {
                    BusinessInsightsUiState.Loading -> InsightsSkeleton()
                    is BusinessInsightsUiState.Error -> InsightsError(current, onRetry = viewModel::retry)
                    is BusinessInsightsUiState.Loaded ->
                        InsightsBody(
                            report = current.report,
                            radius = radius,
                            onRadius = viewModel::selectRadius,
                            onOpenCustomers = onOpenCustomers,
                            onOpenStatement = onOpenStatement,
                            onShareMoment = onShareMoment,
                            onOpenAsks = onOpenAsks,
                            onSharePage = sharePage,
                            onOpenMailCampaigns = onOpenMailCampaigns,
                        )
                }
            }
        }
    }
}

@Composable
private fun InsightsTopBar(onBack: () -> Unit) {
    // Inside a Business Mode tab (nav simplification): the tab has the title, the menu and the sub-tabs.
    if (LocalHostedInTab.current) return
    val palette = insightsPalette
    Column(modifier = Modifier.fillMaxWidth().background(palette.surface).statusBarsPadding()) {
        Row(
            modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp).padding(horizontal = Spacing.s2),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier =
                    Modifier
                        .size(44.dp)
                        .clip(RoundedCornerShape(Radii.md))
                        .clickable(role = Role.Button, onClick = onBack)
                        .semantics { contentDescription = "Back" }
                        .testTag("businessInsights.back"),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(icon = PantopusIcon.ChevronLeft, contentDescription = null, size = 22.dp, tint = palette.text)
            }
            Text(
                text = "Insights",
                style = PantopusTextStyle.h3,
                color = palette.text,
                maxLines = 1,
                modifier = Modifier.weight(1f).padding(start = Spacing.s1).semantics { heading() },
            )
        }
        HorizontalDivider(color = palette.border)
    }
}

/** 7d · 30d · 90d; switching back to a period already read is instant. */
@Composable
private fun PeriodSwitcher(
    selected: InsightsPeriod,
    onSelect: (InsightsPeriod) -> Unit,
) {
    val palette = insightsPalette
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(palette.surface)
                .padding(horizontal = Spacing.s4, vertical = Spacing.s2)
                .testTag("businessInsights.period"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            modifier =
                Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(palette.sunken)
                    .padding(3.dp),
        ) {
            InsightsPeriod.entries.forEach { option ->
                val isOn = option == selected
                Box(
                    modifier =
                        Modifier
                            .weight(1f)
                            .heightIn(min = 36.dp)
                            .clip(RoundedCornerShape(Radii.pill))
                            .background(if (isOn) palette.accent else palette.sunken)
                            .clickable(role = Role.Tab) { onSelect(option) }
                            .semantics {
                                this.selected = isOn
                                contentDescription = "Last ${option.days} days"
                            }.testTag("businessInsights.period.${option.key}"),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = option.key,
                        color = if (isOn) palette.onAccent else palette.textStrong,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }
        }
    }
}

@Composable
private fun InsightsBody(
    report: InsightsReport,
    radius: Int?,
    onRadius: (Int) -> Unit,
    onOpenCustomers: (() -> Unit)?,
    onOpenStatement: (() -> Unit)?,
    onShareMoment: (() -> Unit)?,
    onOpenAsks: (() -> Unit)?,
    onSharePage: (() -> Unit)?,
    onOpenMailCampaigns: (() -> Unit)?,
) {
    val response = report.response
    if (!response.isV2) {
        LegacyInsights(report)
        return
    }
    // A served answer older than a minute says so; a fresh one says nothing. Pull down to recompute.
    report.updatedLine(System.currentTimeMillis())?.let {
        InsightsNote(it, modifier = Modifier.testTag("businessInsights.updated"))
    }
    KpiGrid(report)
    if (report.isZeroData) {
        ZeroDataCard(onSharePage = onSharePage, onShareMoment = onShareMoment, onOpenAsks = onOpenAsks)
        LocalPotentialCard(response.localPotential, radius, onRadius, onOpenMailCampaigns)
        return
    }
    InsightsCard(title = "Views over time", window = report.period.window, tag = "businessInsights.views", icon = PantopusIcon.Eye) {
        if (report.response.views == null) {
            QuietUnavailable("Page views", "businessInsights.views.unavailable")
        } else {
            InsightsDailyBars(days = report.days)
            report.dayCaption()?.let { InsightsNote(it) }
        }
        Spacer(Modifier.height(Spacing.s1))
        Text(
            text = "Where people found you",
            color = insightsPalette.text,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.semantics { heading() },
        )
        InsightsSourceBars(report.sources)
    }
    FunnelCard(report)
    PresenceCard(report, onShareMoment = onShareMoment, onOpenAsks = onOpenAsks)
    ServicesCard(report)
    CustomersCard(report, onOpenCustomers = onOpenCustomers, onOpenStatement = onOpenStatement)
    LocalPotentialCard(response.localPotential, radius, onRadius, onOpenMailCampaigns)
}

// MARK: - KPI row

@Composable
private fun KpiGrid(report: InsightsReport) {
    val kpis = report.kpis
    // Two to a row; one to a row at the largest text sizes so a number never wraps a letter at a time.
    val perRow = if (LocalDensity.current.fontScale >= 1.5f) 1 else 2
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.testTag("businessInsights.kpis")) {
        kpis.chunked(perRow).forEach { row ->
            Row(modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                row.forEach { kpi -> KpiTile(kpi, report.period, Modifier.weight(1f).fillMaxHeight()) }
                repeat(perRow - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun KpiTile(
    kpi: InsightsKpi,
    period: InsightsPeriod,
    modifier: Modifier = Modifier,
) {
    val palette = insightsPalette
    Column(
        modifier =
            modifier
                .clip(RoundedCornerShape(Radii.lg))
                .border(1.dp, palette.border, RoundedCornerShape(Radii.lg))
                .background(palette.surface)
                .padding(horizontal = Spacing.s3, vertical = 10.dp)
                .clearAndSetSemantics { contentDescription = kpi.spoken }
                .testTag("businessInsights.kpi.${kpi.id}"),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(text = kpi.label, color = palette.textSecondary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                text = kpi.value,
                color = palette.text,
                fontSize = 22.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.4).sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false),
            )
            TrendPill(kpi.trend, period)
        }
        Text(text = kpi.window, color = palette.textSecondary, fontSize = 11.sp)
        kpi.notes.forEach { Text(text = it, color = palette.textStrong, fontSize = 11.5.sp) }
    }
}

// MARK: - Discovery counts

@Composable
private fun FunnelCard(report: InsightsReport) {
    InsightsCard(
        title = "How people reach you",
        window = report.period.window,
        tag = "businessInsights.funnel",
        icon = PantopusIcon.MapPin,
    ) {
        val funnel = report.response.funnel
        if (funnel == null) {
            QuietUnavailable("These counts", "businessInsights.funnel.unavailable")
            return@InsightsCard
        }
        if (report.showsMapOpens) StatLine("Map card opens", funnel.mapCardOpens?.let { InsightsReport.count(it) })
        StatLine("Page views", (funnel.profileViews ?: report.response.views?.total)?.let { InsightsReport.count(it) })
        val taps = funnel.actionTaps
        StatLine("Action taps", taps?.let { InsightsReport.count(it.total) }, strong = true)
        InsightsNote(
            "Each is counted on its own: someone can open your page without opening a map card, so these aren't steps " +
                "of one path.",
        )
        val breakdown = report.tapBreakdown
        if (breakdown.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                breakdown.forEach { CountChip(label = it.label, count = InsightsReport.count(it.count)) }
            }
        } else if (taps != null) {
            InsightsNote("No one has tapped Call, Directions, Website, Message, Quote or Book yet in this period.")
        }
    }
}

// MARK: - Pulse & Moments

@Composable
private fun PresenceCard(
    report: InsightsReport,
    onShareMoment: (() -> Unit)?,
    onOpenAsks: (() -> Unit)?,
) {
    if (!report.showsMoments && !report.showsPulseReplies) return
    InsightsCard(
        title = "Pulse & Moments",
        window = report.period.window,
        tag = "businessInsights.presence",
        icon = PantopusIcon.Sparkles,
    ) {
        val presence = report.response.presence
        if (presence == null) {
            QuietUnavailable("Pulse and Moments numbers", "businessInsights.presence.unavailable")
            return@InsightsCard
        }
        if (report.showsMoments) {
            val moments = presence.moments
            if (moments == null) QuietUnavailable("Moments numbers", "businessInsights.moments.unavailable") else MomentsBlock(moments)
        }
        if (report.showsMoments && report.showsPulseReplies) HorizontalDivider(color = insightsPalette.borderSubtle)
        if (report.showsPulseReplies) {
            val replies = presence.pulseReplies
            if (replies == null) QuietUnavailable("Pulse reply numbers", "businessInsights.replies.unavailable") else RepliesBlock(replies)
        }
        val asks = presence.pulseReplies?.matchedAsksOpen ?: 0
        val share = onShareMoment.takeIf { report.showsMoments }
        val openAsks = onOpenAsks.takeIf { report.showsPulseReplies && asks > 0 }
        if (share != null || openAsks != null) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                share?.let { InsightsButton("Share a Moment", it, tag = "businessInsights.shareMoment", icon = PantopusIcon.Camera) }
                openAsks?.let {
                    InsightsLink(
                        title = "View $asks nearby ${if (asks == 1) "ask" else "asks"}",
                        onClick = it,
                        tag = "businessInsights.openAsks",
                    )
                }
            }
        }
    }
}

@Composable
private fun MomentsBlock(moments: BusinessInsightsMomentsDto) {
    val palette = insightsPalette
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1), modifier = Modifier.testTag("businessInsights.moments")) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                "Business Moments",
                color = palette.text,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.weight(1f),
            )
            if (moments.liveNowCount > 0) {
                Text(
                    text = "${moments.liveNowCount} live now",
                    color = palette.accent,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold,
                    modifier =
                        Modifier.clip(
                            RoundedCornerShape(Radii.pill),
                        ).background(palette.accentBg).padding(horizontal = 8.dp, vertical = 2.dp),
                )
            }
        }
        StatLine("Posted", InsightsReport.count(moments.postedCount))
        StatLine("Views", InsightsReport.count(moments.totalViews))
        StatLine("Action chip taps", InsightsReport.count(moments.actionTaps))
        moments.topMoment?.let { top ->
            Column(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(Radii.md))
                        .background(palette.sunken)
                        .padding(10.dp)
                        .semantics(mergeDescendants = true) {},
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Text("Top Moment", color = palette.textSecondary, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                top.caption?.takeIf { it.isNotBlank() }?.let {
                    Text("“$it”", color = palette.text, fontSize = 14.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                Text(
                    listOfNotNull(
                        InsightsReport.spokenCount(top.views, "view", "views"),
                        InsightsReport.spokenCount(top.actionTaps, "tap", "taps"),
                        top.actionLabel?.takeIf { it.isNotBlank() },
                    ).joinToString(" · "),
                    color = palette.textSecondary,
                    fontSize = 12.5.sp,
                )
            }
        }
    }
}

@Composable
private fun RepliesBlock(replies: BusinessInsightsPulseRepliesDto) {
    val palette = insightsPalette
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1), modifier = Modifier.testTag("businessInsights.replies")) {
        Text("Pulse replies", color = palette.text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        StatLine("Replies sent", InsightsReport.count(replies.repliesSent))
        StatLine("Marked Helpful", InsightsReport.count(replies.helpfulCount))
        replies.unsolicitedQuota?.takeIf { it.limit > 0 }?.let { quota ->
            InsightsNote("${quota.remaining} of ${quota.limit} replies to posts that didn't ask for you left · rolling 7 days")
        }
    }
}

// MARK: - Quotes & bookings

@Composable
private fun ServicesCard(report: InsightsReport) {
    val response = report.response
    InsightsCard(
        title = "Quotes & bookings",
        window = report.period.window,
        tag = "businessInsights.services",
        icon = PantopusIcon.FileText,
    ) {
        val services = response.services
        if (services == null) {
            QuietUnavailable("Quote and booking numbers", "businessInsights.services.unavailable")
        } else {
            StatLine("Quote requests", InsightsReport.count(services.quoteRequests))
            StatLine("Quotes sent", InsightsReport.count(services.quotesSent))
            StatLine(
                "Quotes accepted",
                InsightsReport.count(services.quotesAccepted) +
                    (services.quoteAcceptanceRate?.let { " · $it% of quotes sent" } ?: ""),
            )
            StatLine("Typical first reply", services.medianResponseMinutes?.let { InsightsReport.minutes(it) + " (median)" })
            if (report.showsBookings) {
                StatLine(
                    "Completed bookings",
                    InsightsReport.count(services.bookingsCompleted) +
                        if (services.bookingsCancelled > 0) " · ${services.bookingsCancelled} cancelled" else "",
                )
            }
            // Wave D: pickup orders, once the server counts them.
            services.ordersCompleted?.let { done ->
                StatLine(
                    "Completed pickup orders",
                    InsightsReport.count(done) + (services.orderAcceptanceRate?.let { " · $it% of orders accepted" } ?: ""),
                )
            }
        }
        HorizontalDivider(color = insightsPalette.borderSubtle)
        val reviews = response.reviews
        if (reviews == null) {
            QuietUnavailable("Review numbers", "businessInsights.reviews.unavailable")
        } else {
            val average = reviews.averageRating?.takeIf { reviews.count > 0 }
            StatLine(
                "New reviews",
                if (average != null) {
                    "${InsightsReport.count(reviews.count)} · " + String.format(java.util.Locale.US, "%.1f", average) + "★ average"
                } else {
                    InsightsReport.count(reviews.count)
                },
            ) { TrendPill(InsightsTrend.of(reviews.trendPct), report.period) }
            val allTime = reviews.averageRatingAllTime
            val totalReviews = reviews.totalCount
            if (allTime != null && totalReviews != null && totalReviews > 0) {
                StatLine(
                    "Rating · all-time",
                    String.format(java.util.Locale.US, "%.1f", allTime) + "★ from " +
                        InsightsReport.spokenCount(totalReviews, "review", "reviews"),
                )
            }
            reviews.unrepliedCount?.takeIf { it > 0 }?.let {
                InsightsNote("$it ${if (it == 1) "review is" else "reviews are"} waiting for your reply.")
            }
        }
    }
}

// MARK: - Customers & retention

@Composable
private fun CustomersCard(
    report: InsightsReport,
    onOpenCustomers: (() -> Unit)?,
    onOpenStatement: (() -> Unit)?,
) {
    val response = report.response
    InsightsCard(title = "Customers & retention", window = null, tag = "businessInsights.customers", icon = PantopusIcon.Users) {
        val customers = response.customers
        if (customers == null) {
            QuietUnavailable("Customer numbers", "businessInsights.customers.unavailable")
        } else {
            CustomerLines(customers, report.period)
        }
        // Money only with finance.view (rule 6): the server leaves revenue out, and so does this card.
        val revenue = response.revenue?.takeIf { report.canViewFinance }
        revenue?.let { RevenueLines(it, report.period) }
        onOpenCustomers?.let {
            InsightsLink(title = "Open Customers", onClick = it, tag = "businessInsights.openCustomers")
        }
        if (revenue != null) {
            onOpenStatement?.let {
                InsightsLink(title = "Monthly Statement", onClick = it, tag = "businessInsights.openStatement")
            }
        }
    }
}

@Composable
private fun CustomerLines(
    customers: BusinessInsightsCustomersDto,
    period: InsightsPeriod,
) {
    StatLine("Customers (all time)", InsightsReport.count(customers.total), strong = true)
    StatLine("New · ${period.window.lowercase()}", InsightsReport.count(customers.newInPeriod)) {
        TrendPill(InsightsTrend.of(customers.trend), period)
    }
    // A share of paying customers (rule 2); with none yet there is nothing to divide by.
    val rate = customers.repeatRate?.takeIf { customers.paidCustomers > 0 }
    StatLine(
        "Came back",
        rate?.let {
            "${InsightsReport.count(customers.repeatCustomers)} of ${InsightsReport.count(customers.paidCustomers)} paying customers · $it%"
        } ?: "No paying customers yet",
    )
    customers.bySource?.let {
        StatLine("Brought by Pantopus", InsightsReport.count(it.pantopus))
        StatLine("Your own customers", InsightsReport.count(it.own))
    }
}

@Composable
private fun RevenueLines(
    revenue: BusinessInsightsRevenueDto,
    period: InsightsPeriod,
) {
    HorizontalDivider(color = insightsPalette.borderSubtle)
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1), modifier = Modifier.testTag("businessInsights.revenue")) {
        Text(
            text = "Revenue · ${period.window.lowercase()}",
            color = insightsPalette.text,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.semantics { heading() },
        )
        val payments = InsightsReport.spokenCount(revenue.paidTransactions, "payment", "payments")
        StatLine(
            "Paid by customers ($payments)",
            InsightsReport.money(revenue.grossCents),
            strong = true,
        ) { TrendPill(InsightsTrend.of(revenue.trend), period) }
        if (revenue.refundedCents > 0) StatLine("Refunded", InsightsReport.money(revenue.refundedCents))
        revenue.feesCents?.takeIf { it > 0 }?.let { StatLine("Fees", InsightsReport.money(it)) }
        StatLine("Yours after refunds and fees", InsightsReport.money(revenue.netCents))
        if (revenue.tipsCents > 0) StatLine("Tips", InsightsReport.money(revenue.tipsCents))
        StatLine("Average payment", revenue.avgOrderCents?.takeIf { revenue.paidTransactions > 0 }?.let { InsightsReport.money(it) })
        revenue.byBasis?.let {
            StatLine("From customers Pantopus brought", InsightsReport.money(it.pantopusCents))
            StatLine("From your own customers", InsightsReport.money(it.ownCents))
        }
    }
}

// MARK: - Verified homes nearby (Local Potential)

@Composable
private fun LocalPotentialCard(
    potential: BusinessLocalPotentialDto?,
    radius: Int?,
    onRadius: (Int) -> Unit,
    onOpenMailCampaigns: (() -> Unit)?,
) {
    val palette = insightsPalette
    // Counted now, whatever period is picked.
    InsightsCard(title = "Verified homes nearby", window = "Now", tag = "businessInsights.localPotential", icon = PantopusIcon.Home) {
        if (potential == null) {
            QuietUnavailable("Verified homes nearby", "businessInsights.localPotential.unavailable")
            return@InsightsCard
        }
        if (potential.radii.isEmpty()) {
            // The server measures from the business's place on the map; there isn't one yet.
            InsightsNote(
                "Add your business's location to see the verified homes near it.",
                modifier = Modifier.testTag("businessInsights.localPotential.noPlace"),
            )
            return@InsightsCard
        }
        val chosen =
            potential.radii.firstOrNull { it.radiusMiles == radius }
                ?: potential.radii.firstOrNull { it.radiusMiles == potential.defaultRadiusMiles }
                ?: potential.radii.first()
        if (potential.radii.size > 1) {
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.testTag("businessInsights.radius")) {
                potential.radii.forEach { option ->
                    val isOn = option.radiusMiles == chosen.radiusMiles
                    Text(
                        text = "${option.radiusMiles} mi",
                        color = if (isOn) palette.onAccent else palette.textStrong,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier =
                            Modifier
                                .heightIn(min = 36.dp)
                                .clip(RoundedCornerShape(Radii.pill))
                                .background(if (isOn) palette.accent else palette.sunken)
                                .clickable(role = Role.Tab) { onRadius(option.radiusMiles) }
                                .padding(horizontal = 14.dp, vertical = 8.dp)
                                .semantics {
                                    this.selected = isOn
                                    contentDescription = "Within ${option.radiusMiles} ${if (option.radiusMiles == 1) "mile" else "miles"}"
                                    role = Role.Tab
                                }.testTag("businessInsights.radius.${option.radiusMiles}"),
                    )
                }
            }
        }
        val miles = "${chosen.radiusMiles} ${if (chosen.radiusMiles == 1) "mile" else "miles"}"
        // Only the server's banded words (rule 7, F-INV-3): never a raw count.
        val display = chosen.display?.takeIf { it.isNotBlank() } ?: "Growing nearby"
        Column(
            modifier = Modifier.semantics(mergeDescendants = true) {}.testTag("businessInsights.localPotential.reach"),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(text = display, color = palette.text, fontSize = 22.sp, fontWeight = FontWeight.Bold)
            Text(text = "within $miles", color = palette.textSecondary, fontSize = 13.sp)
        }
        if (chosen.tier == "forming") {
            InsightsNote("A number shows once enough homes here are verified, so no household can be singled out.")
        }
        if (potential.isHomeBased) {
            InsightsNote("Measured from your general area, never your home address.")
        }
        potential.categoryDemand30d?.let { demand ->
            val words = demand.display?.takeIf { it.isNotBlank() } ?: "No local requests in your categories yet"
            StatLine("Requests in your categories · last 30 days", words)
        }
        potential.mailCta?.let { cta -> MailCtaBox(cta.headline, cta.subcopy, cta.available, onOpenMailCampaigns) }
    }
}

@Composable
private fun MailCtaBox(
    headline: String?,
    subcopy: String?,
    available: Boolean,
    onOpen: (() -> Unit)?,
) {
    val palette = insightsPalette
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .border(1.dp, palette.border, RoundedCornerShape(Radii.md))
                .background(palette.accentBg)
                .padding(Spacing.s3)
                .testTag("businessInsights.mailCta"),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text("Digital Mailbox campaigns", color = palette.accent, fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.4.sp)
        Text(
            text = headline?.takeIf { it.isNotBlank() } ?: "Reach verified homes near you",
            color = palette.text,
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
        )
        subcopy?.takeIf { it.isNotBlank() }?.let { Text(it, color = palette.textStrong, fontSize = 13.sp) }
        InsightsNote(
            "Mailers and coupons reach verified homes that haven't turned local offers off. " +
                "This never changes your Pulse or map ranking.",
        )
        // The button only for a member who may open Mail & Offers.
        if (available && onOpen != null) {
            InsightsButton("Send a Digital Mailer", onOpen, tag = "businessInsights.mailCta.open", filled = true, icon = PantopusIcon.Mail)
        } else if (!available) {
            Text(
                text = "Coming soon",
                color = palette.textSecondary,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(palette.surface)
                        .border(1.dp, palette.border, RoundedCornerShape(Radii.pill))
                        .padding(horizontal = 12.dp, vertical = 6.dp)
                        .testTag("businessInsights.mailCta.soon"),
            )
        }
    }
}

// MARK: - Zero data, legacy, loading, error

@Composable
private fun ZeroDataCard(
    onSharePage: (() -> Unit)?,
    onShareMoment: (() -> Unit)?,
    onOpenAsks: (() -> Unit)?,
) {
    val palette = insightsPalette
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(palette.accentBg)
                .padding(Spacing.s4)
                .testTag("businessInsights.empty"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(icon = PantopusIcon.Sparkles, contentDescription = null, size = 22.dp, tint = palette.accent)
        Text(
            text = "Your Insights will fill in as neighbors find your page",
            color = palette.text,
            fontSize = 17.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.semantics { heading() },
        )
        Text(
            text = "Views, taps, quotes and customers show up here as they happen. A few ways to get started:",
            color = palette.textStrong,
            fontSize = 14.sp,
        )
        onSharePage?.let {
            InsightsButton("Share your page link", it, tag = "businessInsights.empty.sharePage", filled = true, icon = PantopusIcon.Share)
        }
        onShareMoment?.let {
            InsightsButton(
                "Share a Business Moment",
                it,
                tag = "businessInsights.empty.shareMoment",
                icon = PantopusIcon.Camera,
            )
        }
        onOpenAsks?.let {
            InsightsButton(
                "Check nearby Pulse asks",
                it,
                tag = "businessInsights.empty.asks",
                icon = PantopusIcon.MessageCircle,
            )
        }
    }
}

/** An older server (Wave F off): the three counts it sends, with their window and no invented trends. */
@Composable
private fun LegacyInsights(report: InsightsReport) {
    val response = report.response
    InsightsCard(title = "Your page", window = report.period.window, tag = "businessInsights.legacy", icon = PantopusIcon.Eye) {
        StatLine("Page views", response.views?.total?.let { InsightsReport.count(it) }, strong = true)
        StatLine("New followers", response.followers?.new?.let { InsightsReport.count(it) })
        StatLine("Followers · all-time", response.followers?.total?.let { InsightsReport.count(it) })
        StatLine("New reviews", response.reviews?.count?.let { InsightsReport.count(it) })
        InsightsNote("More detail arrives here when your Insights are upgraded.")
    }
}

@Composable
private fun InsightsSkeleton() {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3), modifier = Modifier.testTag("businessInsights.loading")) {
        repeat(2) {
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                Shimmer(width = 160.dp, height = 84.dp, cornerRadius = Radii.lg, modifier = Modifier.weight(1f))
                Shimmer(width = 160.dp, height = 84.dp, cornerRadius = Radii.lg, modifier = Modifier.weight(1f))
            }
        }
        Shimmer(width = 320.dp, height = 220.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
        Shimmer(width = 320.dp, height = 140.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
        Shimmer(width = 320.dp, height = 160.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
    }
}

@Composable
private fun InsightsError(
    state: BusinessInsightsUiState.Error,
    onRetry: () -> Unit,
) {
    val palette = insightsPalette
    Column(
        modifier = Modifier.fillMaxWidth().padding(top = Spacing.s10).testTag("businessInsights.error"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(icon = PantopusIcon.AlertCircle, contentDescription = null, size = 32.dp, tint = palette.textSecondary)
        Text(
            text = if (state.refused) "Insights are for your team" else "Couldn't load your insights",
            color = palette.text,
            fontSize = 17.sp,
            fontWeight = FontWeight.Bold,
        )
        Text(text = state.message, color = palette.textSecondary, fontSize = 14.sp)
        if (!state.refused) InsightsButton("Try again", onRetry, tag = "businessInsights.retry", filled = true)
    }
}
