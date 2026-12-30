@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "TooManyFunctions", "CyclomaticComplexMethod", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.mailbox.local_offers

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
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
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.core.routing.MapsPlace
import app.pantopus.android.core.routing.WebLinkFallback
import app.pantopus.android.core.routing.openInMapsApp
import app.pantopus.android.data.api.models.mailoffers.LocalOfferDto
import app.pantopus.android.data.api.models.mailoffers.OfferQrDto
import app.pantopus.android.data.api.models.mailoffers.OfferRedemptionDto
import app.pantopus.android.data.orders.clockWords
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.ProgressRing
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.screens.businesses.mail_offers.Over
import app.pantopus.android.ui.screens.businesses.mail_offers.ResultsCard
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.scheduling.bookingpage.QrCanvas
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.util.Locale

/** Where the coupon page sends the person next. */
data class LocalOfferRoutes(
    val onBack: () -> Unit,
    /** The existing invoice checkout, with the coupon attached. */
    val onOpenInvoice: (invoiceId: String, redemptionId: String, deliveryId: String) -> Unit,
    /** The business's page; `fromNote`: opened from a note of its own, not an offer. */
    val onOpenBusiness: (businessId: String, fromNote: Boolean) -> Unit,
    /** The coupon's letter in the Vault, once it is saved there. */
    val onOpenVaultMail: (mailId: String) -> Unit,
    /** The app's booking flow for one service of a booking page. */
    val onOpenBooking: (pageSlug: String, eventTypeSlug: String) -> Unit = { _, _ -> },
    /** Opens the counter's payment page in the app, the coupon on it; false when this isn't an address it can open. */
    val onOpenPayment: (url: String) -> Boolean = { false },
    /** The business's storefront with the coupon on the bag, on [itemId] when there is one (Wave D). */
    val onOpenStorefront: (businessId: String, itemId: String?, deliveryId: String) -> Unit = { _, _, _ -> },
)

/**
 * Wave E: a Local Offer opened from the Home drawer's shelf: the perforated ticket, Order with the coupon or the
 * in-store QR, Save to Vault, Directions, Share with household, and the footer that stops the business or opens the
 * household's offer settings. Nothing here mentions rewards unless the server says this read can earn one.
 */
@Composable
fun LocalOfferScreen(
    routes: LocalOfferRoutes,
    viewModel: LocalOfferViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    val context = LocalContext.current
    var showSettings by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(Unit) { viewModel.load() }
    // Only time this page is really in front counts toward the read.
    LifecycleResumeEffect(Unit) {
        viewModel.onForeground()
        onPauseOrDispose { viewModel.onBackground() }
    }
    LaunchedEffect(Unit) {
        viewModel.events.collect { event ->
            when (event) {
                is LocalOfferEvent.OpenInvoice -> routes.onOpenInvoice(event.invoiceId, event.redemptionId, event.deliveryId)
                is LocalOfferEvent.OpenBusiness -> routes.onOpenBusiness(event.businessId, false)
                is LocalOfferEvent.OpenStorefront -> routes.onOpenStorefront(event.businessId, event.itemId, event.deliveryId)
                is LocalOfferEvent.OpenBooking -> routes.onOpenBooking(event.pageSlug, event.eventTypeSlug)
                // The counter is paid in the app; a checkout only the website has opens in the browser.
                is LocalOfferEvent.OpenWeb ->
                    if (!routes.onOpenPayment(event.url)) ExternalLinks.webUri(event.url)?.let { WebLinkFallback.open(context, it) }
                is LocalOfferEvent.Toast -> if (event.isError) toast.error(event.text) else toast.success(event.text)
                is LocalOfferEvent.Stopped -> {
                    android.widget.Toast.makeText(context, event.text, android.widget.Toast.LENGTH_LONG).show()
                    routes.onBack()
                }
            }
        }
    }

    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("localOffer")) {
        Column(Modifier.fillMaxSize()) {
            val format = (state as? LocalOfferUiState.Loaded)?.content?.offer?.creative?.format
            ContentDetailTopBar(title = if (format == "customer_note") "Note" else "Local offer", onBack = routes.onBack)
            when (val shown = state) {
                LocalOfferUiState.Loading -> OfferLoading()
                is LocalOfferUiState.Error ->
                    EmptyState(
                        icon = if (shown.gone) PantopusIcon.MailOpen else PantopusIcon.AlertCircle,
                        headline = if (shown.gone) "This offer is gone" else "Couldn't open this offer",
                        subcopy = shown.message,
                        ctaTitle = if (shown.gone) "Back to Mail" else "Try again",
                        onCta = if (shown.gone) routes.onBack else viewModel::retry,
                        tint = PantopusColors.warmAmberBg,
                        accent = PantopusColors.warmAmber,
                        modifier = Modifier.testTag("localOffer.error"),
                    )
                is LocalOfferUiState.Loaded ->
                    OfferBody(
                        content = shown.content,
                        viewModel = viewModel,
                        onOpenVaultMail = routes.onOpenVaultMail,
                        onOpenBusiness = { businessId ->
                            viewModel.tapped("profile")
                            routes.onOpenBusiness(businessId, shown.content.offer.creative.format == "customer_note")
                        },
                        onDirections = {
                            viewModel.tapped("directions")
                            context.openDirections(shown.content.offer)
                        },
                        onShare = viewModel::share,
                        onOpenSettings = { showSettings = shown.content.homeId },
                    )
            }
        }
        ToastHost(controller = toast)
    }
    showSettings?.let { home -> HouseholdOfferSettingsSheet(homeId = home, onDismiss = { showSettings = null }) }
}

