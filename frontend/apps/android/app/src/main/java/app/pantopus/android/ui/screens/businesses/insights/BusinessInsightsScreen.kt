@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "TooManyFunctions", "LongParameterList", "CyclomaticComplexMethod")
@file:OptIn(ExperimentalMaterial3Api::class)

package app.pantopus.android.ui.screens.businesses.insights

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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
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
    /** What the page's tiles, buttons and links open; null for one this person can't, which isn't drawn. */
    run: InsightsRun = { _, _ -> null },
    /** Mail & Offers, from the verified homes card; null for someone who may not open it. */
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
                            run = { action, itemId -> if (action == "share_page") sharePage else run(action, itemId) },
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
                        text = option.span,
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
    run: InsightsRun,
    onOpenMailCampaigns: (() -> Unit)?,
) {
    val response = report.response
    val page = response.page
    if (page == null) {
        LegacyInsights(report)
        return
    }
    // A served answer older than a minute says so; a fresh one says nothing. Pull down to recompute.
    val updated = report.updatedLine(System.currentTimeMillis())
    listOfNotNull(page.intro, updated).takeIf { it.isNotEmpty() }?.let {
        InsightsNote(it.joinToString(" "), modifier = Modifier.testTag("businessInsights.updated"))
    }
    if (page.tiles.isNotEmpty()) InsightsTiles(page.tiles, run)
    page.cards.forEach { card ->
        InsightsPageCard(
            card = card,
            run = run,
            views = {
                InsightsDailyBars(days = report.days)
                report.dayCaption()?.let { InsightsNote(it) }
            },
            homes = { canSend -> NearbyHomes(response.localPotential, radius, onRadius, canSend, onOpenMailCampaigns) },
        )
    }
    page.foot?.let { InsightsNote(it) }
}

// MARK: - Verified homes nearby (Local Potential)

@Composable
private fun NearbyHomes(
    potential: BusinessLocalPotentialDto?,
    radius: Int?,
    onRadius: (Int) -> Unit,
    canSend: Boolean,
    onOpenMailCampaigns: (() -> Unit)?,
) {
    val palette = insightsPalette
    if (potential == null) {
        QuietUnavailable("Verified homes nearby", "businessInsights.localPotential.unavailable")
        return
    }
    if (potential.radii.isEmpty()) {
        // The server measures from the business's place on the map; there isn't one yet.
        InsightsNote(
            "Add your business's location to see the verified homes near it.",
            modifier = Modifier.testTag("businessInsights.localPotential.noPlace"),
        )
        return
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
    potential.mailCta?.let { cta -> MailCtaBox(cta.headline, cta.subcopy, cta.available, canSend, onOpenMailCampaigns) }
}

@Composable
private fun MailCtaBox(
    headline: String?,
    subcopy: String?,
    available: Boolean,
    canSend: Boolean,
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
            InsightsButton(
                if (canSend) "Send local mail" else "Open Mail & Offers",
                onOpen,
                tag = "businessInsights.mailCta.open",
                modifier = Modifier.fillMaxWidth(),
                filled = true,
                icon = PantopusIcon.Mail,
            )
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

// MARK: - Legacy, loading, error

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