@Composable
private fun OfferLoading() {
    Column(
        modifier = Modifier.fillMaxSize().padding(Spacing.s4).testTag("localOffer.loading"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        Shimmer(width = 360.dp, height = 220.dp, cornerRadius = 18.dp, modifier = Modifier.fillMaxWidth())
        Shimmer(width = 360.dp, height = 48.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
        Shimmer(width = 220.dp, height = 16.dp)
    }
}

@Composable
private fun OfferBody(
    content: LocalOfferContent,
    viewModel: LocalOfferViewModel,
    onOpenVaultMail: (String) -> Unit,
    onOpenBusiness: (String) -> Unit,
    onDirections: () -> Unit,
    onShare: () -> Unit,
    onOpenSettings: () -> Unit,
) {
    val offer = content.offer
    val creative = offer.creative
    val live = !offer.isRedeemed && !offer.isExpired
    val held = offer.redemption?.takeIf { live && it.isHeld }
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Spacing.s4)
                .padding(top = Spacing.s4, bottom = Spacing.s8),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        content.readMark?.let { ReadMark(it) }
        MailOfferTicket(ticketModel(offer, content.qr))
        if (offer.isRedeemed) RedeemedCard(offer)
        creative.body?.takeIf { it.isNotBlank() }?.let { Text(it, color = PantopusColors.appText, fontSize = 15.sp, lineHeight = 22.sp) }

        held?.let { HeldByCheckout(it, content.working, viewModel::cancelCheckout) }
        if (live && creative.isCoupon) {
            if (creative.allowsOrder) {
                PrimaryButton(
                    title = orderTitle(creative),
                    onClick = viewModel::order,
                    isLoading = content.working == OfferAction.Order,
                    isEnabled = content.working == null && held == null,
                    modifier = Modifier.fillMaxWidth().testTag("localOffer.order"),
                )
            }
            if (creative.allowsQr) {
                val title = if (creative.allowsOrder) "Show QR in store" else "Show QR at checkout"
                if (content.qr == null) {
                    if (creative.allowsOrder) {
                        GhostButton(
                            title = title,
                            onClick = viewModel::showQr,
                            isLoading = content.working == OfferAction.Qr,
                            isEnabled = content.working == null && held == null,
                            modifier = Modifier.fillMaxWidth().testTag("localOffer.showQr"),
                        )
                    } else {
                        PrimaryButton(
                            title = title,
                            onClick = viewModel::showQr,
                            isLoading = content.working == OfferAction.Qr,
                            isEnabled = content.working == null && held == null,
                            modifier = Modifier.fillMaxWidth().testTag("localOffer.showQr"),
                        )
                    }
                } else {
                    QrPanel(
                        qr = content.qr,
                        expired = content.qrExpired,
                        businessName = offer.business.name,
                        onHide = viewModel::hideQr,
                    )
                }
            }
        }
        val ctaUri = if (live && !creative.ctaLabel.isNullOrBlank()) ExternalLinks.webUri(creative.ctaUrl) else null
        if (ctaUri != null && !creative.ctaLabel.isNullOrBlank()) {
            val context = LocalContext.current
            GhostButton(
                title = creative.ctaLabel,
                onClick = {
                    viewModel.tapped("website")
                    ExternalLinks.open(context, creative.ctaUrl)
                },
                modifier = Modifier.fillMaxWidth().testTag("localOffer.cta"),
            )
        }
        content.note?.let {
            Text(
                it,
                color = PantopusColors.success,
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                modifier = Modifier.testTag("localOffer.note"),
            )
        }

        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
            if (creative.isCoupon && !offer.isExpired) {
                val saved = offer.vaultMailId
                QuietAction(
                    icon = if (saved != null) PantopusIcon.Check else PantopusIcon.Bookmark,
                    label = if (saved != null) "In your Vault" else "Save to Vault",
                    testTag = "localOffer.save",
                    enabled = content.working == null,
                    modifier = Modifier.weight(1f).fillMaxHeight(),
                ) { if (saved != null) onOpenVaultMail(saved) else viewModel.saveToVault() }
            }
            QuietAction(
                PantopusIcon.Navigation,
                "Directions",
                "localOffer.directions",
                modifier = Modifier.weight(1f).fillMaxHeight(),
                onClick = onDirections,
            )
            // A piece that came to the Home is the household's; a note is the person's own.
            if (live && content.homeId != null && creative.format != "customer_note") {
                QuietAction(
                    PantopusIcon.Share,
                    "Share with household",
                    "localOffer.share",
                    enabled = content.working == null,
                    modifier = Modifier.weight(1f).fillMaxHeight(),
                    onClick = onShare,
                )
            }
        }

        creative.finePrint?.takeIf { it.isNotBlank() }?.let {
            Text(
                it,
                color = PantopusColors.appTextMuted,
                fontSize = 12.sp,
                lineHeight = 17.sp,
                modifier = Modifier.testTag("localOffer.finePrint"),
            )
        }

        offer.why?.let { why ->
            ResultsCard(Modifier.testTag("localOffer.why")) {
                Over("Why am I seeing this?")
                Text(why.text, color = PantopusColors.appText, fontSize = 14.sp, lineHeight = 21.sp)
                Text(why.privacy, color = PantopusColors.appTextSecondary, fontSize = 14.sp, lineHeight = 21.sp)
            }
        }
        if (offer.feedbackChoices.isNotEmpty()) {
            UsefulCard(
                offer = offer,
                enabled = content.working == null,
                onSay = viewModel::say,
            )
        }

        // Always there: the way out.
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Radii.xl))
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl)),
        ) {
            FooterRow(
                label = "See ${offer.business.name}",
                icon = PantopusIcon.Store,
                testTag = "localOffer.business",
            ) { onOpenBusiness(offer.business.id) }
            Box(Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorderSubtle))
            FooterRow(
                label = "Stop ${if (creative.format == "customer_note") "notes" else "offers"} from ${offer.business.name}",
                icon = PantopusIcon.Ban,
                testTag = "localOffer.stop",
                enabled = content.working == null,
                onClick = viewModel::stopBusiness,
            )
            if (content.homeId != null) {
                Box(Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorderSubtle))
                FooterRow(
                    label = "Household offer settings",
                    icon = PantopusIcon.Settings,
                    testTag = "localOffer.settings",
                    onClick = onOpenSettings,
                )
            }
        }
    }
}

/** "Is this useful?": a say in what comes next, which the business never sees. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun UsefulCard(
    offer: LocalOfferDto,
    enabled: Boolean,
    onSay: (String) -> Unit,
) {
    ResultsCard(Modifier.testTag("localOffer.useful")) {
        Over("Is this useful?")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            offer.feedbackChoices.forEach { choice ->
                val on = offer.feedback == choice.key
                Box(
                    contentAlignment = Alignment.Center,
                    modifier =
                        Modifier
                            .clip(RoundedCornerShape(Radii.pill))
                            .background(if (on) PantopusColors.primary600 else PantopusColors.appSurface)
                            .border(1.dp, if (on) PantopusColors.primary600 else PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                            .clickable(enabled = enabled, role = Role.Button) { onSay(choice.key) }
                            .semantics { selected = on }
                            .heightIn(min = 40.dp)
                            .padding(horizontal = 14.dp, vertical = Spacing.s2)
                            .testTag("localOffer.say.${choice.key}"),
                ) {
                    Text(
                        choice.label,
                        color = if (on) PantopusColors.appTextInverse else PantopusColors.appText,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }
        }
        Text("${offer.business.name} never sees this.", color = PantopusColors.appTextMuted, fontSize = 12.sp)
    }
}

/** "Order with 25% off", "Order with $5 off"; a free item or a two-for-one names no amount. */
private fun orderTitle(creative: app.pantopus.android.data.api.models.mailoffers.OfferCreativeDto): String =
    when (creative.discountType) {
        "percentage", "fixed" -> "Order with ${creative.discountLabel.orEmpty().lowercase()}"
        else -> "Order with this coupon"
    }

private fun ticketModel(
    offer: LocalOfferDto,
    qr: OfferQrDto?,
): MailOfferTicketModel {
    val creative = offer.creative
    val minimum = creative.minPurchaseCents.takeIf { it > 0 }?.let { "${MoneyText.money(it)} minimum" }
    return MailOfferTicketModel(
        businessName = offer.business.name,
        initials = offer.business.initials,
        logoUrl = offer.business.logoUrl,
        verified = offer.business.verified,
        // "★ 4.8 · 0.4 mi · Open · closes 6 PM", from what the business's public page shows; else what the piece is.
        businessLine =
            listOfNotNull(
                offer.business.rating?.let { String.format(Locale.US, "★ %.1f", it) },
                offer.distanceMiles?.let { String.format(Locale.US, "%.1f mi", it) },
                offer.hours?.openLine?.takeIf { it.isNotBlank() },
            ).joinToString(" · ").ifBlank {
                when {
                    creative.isCoupon -> "Local offer"
                    creative.format == "customer_note" -> "A note to you"
                    else -> "Local mail"
                }
            },
        verificationText = offer.business.verification?.text,
        heroImageUrl = creative.heroImageUrl,
        discountLabel = creative.discountLabel,
        headline = creative.headline,
        subline = creative.subline,
        termsLine = if (creative.isCoupon) listOfNotNull(minimum, "1 per home").joinToString(" · ") else null,
        daysLeftLabel =
            when {
                // A note is a letter, not an offer running out.
                creative.format == "customer_note" -> null
                offer.isRedeemed -> "Redeemed"
                offer.isExpired -> "Expired"
                // The server counts today: at 1, this is its last day.
                offer.daysLeft <= 1 -> "Last day"
                else -> "${offer.daysLeft} days left"
            },
        code = qr?.manualCode,
        spent = offer.isRedeemed || offer.isExpired,
        stub = creative.isCoupon,
    )
}

/** Tier E3 only: the quiet ring that fills while the page is read, then the reward. */
@Composable
private fun ReadMark(mark: OfferReadMark) {
    Row(
        modifier = Modifier.fillMaxWidth().testTag("localOffer.readMark"),
        horizontalArrangement = Arrangement.End,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                    .padding(horizontal = 10.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            when (mark) {
                is OfferReadMark.Reading -> {
                    ProgressRing(
                        progress = mark.progress,
                        diameter = 16.dp,
                        lineWidth = 2.5.dp,
                        tint = PantopusColors.success,
                        contentDescription = "Reading",
                    )
                    Text("Reading…", color = PantopusColors.appTextSecondary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                }
                is OfferReadMark.Earned -> {
                    PantopusIconImage(PantopusIcon.CheckCircle, contentDescription = null, size = 15.dp, tint = PantopusColors.success)
                    Text(mark.text, color = PantopusColors.success, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

@Composable
private fun RedeemedCard(offer: LocalOfferDto) {
    val saved = offer.redemption?.discountAppliedCents?.takeIf { it > 0 }?.let { "Saved ${MoneyText.money(it)}" }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.successBg)
                .border(1.dp, PantopusColors.successLight, RoundedCornerShape(Radii.xl))
                .padding(Spacing.s4)
                .testTag("localOffer.redeemed"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(PantopusIcon.CheckCircle, contentDescription = null, size = 26.dp, tint = PantopusColors.success)
        Column {
            Text(
                listOfNotNull("Redeemed at ${offer.business.name}", saved).joinToString(" · "),
                color = PantopusColors.appText,
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
            )
            Text(
                if (offer.redemption?.where == "online") "Used on a Pantopus order." else "Used in store. This coupon can't be used again.",
                color = PantopusColors.appTextSecondary,
                fontSize = 13.sp,
            )
        }
    }
}

/**
 * Why the coupon can't be used now, and the way to have it back. With no end time an order that was sent has it: that is called
 * off from the order, never from here.
 */
@Composable
private fun HeldByCheckout(
    held: OfferRedemptionDto,
    working: OfferAction?,
    onCancel: (version: String) -> Unit,
) {
    val end = clockWords(held.reservedUntil)
    val version = held.reservationVersion
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurfaceSunken)
                .padding(Spacing.s3)
                .testTag("localOffer.held"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            end?.let { "A checkout is holding this coupon until $it." }
                ?: "An order is using this coupon. If the order ends without it, the coupon comes back.",
            color = PantopusColors.appText,
            fontSize = 14.sp,
            lineHeight = 20.sp,
        )
        if (end != null && version != null) {
            GhostButton(
                title = "Cancel that checkout",
                onClick = { onCancel(version) },
                isLoading = working == OfferAction.Release,
                isEnabled = working == null,
                modifier = Modifier.fillMaxWidth().testTag("localOffer.cancelCheckout"),
            )
        }
    }
}

/** The in-store code: a bright QR inside a slowly turning border, the code a cashier can type, and what to do. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun QrPanel(
    qr: OfferQrDto,
    /** The QR's time ran out and no new one has come: it isn't drawn, and the typed code stands for it. */
    expired: Boolean,
    businessName: String,
    onHide: () -> Unit,
) {
    // The code opens under the ticket, below the fold when the offer has a photo: bring all of it into view.
    val requester = remember { BringIntoViewRequester() }
    LaunchedEffect(Unit) { requester.bringIntoView() }
    Column(
        modifier =
            Modifier
                .bringIntoViewRequester(requester)
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .padding(Spacing.s4)
                .testTag("localOffer.qr"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text("Show this to $businessName staff", color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.Bold)
        if (expired) QrRanOut() else LiveQr(qr.qrPayload)
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(if (expired) "They can type" else "Or they can type", color = PantopusColors.appTextSecondary, fontSize = 12.sp)
            Text(
                qr.manualCode,
                color = PantopusColors.appText,
                fontSize = 22.sp,
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.ExtraBold,
                letterSpacing = 1.sp,
                modifier = Modifier.testTag("localOffer.qr.manualCode"),
            )
        }
        if (!expired) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Box(Modifier.size(8.dp).clip(CircleShape).background(PantopusColors.success))
                Text("Live code · single use", color = PantopusColors.success, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            }
        }
        Text(
            "Keep this screen open for staff to scan. The code renews itself every few minutes.",
            color = PantopusColors.appTextSecondary,
            fontSize = 12.sp,
            textAlign = TextAlign.Center,
        )
        Text(
            "Hide code",
            color = PantopusColors.primary600,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .clickable(role = Role.Button, onClick = onHide)
                    .padding(horizontal = Spacing.s3, vertical = 6.dp)
                    .testTag("localOffer.qr.hide"),
        )
    }
}

/** The QR inside its moving border. */
@Composable
private fun LiveQr(payload: String) {
    val turn = rememberInfiniteTransition(label = "qrShimmer")
    val angle by turn.animateFloat(
        initialValue = 0f,
        targetValue = 360f,
        animationSpec = infiniteRepeatable(tween(durationMillis = 4000, easing = LinearEasing), RepeatMode.Restart),
        label = "qrShimmerAngle",
    )
    val shimmer = listOf(PantopusColors.primary600, PantopusColors.success, PantopusColors.warmAmber, PantopusColors.primary600)
    Box(
        modifier =
            Modifier
                .size(232.dp)
                .clip(RoundedCornerShape(22.dp))
                // The moving border: a colour sweep turning behind the white code, so a screenshot is plainly not the live page.
                .drawBehind { rotate(angle) { drawCircle(Brush.sweepGradient(shimmer), radius = size.maxDimension) } }
                .testTag("localOffer.qr.shimmer"),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            modifier =
                Modifier.size(
                    220.dp,
                ).clip(RoundedCornerShape(Radii.xl)).background(PantopusColors.appSurface).padding(Spacing.s3),
            contentAlignment = Alignment.Center,
        ) {
            QrCanvas(
                url = payload,
                modifier = Modifier.fillMaxSize().semantics { contentDescription = "Coupon QR code" }.testTag("localOffer.qr.code"),
            )
        }
    }
}

/** In the QR's place while a new one can't be had. */
@Composable
private fun QrRanOut() {
    Box(
        modifier =
            Modifier
                .size(232.dp)
                .clip(RoundedCornerShape(22.dp))
                .background(PantopusColors.appSurfaceSunken)
                .padding(Spacing.s4)
                .testTag("localOffer.qr.expired"),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            "This QR has run out. Getting a new one… Check your connection if it doesn't come.",
            color = PantopusColors.appTextSecondary,
            fontSize = 13.sp,
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun QuietAction(
    icon: PantopusIcon,
    label: String,
    testTag: String,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Column(
        modifier =
            modifier
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s2, vertical = 10.dp)
                .testTag(testTag),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(icon, contentDescription = null, size = 18.dp, tint = PantopusColors.primary600)
        Text(
            label,
            color = PantopusColors.appText,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center,
            maxLines = 2,
        )
    }
}

@Composable
private fun FooterRow(
    label: String,
    icon: PantopusIcon,
    testTag: String,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s4, vertical = 14.dp)
                .testTag(testTag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(icon, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextSecondary)
        Text(label, color = PantopusColors.appText, fontSize = 14.sp, modifier = Modifier.weight(1f))
        PantopusIconImage(PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextMuted)
    }
}

/**
 * Directions in the maps app the person picks. A storefront opens at its address (or its point); a business that keeps its
 * address private sends only an approximate point, so it is looked up by name and town, never by that point.
 */
private fun android.content.Context.openDirections(offer: LocalOfferDto) {
    val place = offer.place
    val address = listOfNotNull(place?.address, place?.city, place?.state, place?.zipcode).filter { it.isNotBlank() }.joinToString(", ")
    val exact = place != null && !place.approximate
    openInMapsApp(
        when {
            exact && !place?.address.isNullOrBlank() -> MapsPlace.words(address)
            exact && place?.latitude != null && place.longitude != null ->
                MapsPlace.point(place.latitude, place.longitude, offer.business.name)
            else -> MapsPlace.words(listOfNotNull(offer.business.name, place?.city, place?.state).joinToString(", "), showsWay = false)
        },
    )
}
