@file:Suppress(
    "MagicNumber",
    "LongMethod",
    "PackageNaming",
    "TooManyFunctions",
    "LongParameterList",
    "ComplexMethod",
)

package app.pantopus.android.ui.screens.businesses.owner_dashboard

import androidx.activity.compose.BackHandler
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.businesses.BusinessPermission
import app.pantopus.android.ui.components.BizStatusBadge
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.IdentityPillar
import app.pantopus.android.ui.components.LocalHostedTop
import app.pantopus.android.ui.components.MapPreview
import app.pantopus.android.ui.components.RatingDistribution
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastAppearance
import app.pantopus.android.ui.components.toastDurationMillis
import app.pantopus.android.ui.screens.business_profile.BusinessOpenState
import app.pantopus.android.ui.screens.business_profile.BusinessProfileContent
import app.pantopus.android.ui.screens.business_profile.BusinessProfileLoadedFrame
import app.pantopus.android.ui.screens.business_profile.BusinessServiceArea
import app.pantopus.android.ui.screens.business_profile.BusinessServiceRow
import app.pantopus.android.ui.screens.business_profile.components.CategoryRow
import app.pantopus.android.ui.screens.business_profile.components.EmptyBlock
import app.pantopus.android.ui.screens.business_profile.components.HoursTable
import app.pantopus.android.ui.screens.businesses.canEditHours
import app.pantopus.android.ui.screens.businesses.canManageCatalog
import app.pantopus.android.ui.screens.businesses.canOpenInvoices
import app.pantopus.android.ui.screens.businesses.canOpenLegal
import app.pantopus.android.ui.screens.businesses.canOpenPayments
import app.pantopus.android.ui.screens.businesses.catalog.BusinessCatalogScreen
import app.pantopus.android.ui.screens.businesses.claim.BusinessClaimEntries
import app.pantopus.android.ui.screens.businesses.inbox.BusinessInboxScreen
import app.pantopus.android.ui.screens.businesses.inbox.BusinessInboxSection
import app.pantopus.android.ui.screens.businesses.insights.BusinessInsightsScreen
import app.pantopus.android.ui.screens.businesses.loyalty.PunchCardEntryViewModel
import app.pantopus.android.ui.screens.businesses.mail_offers.MailOffersEntryViewModel
import app.pantopus.android.ui.screens.businesses.mail_offers.ScanCouponSheet
import app.pantopus.android.ui.screens.businesses.mail_offers.ScanCouponViewModel
import app.pantopus.android.ui.screens.businesses.owner_dashboard.components.FoundingOfferBanner
import app.pantopus.android.ui.screens.businesses.owner_dashboard.components.InsightTiles
import app.pantopus.android.ui.screens.businesses.owner_dashboard.components.OwnerActionQueuePills
import app.pantopus.android.ui.screens.businesses.owner_dashboard.components.OwnerHeaderBanner
import app.pantopus.android.ui.screens.businesses.owner_dashboard.components.OwnerLiveBar
import app.pantopus.android.ui.screens.businesses.owner_dashboard.components.OwnerNavRow
import app.pantopus.android.ui.screens.businesses.owner_dashboard.components.OwnerTopBar
import app.pantopus.android.ui.screens.businesses.owner_dashboard.components.PreviewBar
import app.pantopus.android.ui.screens.businesses.owner_dashboard.components.ProfileStrengthCard
import app.pantopus.android.ui.screens.businesses.owner_dashboard.components.ReviewReplyComposer
import app.pantopus.android.ui.screens.businesses.team.BusinessRole
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * A10.7 — the single-business owner dashboard, the owner-facing twin of
 * A10.6. Two in-screen frames toggled instantly:
 *   · OWNER / EDIT — owner chrome, insight tiles, a profile-strength card,
 *     edit-affordance sections opening Edit Business Page (A13.10), a
 *     per-review reply composer, and a "Preview · Edit page" dock.
 *   · PREVIEW AS NEIGHBOR — the EXACT A10.6 public render
 *     ([BusinessProfileLoadedFrame], B3.1) under a dark [PreviewBar]; no
 *     owner affordances leak through.
 *
 * Owner ↔ preview is an in-screen, instant toggle. Business violet
 * throughout; loading uses shimmer skeletons. Mirrors iOS
 * `BusinessOwnerView.swift`.
 */
@Composable
fun BusinessOwnerScreen(
    onBack: () -> Unit,
    onEditPage: () -> Unit = {},
    onOpenSettings: () -> Unit = {},
    onOpenTeam: () -> Unit = {},
    /** C4 — opens the custom Pages CMS (block builder + revision history). */
    onOpenPages: () -> Unit = {},
    /** C3 — owner money + legal surfaces. */
    onOpenPayments: () -> Unit = {},
    onOpenInvoices: () -> Unit = {},
    onOpenLegal: () -> Unit = {},
    /** Wave A — the Money hub (invoices and links, payments, statement, people you know, payouts). */
    onOpenMoney: () -> Unit = {},
    /** Fast business onboarding: the claim banner (`business_claim`) and "Your business file" (`business_file`). */
    onClaim: () -> Unit = {},
    onOpenFile: () -> Unit = {},
    /** Business-inbox row taps — opens a chat room (`roomId`, counterpart
     *  name, counterpart handle) or a matched neighborhood post. */
    onOpenChatRoom: (String, String, String) -> Unit = { _, _, _ -> },
    onOpenPost: (String) -> Unit = {},
    /** Wave B — opens posting a Moment as this business. */
    onShareMoment: (String) -> Unit = {},
    /** Wave F — People you know (the CRM), straight from the dashboard and Insights; null hides those entries. */
    onOpenCustomers: (() -> Unit)? = null,
    /** Wave F — Insights' "Monthly Statement" link to the Money hub's statement. */
    onOpenStatement: () -> Unit = {},
    /**
     * Wave E: "Mail & Offers" (the business's name goes along for the composer's ticket preview).
     * `starts`: a new mailer of that kind opens there (`coupon`, `customer_note`).
     */
    onOpenMailOffers: (businessName: String, starts: String?) -> Unit = { _, _ -> },
    /** A catalog item's editor (Insights' "Update … stock"). */
    onOpenCatalogItem: (itemId: String?) -> Unit = {},
    /** Business Mode's Reviews tab; null: the dashboard's own reviews. */
    onOpenReviewsTab: (() -> Unit)? = null,
    /** Its bookings and how it is booked, while online booking is on; null hides them. */
    onOpenBookings: (() -> Unit)? = null,
    onOpenBookingSetup: () -> Unit = {},
    /** Its locations, with their weekly and holiday hours. */
    onOpenLocations: () -> Unit = {},
    /** Wave D: its live order queue. */
    onOpenOrders: () -> Unit = {},
    /** Wave 1: the business's punch card. */
    onOpenPunchCard: () -> Unit = {},
    /** Opens on one of its sections ([OwnerSection]), from the side menu or a link; Back there leaves the business. */
    section: OwnerSection? = null,
    viewModel: BusinessOwnerViewModel = hiltViewModel(),
    momentOptions: OwnerMomentEntryViewModel = hiltViewModel(),
    mailOffers: MailOffersEntryViewModel = hiltViewModel(),
    couponScanner: ScanCouponViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val toast by viewModel.toast.collectAsStateWithLifecycle()
    // Wave E: both ways in show only while `business_mail_campaigns` is on for this person.
    val mailOffersOn by mailOffers.on.collectAsStateWithLifecycle()
    var scanningCoupon by rememberSaveable { mutableStateOf(section == OwnerSection.Scan) }
    val storefronts by momentOptions.storefronts.collectAsStateWithLifecycle()
    // Saved, so returning from a customer conversation lands back in the inbox it was opened from.
    var mode by rememberSaveable { mutableStateOf(section?.mode ?: OwnerViewMode.Owner) }
    // These sections share the dashboard's lifecycle. Back must recheck access and due orders even without a resume.
    val returnToOwner = {
        viewModel.refresh()
        mode = OwnerViewMode.Owner
    }
    val leaveSection = { if (section?.mode == mode) onBack() else returnToOwner() }
    // The dashboard's "Import your menu and services" opened the catalog: its importer comes up with the website filled in.
    var importsCatalog by rememberSaveable { mutableStateOf(false) }
    var opensReviews by rememberSaveable { mutableStateOf(section == OwnerSection.Reviews) }
    // Which inbox section a queue pill or Insights' "nearby asks" opened; null keeps the inbox's own choice.
    var inboxSection by rememberSaveable { mutableStateOf<BusinessInboxSection?>(null) }
    val openInbox: (BusinessInboxSection?) -> Unit = { section ->
        inboxSection = section
        mode = OwnerViewMode.Inbox
    }
    // The last answer, so Insights keeps its buttons while the dashboard is read again on coming back.
    var lastLoaded by remember { mutableStateOf<BusinessOwnerContent?>(null) }
    LaunchedEffect(state) { (state as? BusinessOwnerUiState.Loaded)?.let { lastLoaded = it.content } }
    val ownerState = rememberSaveableStateHolder()
    // System Back leaves the inbox or preview for the dashboard, like their top-bar Back.
    BackHandler(enabled = mode != OwnerViewMode.Owner) { leaveSection() }

    LifecycleResumeEffect(Unit) {
        viewModel.refresh()
        mailOffers.refresh()
        onPauseOrDispose { viewModel.pause() }
    }
    if (scanningCoupon) {
        ScanCouponSheet(
            viewModel = couponScanner,
            businessName = lastLoaded?.publicProfile?.header?.displayName.orEmpty(),
            onDismiss = { scanningCoupon = false },
        )
    }

    Box(
        modifier =
            Modifier
                .fillMaxSize()
                .background(PantopusColors.appBg)
                .testTag("businessOwner"),
    ) {
        val current = state
        // The catalog and inbox own their reads and check their own access, so they (and an unsaved catalog edit)
        // stay while the owner content is read again, even if that read fails. A refusal or a missing business still
        // replaces them.
        val ownsReads = mode == OwnerViewMode.Catalog || mode == OwnerViewMode.Inbox || mode == OwnerViewMode.Insights
        val isGone = current == BusinessOwnerUiState.NotFound || (current as? BusinessOwnerUiState.Error)?.refused == true
        val showsOwnFrame = ownsReads && !isGone
        Crossfade(targetState = showsOwnFrame, animationSpec = tween(180), label = "ownerFrame") { ownFrame ->
            if (ownFrame) {
                when (mode) {
                    OwnerViewMode.Catalog ->
                        BusinessCatalogScreen(
                            onBack = {
                                importsCatalog = false
                                returnToOwner()
                            },
                            importUrl = lastLoaded?.publicProfile?.websiteUrl.orEmpty().takeIf { importsCatalog },
                            onFixBooking = { fix ->
                                when (fix) {
                                    "payouts" -> onOpenPayments()
                                    "phone", "website" -> onEditPage()
                                    else -> onOpenLocations()
                                }
                            },
                        )
                    OwnerViewMode.Inbox ->
                        BusinessInboxScreen(
                            onBack = {
                                inboxSection = null
                                returnToOwner()
                            },
                            onOpenRoom = onOpenChatRoom,
                            onOpenPost = onOpenPost,
                            onVerify = onOpenLegal,
                            initialSection = inboxSection,
                        )
                    OwnerViewMode.Insights -> {
                        val loaded = (current as? BusinessOwnerUiState.Loaded)?.content ?: lastLoaded
                        LifecycleResumeEffect(Unit) {
                            momentOptions.refresh()
                            onPauseOrDispose { }
                        }
                        BusinessInsightsScreen(
                            onBack = leaveSection,
                            // The server already left out what this person's role can't do.
                            run = { action, itemId ->
                                val name = loaded?.publicProfile?.header?.displayName.orEmpty()
                                when (action) {
                                    "customers" -> onOpenCustomers
                                    "money" -> onOpenMoney
                                    // Only where `GET /money` opens the statement to this person (finance.view and its switch).
                                    "statement" -> onOpenStatement.takeIf { loaded?.money?.showsStatement == true }
                                    "reviews" ->
                                        onOpenReviewsTab ?: {
                                            opensReviews = true
                                            returnToOwner()
                                        }
                                    "asks" -> ({ openInbox(BusinessInboxSection.Mentions) })
                                    "share_moment" ->
                                        ({ onShareMoment(loaded?.businessId.orEmpty()) }).takeIf {
                                            loaded != null && storefronts.isNotEmpty()
                                        }
                                    "item" -> ({ onOpenCatalogItem(itemId) })
                                    "offer" -> ({ onOpenMailOffers(name, "coupon") }).takeIf { mailOffersOn }
                                    "note" -> ({ onOpenMailOffers(name, "customer_note") }).takeIf { mailOffersOn }
                                    "booking" -> onOpenBookingSetup.takeIf { onOpenBookings != null }
                                    else -> null
                                }
                            },
                            onOpenMailCampaigns =
                                ({ onOpenMailOffers(loaded?.publicProfile?.header?.displayName.orEmpty(), null) }).takeIf {
                                    mailOffersOn && loaded?.allows(MAIL_ADS_VIEW) == true
                                },
                        )
                    }
                    else -> Unit
                }
            } else {
                when (current) {
                    BusinessOwnerUiState.Loading -> OwnerLoadingLayout(onBack = onBack)
                    BusinessOwnerUiState.NotFound ->
                        OwnerMessageLayout(
                            icon = PantopusIcon.Building2,
                            headline = "Business not found",
                            subcopy = "This business may have moved or unpublished its page.",
                            onBack = onBack,
                            onRetry = viewModel::refresh,
                        )
                    is BusinessOwnerUiState.Error ->
                        OwnerMessageLayout(
                            icon = PantopusIcon.AlertCircle,
                            headline = "Couldn't load your business",
                            subcopy = current.message,
                            onBack = onBack,
                            onRetry = viewModel::refresh,
                        )
                    is BusinessOwnerUiState.Loaded ->
                        ownerState.SaveableStateProvider(current.content.businessId) {
                            Crossfade(targetState = mode, animationSpec = tween(180), label = "ownerMode") { m ->
                                when (m) {
                                    OwnerViewMode.Owner ->
                                        OwnerEditFrame(
                                            content = current.content,
                                            onBack = onBack,
                                            onEditPage = onEditPage,
                                            onOpenInsights =
                                                ({ mode = OwnerViewMode.Insights }).takeIf { current.content.showsInsightsScreen },
                                            onOpenSettings = onOpenSettings,
                                            onOpenTeam = onOpenTeam,
                                            onOpenPages = onOpenPages,
                                            onOpenPayments = onOpenPayments,
                                            onOpenInvoices = onOpenInvoices,
                                            onOpenLegal = onOpenLegal,
                                            onOpenMoney = onOpenMoney,
                                            onOpenBookings = onOpenBookings,
                                            onOpenBookingSetup = onOpenBookingSetup,
                                            onOpenLocations = onOpenLocations,
                                            onOpenOrders = onOpenOrders.takeIf { current.content.showsOrders },
                                            opensReviews = opensReviews,
                                            onReviewsOpened = { opensReviews = false },
                                            onPreview = { mode = OwnerViewMode.Preview },
                                            onManageCatalog = { mode = OwnerViewMode.Catalog },
                                            onImportCatalog = {
                                                importsCatalog = true
                                                mode = OwnerViewMode.Catalog
                                            },
                                            onOpenInbox = { openInbox(null) },
                                            onOpenInboxSection = { openInbox(it) },
                                            onOpenCustomers = onOpenCustomers?.takeIf { current.content.showsInsightsScreen },
                                            punchCardEntry = {
                                                if (PUNCH_CARD_PERMISSIONS.any(current.content::allows)) {
                                                    OwnerPunchCardEntry(current.content.businessId, onOpen = onOpenPunchCard)
                                                }
                                            },
                                            momentEntry = { OwnerMomentEntry(onShare = { onShareMoment(current.content.businessId) }) },
                                            onSubmitReply = { id, text -> viewModel.submitReply(id, text) },
                                            onClaimFounding = viewModel::claimFoundingOffer,
                                            onDismissFounding = viewModel::dismissFoundingBanner,
                                            claimEntries = {
                                                if (current.content.allows(BusinessPermission.PROFILE_EDIT)) {
                                                    BusinessClaimEntries(onClaim = onClaim, onOpenFile = onOpenFile)
                                                }
                                            },
                                            mailOffersEntry = {
                                                if (mailOffersOn && current.content.allows(MAIL_ADS_VIEW)) {
                                                    OwnerSectionHeader(title = "Mail & offers")
                                                    OwnerNavRow(
                                                        icon = PantopusIcon.Mail,
                                                        title = "Mail & Offers",
                                                        subtitle = "Send coupons and postcards to verified homes nearby",
                                                        testTagValue = "businessOwner.mailOffersRow",
                                                        onOpen = {
                                                            onOpenMailOffers(current.content.publicProfile.header.displayName, null)
                                                        },
                                                    )
                                                }
                                            },
                                            onScanCoupon =
                                                ({ scanningCoupon = true }).takeIf {
                                                    mailOffersOn && MAIL_SCAN_PERMISSIONS.any(current.content::allows)
                                                },
                                        )
                                    OwnerViewMode.Preview ->
                                        OwnerPreviewFrame(
                                            content = current.content.previewProfile,
                                            onExit = returnToOwner,
                                        )
                                    // Drawn by the outer frame; nothing here while it fades in.
                                    OwnerViewMode.Catalog, OwnerViewMode.Inbox, OwnerViewMode.Insights -> Unit
                                }
                            }
                        }
                }
            }
        }

        // Founding-claim confirmation / error copy. RN raises an `Alert`;
        // native uses the same transient toast idiom as the rest of the app.
        OwnerToastOverlay(message = toast, onDismiss = viewModel::consumeToast)
    }
}

@Composable
private fun BoxScope.OwnerToastOverlay(
    message: String?,
    onDismiss: () -> Unit,
) {
    if (message == null) return
    LaunchedEffect(message) {
        delay(toastDurationMillis(message, minimumMillis = 3_000))
        onDismiss()
    }
    Toast(
        text = message,
        appearance =
            ToastAppearance(
                background = PantopusColors.appText,
                foreground = PantopusColors.appTextInverse,
                textStyle = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Medium),
                verticalPadding = Spacing.s3,
                sideMargin = 0.dp,
            ),
        // Measured from the top of the tab bar (or its strip), which already sits below this screen.
        modifier =
            Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = 140.dp, start = Spacing.s4, end = Spacing.s4)
                .testTag("businessOwner.toast"),
    )
}

/** A section of the owner dashboard the side menu or a link opens; [mode] is the frame that draws it. */
enum class OwnerSection(
    val key: String,
    val mode: OwnerViewMode? = null,
) {
    Insights("insights", OwnerViewMode.Insights),
    Reviews("reviews"),
    Scan("scan"),
    ;

    companion object {
        fun of(key: String?): OwnerSection? = entries.firstOrNull { it.key == key }
    }
}

/** Which frame the owner dashboard is showing. */
enum class OwnerViewMode {
    Owner,
    Preview,

    /** C2 — the catalog manager (services / products CRUD + reorder). */
    Catalog,

    /** The business-side inbox — rooms addressed to the business identity
     *  plus neighborhood posts matched to it. */
    Inbox,

    /** Wave F — Business Insights (§5.2), with its own reads. */
    Insights,
}

// MARK: - Owner / edit frame

@Composable
internal fun OwnerEditFrame(
    content: BusinessOwnerContent,
    onBack: () -> Unit,
    onEditPage: () -> Unit,
    onOpenInsights: (() -> Unit)?,
    onOpenSettings: () -> Unit,
    onOpenTeam: () -> Unit,
    onPreview: () -> Unit,
    onSubmitReply: (String, String) -> Unit,
    /** C4 — opens the custom Pages CMS. */
    onOpenPages: () -> Unit = {},
    /** C3 — owner money + legal surfaces. */
    onOpenPayments: () -> Unit = {},
    onOpenInvoices: () -> Unit = {},
    onOpenLegal: () -> Unit = {},
    onOpenMoney: () -> Unit = {},
    /** Its bookings, while online booking is on; null hides the section. */
    onOpenBookings: (() -> Unit)? = null,
    onOpenBookingSetup: () -> Unit = {},
    onOpenLocations: () -> Unit = {},
    /** Wave D: the live order queue; null hides its row and its pill. */
    onOpenOrders: (() -> Unit)? = null,
    /** Opened for its reviews: the page goes down to them once they are drawn. */
    opensReviews: Boolean = false,
    onReviewsOpened: () -> Unit = {},
    /** C2 — opens the catalog manager frame ("Manage" / "Add a service"). */
    onManageCatalog: () -> Unit = {},
    /** Wave D: opens the catalog on its importer, from a business with nothing in its catalog yet. */
    onImportCatalog: () -> Unit = {},
    /** Opens the business inbox frame (Messages + Mentions). */
    onOpenInbox: () -> Unit = {},
    /** Wave F — a queue pill's inbox section (unread messages and quotes: Messages; nearby asks: Mentions). */
    onOpenInboxSection: (BusinessInboxSection) -> Unit = { onOpenInbox() },
    /** Wave F — the Customers row; null hides it. */
    onOpenCustomers: (() -> Unit)? = null,
    /** Wave B — "Share a Business Moment", where the business may share one ([OwnerMomentEntry]). */
    momentEntry: @Composable () -> Unit = {},
    punchCardEntry: @Composable () -> Unit = {},
    /** Founding-business offer banner actions. */
    onClaimFounding: () -> Unit = {},
    onDismissFounding: () -> Unit = {},
    /** The claim banner and the business file row, above the sections (nothing while their switches are off). */
    claimEntries: @Composable () -> Unit = {},
    /** Wave E: the "Mail & Offers" row and the header's Scan coupon (nothing while `business_mail_campaigns` is off). */
    mailOffersEntry: @Composable () -> Unit = {},
    onScanCoupon: (() -> Unit)? = null,
) {
    val profile = content.publicProfile
    // A null action hides its control: the dashboard offers only what this person's permissions allow.
    val onEditProfile = onEditPage.takeIf { content.allows(BusinessPermission.PROFILE_EDIT) }
    Box(modifier = Modifier.fillMaxSize().testTag("businessOwner.edit")) {
        Column(modifier = Modifier.fillMaxSize()) {
            OwnerTopBar(
                onBack = onBack,
                onOpenInsights = onOpenInsights?.takeIf { content.allows(BusinessPermission.INSIGHTS_VIEW) },
                onOpenSettings = onOpenSettings.takeIf { content.allows(BusinessPermission.PROFILE_EDIT) },
                roleLabel = "${BusinessRole.parse(content.access.roleBase).label.uppercase()} VIEW",
                onScanCoupon = onScanCoupon,
            )
            OwnerLiveBar(isLive = content.isLive, editedMeta = content.editedMeta, onPreview = onPreview)
            Column(
                modifier = Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()),
            ) {
                // Business Mode's Home (nav simplification): its command center scrolls in with the dashboard.
                LocalHostedTop.current?.invoke(content.access)
                OwnerHeaderBanner(
                    name = profile.header.displayName,
                    handle = profile.header.handle?.let { "@$it" } ?: "",
                    locality = profile.header.locality ?: "",
                    logoIcon = profile.header.logoIcon,
                    logoUrl = profile.header.logoUrl,
                    bannerUrl = profile.header.bannerUrl,
                    status = bannerStatus(profile.status),
                    onEdit = onEditProfile,
                    isVerified = content.isVerified,
                )
                Column(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .padding(horizontal = Spacing.s4)
                            .padding(bottom = 130.dp),
                ) {
                    claimEntries()
                    OwnerSections(
                        content = content,
                        profile = profile,
                        onEditPage = onEditPage,
                        onOpenInsights = onOpenInsights,
                        onOpenTeam = onOpenTeam,
                        onOpenPages = onOpenPages,
                        onOpenPayments = onOpenPayments,
                        onOpenInvoices = onOpenInvoices,
                        onOpenLegal = onOpenLegal,
                        onOpenMoney = onOpenMoney,
                        onOpenBookings = onOpenBookings,
                        onOpenBookingSetup = onOpenBookingSetup,
                        onOpenLocations = onOpenLocations,
                        onOpenOrders = onOpenOrders,
                        opensReviews = opensReviews,
                        onReviewsOpened = onReviewsOpened,
                        onManageCatalog = onManageCatalog,
                        onImportCatalog = onImportCatalog,
                        onOpenInbox = onOpenInbox,
                        onOpenInboxSection = onOpenInboxSection,
                        onOpenCustomers = onOpenCustomers,
                        momentEntry = momentEntry,
                        punchCardEntry = punchCardEntry,
                        mailOffersEntry = mailOffersEntry,
                        onSubmitReply = onSubmitReply,
                        onClaimFounding = onClaimFounding,
                        onDismissFounding = onDismissFounding,
                    )
                }
            }
        }
        // The tab bar, or the strip it leaves over the system navigation area while slid away, already sits below this
        // screen, so the dock goes right on it. Padding for the navigation area again floated it above the bar.
        OwnerDock(
            onPreview = onPreview,
            onEditPage = onEditProfile,
            modifier = Modifier.align(Alignment.BottomCenter),
        )
    }
}

private fun bannerStatus(status: BusinessOpenState?): BizStatusBadge? =
    status?.let {
        if (it.isOpen) BizStatusBadge.open(it.chipLabel) else BizStatusBadge.closed(it.chipLabel)
    }

private fun ordersSubtitle(pending: Int): String =
    when (pending) {
        0 -> "Accept, prepare and hand over pickup orders"
        1 -> "1 new order to accept"
        else -> "$pending new orders to accept"
    }

@OptIn(ExperimentalFoundationApi::class) // BringIntoViewRequester: the queue's review pill scrolls to Reviews.
@Composable
private fun OwnerSections(
    content: BusinessOwnerContent,
    profile: BusinessProfileContent,
    onEditPage: () -> Unit,
    onOpenInsights: (() -> Unit)?,
    onOpenTeam: () -> Unit,
    /** C4 — opens the custom Pages CMS. */
    onOpenPages: () -> Unit,
    onOpenPayments: () -> Unit,
    onOpenInvoices: () -> Unit,
    onOpenLegal: () -> Unit,
    onOpenMoney: () -> Unit,
    onOpenBookings: (() -> Unit)?,
    onOpenBookingSetup: () -> Unit,
    onOpenLocations: () -> Unit,
    onOpenOrders: (() -> Unit)?,
    opensReviews: Boolean,
    onReviewsOpened: () -> Unit,
    onManageCatalog: () -> Unit,
    onImportCatalog: () -> Unit,
    onOpenInbox: () -> Unit,
    onOpenInboxSection: (BusinessInboxSection) -> Unit,
    onOpenCustomers: (() -> Unit)?,
    momentEntry: @Composable () -> Unit,
    punchCardEntry: @Composable () -> Unit,
    mailOffersEntry: @Composable () -> Unit,
    onSubmitReply: (String, String) -> Unit,
    onClaimFounding: () -> Unit,
    onDismissFounding: () -> Unit,
) {
    val reviewsRequester = remember { BringIntoViewRequester() }
    val scope = rememberCoroutineScope()
    LaunchedEffect(opensReviews) {
        if (!opensReviews) return@LaunchedEffect
        // Once for the place they have now, and again when the sections above have come in and moved them.
        repeat(2) {
            delay(REVIEWS_SCROLL_MS)
            reviewsRequester.bringIntoView(REVIEWS_TOP)
        }
        onReviewsOpened()
    }
    content.foundingOffer?.let { offer ->
        FoundingOfferBanner(
            offer = offer,
            // What founding gives, in the server's words (money loop, Dec 3); nothing about money without them.
            foundingText = content.money?.feeRule?.foundingText,
            onClaim = onClaimFounding,
            onDismiss = onDismissFounding,
            modifier = Modifier.padding(top = 14.dp),
        )
    }
    val access = content.access
    val canEditProfile = content.allows(BusinessPermission.PROFILE_EDIT)
    val canEditHours = access.canEditHours
    val canEditLocation = content.allows(BusinessPermission.LOCATIONS_EDIT)
    val canAddServices = content.allows(BusinessPermission.CATALOG_EDIT)
    val canRespond = content.allows(BusinessPermission.REVIEWS_RESPOND)
    // Wave F: what waits on the business, only counts above zero, so an empty queue draws nothing at all.
    val waiting = content.waiting
    waiting?.let { queue ->
        val openReviews: () -> Unit = { scope.launch { reviewsRequester.bringIntoView(REVIEWS_TOP) } }
        OwnerActionQueuePills(
            queue = queue,
            onOpenInbox = onOpenInboxSection.takeIf { content.allows(BusinessPermission.MAIL_VIEW) },
            onOpenReviews = openReviews.takeIf { content.allows(BusinessPermission.REVIEWS_VIEW) },
            modifier = Modifier.padding(top = 14.dp),
            // Business Mode's Home already says what waits in the queue, first on the page.
            onOpenOrders = onOpenOrders.takeIf { LocalHostedTop.current == null },
        )
    }
    if (content.allows(BusinessPermission.INSIGHTS_VIEW)) {
        InsightTiles(
            insights = content.insights,
            week = content.week,
            onOpenInsights = onOpenInsights,
            modifier = Modifier.padding(top = if (waiting != null) Spacing.s2 else 14.dp),
            title = if (content.insightsV2) "Last 7 days" else "This week",
        )
    }
    // Wave D: the counter's queue, one tap from the top of the dashboard.
    if (onOpenOrders != null) {
        OwnerSectionHeader(title = "Orders", actionLabel = "Open", actionIcon = PantopusIcon.ShoppingBag, onAction = onOpenOrders)
        OwnerNavRow(
            icon = PantopusIcon.ShoppingBag,
            title = "Orders",
            subtitle = ordersSubtitle(content.pendingOrders),
            testTagValue = "businessOwner.ordersRow",
            onOpen = onOpenOrders,
        )
    }
    punchCardEntry()
    if (canEditProfile) {
        ProfileStrengthCard(
            strength = content.profileStrength,
            businessId = content.businessId,
            onAddStep = { onEditPage() },
            modifier = Modifier.padding(top = Spacing.s3),
        )
    }

    OwnerSectionHeader(
        title = "Categories",
        actionLabel = "Edit".takeIf { canEditProfile },
        actionIcon = PantopusIcon.Pencil,
        onAction = onEditPage,
    )
    CategoryRow(categories = profile.categories)

    OwnerSectionHeader(
        title = "About",
        actionLabel = "Edit".takeIf { canEditProfile },
        actionIcon = PantopusIcon.Pencil,
        onAction = onEditPage,
    )
    if (!profile.about.isNullOrEmpty()) {
        Text(
            text = profile.about,
            color = PantopusColors.appTextStrong,
            fontSize = 13.5.sp,
            letterSpacing = (-0.05).sp,
        )
    } else {
        OwnerEmptyBlock(
            icon = PantopusIcon.FileText,
            addTitle = "Add a description",
            addBody = "Tell people what makes your business worth hiring.",
            readOnlyTitle = "No description yet",
            readOnlyBody = "This business hasn't added a description.",
            onAdd = onEditPage.takeIf { canEditProfile },
        )
    }

    OwnerSectionHeader(
        title = "Hours",
        actionLabel = "Edit".takeIf { canEditHours },
        actionIcon = PantopusIcon.Pencil,
        onAction = onEditPage,
    )
    val status = profile.status
    if (status != null && profile.hours.isNotEmpty()) {
        HoursTable(status = status, rows = profile.hours)
    } else {
        OwnerEmptyBlock(
            icon = PantopusIcon.Clock,
            addTitle = "Set your hours",
            addBody = "Add opening hours so people know when you're available.",
            readOnlyTitle = "No hours to show",
            readOnlyBody = "Opening hours appear here once they're set.",
            onAdd = onEditPage.takeIf { canEditHours },
        )
    }

    OwnerSectionHeader(
        title = "Service area",
        actionLabel = "Edit".takeIf { canEditLocation },
        actionIcon = PantopusIcon.Pencil,
        onAction = onEditPage,
    )
    val area = profile.serviceArea
    if (area != null) {
        OwnerServiceAreaCard(area = area)
    } else {
        OwnerEmptyBlock(
            icon = PantopusIcon.MapPin,
            addTitle = "Add a service area",
            addBody = "Show people where you work.",
            readOnlyTitle = "No service area yet",
            readOnlyBody = "This business hasn't added where it works.",
            onAdd = onEditPage.takeIf { canEditLocation },
        )
    }

    OwnerSectionHeader(
        title = "Services",
        actionLabel = "Manage".takeIf { access.canManageCatalog },
        actionIcon = PantopusIcon.SlidersHorizontal,
        onAction = onManageCatalog,
    )
    if (profile.services.isEmpty() && canAddServices && content.takesOrders) {
        OwnerNavRow(
            icon = PantopusIcon.Sparkles,
            title = "Import your menu and services",
            subtitle = if (profile.websiteUrl != null) "From your website, in about a minute" else "From photos, your POS or a file",
            testTagValue = "businessOwner.importRow",
            onOpen = onImportCatalog,
            modifier = Modifier.padding(bottom = Spacing.s2),
        )
    }
    if (profile.services.isEmpty() && !canAddServices) {
        EmptyBlock(
            icon = PantopusIcon.Tag,
            title = "No services yet",
            body = "This business hasn't listed any services.",
        )
    } else {
        ManageServicesList(
            services = profile.services,
            onManage = onManageCatalog.takeIf { access.canManageCatalog },
            canAdd = canAddServices,
        )
    }

    OwnerSectionHeader(
        title = "Locations",
        actionLabel = if (canEditLocation || canEditHours) "Manage" else "View",
        actionIcon = PantopusIcon.MapPin,
        onAction = onOpenLocations,
    )
    OwnerNavRow(
        icon = PantopusIcon.MapPin,
        title = "Locations & hours",
        subtitle = "Every address, its weekly hours and its holidays",
        testTagValue = "businessOwner.locationsRow",
        onOpen = onOpenLocations,
    )

    if (onOpenBookings != null) {
        OwnerSectionHeader(title = "Bookings", actionLabel = "Open", actionIcon = PantopusIcon.CalendarCheck, onAction = onOpenBookings)
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            OwnerNavRow(
                icon = PantopusIcon.CalendarCheck,
                title = "Bookings",
                subtitle = "Requests to answer and visits coming up",
                testTagValue = "businessOwner.bookingsRow",
                onOpen = onOpenBookings,
            )
            if (content.allows(BOOKINGS_MANAGE)) {
                OwnerNavRow(
                    icon = PantopusIcon.CalendarClock,
                    title = "Booking setup",
                    subtitle = "Your booking page, team hours, packages and rules",
                    testTagValue = "businessOwner.bookingSetupRow",
                    onOpen = onOpenBookingSetup,
                )
            }
        }
    }

    // No gallery backend yet: the Photos rail only offered "Add photo", which
    // opens the page editor, and the editor's gallery is hidden too (as on iOS).

    if (content.allows(BusinessPermission.TEAM_VIEW)) {
        val canManageTeam = content.allows(BusinessPermission.TEAM_MANAGE) || content.allows(BusinessPermission.TEAM_INVITE)
        OwnerSectionHeader(
            title = "Team",
            actionLabel = if (canManageTeam) "Manage" else "View",
            actionIcon = PantopusIcon.Users,
            onAction = onOpenTeam,
        )
        TeamSummaryRow(onOpen = onOpenTeam, canManage = canManageTeam)
    }

    // C4 — custom Pages CMS (block builder + revision history).
    if (content.allows(BusinessPermission.PAGES_EDIT)) {
        OwnerSectionHeader(
            title = "Pages",
            actionLabel = "Manage",
            actionIcon = PantopusIcon.FileText,
            onAction = onOpenPages,
        )
        OwnerNavRow(
            icon = PantopusIcon.FileText,
            title = "Custom pages",
            subtitle = "Build menus, about pages and more with content blocks",
            testTagValue = "businessOwner.pagesRow",
            onOpen = onOpenPages,
        )
    }

    if (content.allows(BusinessPermission.MAIL_VIEW)) {
        OwnerSectionHeader(
            title = "Inbox",
            actionLabel = "Open",
            actionIcon = PantopusIcon.Inbox,
            onAction = onOpenInbox,
        )
        OwnerNavRow(
            icon = PantopusIcon.Inbox,
            title = "Messages & mentions",
            subtitle = "Conversations with this business and posts that mention it",
            testTagValue = "businessOwner.inboxRow",
            onOpen = onOpenInbox,
        )
    }

    momentEntry()

    // Wave F: People you know, one tap from the dashboard (not only inside Money).
    if (onOpenCustomers != null) {
        OwnerSectionHeader(
            title = "Customers",
            actionLabel = "Open",
            actionIcon = PantopusIcon.Users,
            onAction = onOpenCustomers,
        )
        OwnerNavRow(
            icon = PantopusIcon.Users,
            title = "People you know",
            subtitle = content.customersSummary ?: "Everyone who has paid, booked or asked you for a quote",
            testTagValue = "businessOwner.customersRow",
            onOpen = onOpenCustomers,
        )
    }

    mailOffersEntry()

    // Wave A: the Money hub when `GET /money` says this person may see the business's money and one of its switches is
    // on (the web's rule). It holds the invoices, so the Invoices row shows only while the hub doesn't (every switch
    // off, the hub's answer not in yet, or an older server).
    val showsMoney = content.money?.hubOn == true
    val showsMoneyAndLegal = showsMoney || access.canOpenPayments || access.canOpenInvoices
    if (showsMoneyAndLegal || access.canOpenLegal) {
        OwnerSectionHeader(title = "Money & legal")
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            if (showsMoney) {
                OwnerNavRow(
                    icon = PantopusIcon.Wallet,
                    title = "Money",
                    subtitle = "Invoices, pay-links, refunds and your statement",
                    testTagValue = "businessOwner.moneyRow",
                    onOpen = onOpenMoney,
                )
            }
            if (access.canOpenPayments) {
                OwnerNavRow(
                    icon = PantopusIcon.CreditCard,
                    title = "Payments",
                    subtitle = "Connect Stripe so this business can get paid",
                    testTagValue = "businessOwner.paymentsRow",
                    onOpen = onOpenPayments,
                )
            }
            if (access.canOpenInvoices && !showsMoney) {
                OwnerNavRow(
                    icon = PantopusIcon.ReceiptText,
                    title = "Invoices",
                    subtitle = "Bill a customer and track what's been paid",
                    testTagValue = "businessOwner.invoicesRow",
                    onOpen = onOpenInvoices,
                )
            }
            if (access.canOpenLegal) {
                OwnerNavRow(
                    icon = PantopusIcon.ShieldCheck,
                    title = "Legal & verification",
                    subtitle = "Legal name, tax ID and verification documents",
                    testTagValue = "businessOwner.legalRow",
                    onOpen = onOpenLegal,
                )
            }
        }
    }

    OwnerSectionHeader(
        title = "Reviews",
        actionLabel = content.reviewsToReplyLabel.takeIf { canRespond },
        actionIcon = PantopusIcon.MessageSquare,
        modifier = Modifier.bringIntoViewRequester(reviewsRequester),
    )
    val summary = profile.reviewSummary
    if (summary != null && summary.count > 0) {
        RatingDistribution(
            average = summary.average,
            count = summary.count,
            distribution = summary.distribution?.map { it.toFloat() },
        )
    }
    content.reviews.forEach { review ->
        key(review.id) {
            ReviewReplyComposer(
                review = review,
                businessName = shortBusinessName(profile.header.displayName),
                onSubmit = ({ text: String -> onSubmitReply(review.id, text) }).takeIf { canRespond },
                modifier = Modifier.padding(top = Spacing.s2),
            )
        }
    }
}

/** A section's empty state: an invitation for someone who may fill it, a plain statement for everyone else. */
@Composable
private fun OwnerEmptyBlock(
    icon: PantopusIcon,
    addTitle: String,
    addBody: String,
    readOnlyTitle: String,
    readOnlyBody: String,
    onAdd: (() -> Unit)?,
) {
    if (onAdd != null) {
        EmptyBlock(icon = icon, title = addTitle, body = addBody, ctaLabel = "Add", ctaIcon = PantopusIcon.Plus, onCta = onAdd)
    } else {
        EmptyBlock(icon = icon, title = readOnlyTitle, body = readOnlyBody)
    }
}

/** "Marlow & Co. Cleaning" → "Marlow & Co." for the reply byline. */
private fun shortBusinessName(displayName: String): String = displayName.substringBefore(" Cleaning")

// MARK: - Preview-as-neighbor frame

/**
 * The exact A10.6 public render (B3.1) under a dark preview bar. The Column's
 * [androidx.compose.foundation.layout.statusBarsPadding] (applied below)
 * consumes the status-bar inset so the reused frame's own
 * `statusBarsPadding` collapses and its banner starts right under the bar.
 */
@Composable
internal fun OwnerPreviewFrame(
    content: BusinessProfileContent,
    onExit: () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .background(PantopusColors.appBg)
                .statusBarsPadding()
                .testTag("businessOwner.preview"),
    ) {
        PreviewBar(onExit = onExit)
        BusinessProfileLoadedFrame(
            content = content,
            isSaved = false,
            onBack = onExit,
            onShare = {},
            onMore = {},
            onToggleSavedPlace = {},
            onContact = {},
            onBook = {},
            onCall = {},
        )
    }
}

// MARK: - Section header

/**
 * Wave B — "Share a Business Moment", drawn only while the business may share one: the switch on for this person, a
 * verified business they may post for, with a public storefront (the server's list says all three).
 */
@Composable
private fun OwnerMomentEntry(
    onShare: () -> Unit,
    viewModel: OwnerMomentEntryViewModel = hiltViewModel(),
) {
    val storefronts by viewModel.storefronts.collectAsStateWithLifecycle()
    LifecycleResumeEffect(Unit) {
        viewModel.refresh()
        onPauseOrDispose { }
    }
    if (storefronts.isEmpty()) return
    OwnerSectionHeader(
        title = "Moments",
        actionLabel = "Share",
        actionIcon = PantopusIcon.Camera,
        onAction = onShare,
    )
    val cap = storefronts.singleOrNull()?.dailyCap
    OwnerNavRow(
        icon = PantopusIcon.Camera,
        title = "Share a Business Moment",
        subtitle =
            if (cap != null && cap.used > 0) {
                "${cap.used} of ${cap.limit} shared today at your storefront"
            } else {
                "A 6 or 24 hour update, pinned at your storefront"
            },
        testTagValue = "businessOwner.shareMomentRow",
        onOpen = onShare,
    )
}

/** Who may see the punch card, as the server lists them. */
private val PUNCH_CARD_PERMISSIONS = listOf(BusinessPermission.CATALOG_VIEW, BusinessPermission.ORDERS_MANAGE)

/** "Punch card" (Wave 1): drawn once the server says it has them. */
@Composable
private fun OwnerPunchCardEntry(
    businessId: String,
    onOpen: () -> Unit,
    viewModel: PunchCardEntryViewModel = hiltViewModel(),
) {
    val line by viewModel.line.collectAsStateWithLifecycle()
    LifecycleResumeEffect(businessId) {
        viewModel.read(businessId)
        onPauseOrDispose { }
    }
    OwnerNavRow(
        icon = PantopusIcon.Gift,
        title = "Punch card",
        subtitle = line ?: return,
        testTagValue = "businessOwner.punchCardRow",
        onOpen = onOpen,
        modifier = Modifier.padding(top = Spacing.s2),
    )
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun OwnerSectionHeader(
    title: String,
    actionLabel: String? = null,
    actionIcon: PantopusIcon? = null,
    onAction: (() -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier.fillMaxWidth().padding(top = 18.dp, bottom = Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = title.uppercase(),
            color = PantopusColors.appTextSecondary,
            fontSize = 10.5.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.8.sp,
            modifier = Modifier.semantics { heading() },
        )
        Box(modifier = Modifier.weight(1f))
        if (actionLabel != null) {
            val rowModifier =
                if (onAction != null) {
                    Modifier.clickable(onClick = onAction).testTag("businessOwner.section.$title.action")
                } else {
                    Modifier
                }
            Row(
                modifier = rowModifier,
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
            ) {
                actionIcon?.let {
                    PantopusIconImage(
                        icon = it,
                        contentDescription = null,
                        size = 12.dp,
                        strokeWidth = 2.2f,
                        tint = PantopusColors.business,
                    )
                }
                Text(text = actionLabel, color = PantopusColors.business, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

// MARK: - Manage services

@Composable
private fun ManageServicesList(
    services: List<BusinessServiceRow>,
    onManage: (() -> Unit)?,
    canAdd: Boolean,
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .testTag("businessOwner.manageServices"),
    ) {
        services.forEachIndexed { index, service ->
            ManageServiceRow(service = service, onClick = onManage)
            if (index < services.size - 1) {
                HorizontalDivider(color = PantopusColors.appBorderSubtle, modifier = Modifier.padding(start = 14.dp))
            }
        }
        if (onManage != null && canAdd) {
            HorizontalDivider(color = PantopusColors.appBorderSubtle)
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clickable(onClick = onManage)
                        .padding(vertical = 11.dp)
                        .testTag("businessOwner.addService"),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Plus,
                    contentDescription = null,
                    size = 14.dp,
                    strokeWidth = 2.5f,
                    tint = PantopusColors.business,
                )
                Text(
                    text = "Add a service",
                    color = PantopusColors.business,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(start = Spacing.s1),
                )
            }
        }
    }
}

@Composable
private fun ManageServiceRow(
    service: BusinessServiceRow,
    onClick: (() -> Unit)?,
) {
    val subtitle = listOfNotNull(service.detail, service.priceLabel).filter(String::isNotBlank).joinToString(" · ")
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
                .padding(horizontal = 14.dp, vertical = Spacing.s3)
                .semantics { contentDescription = "${service.name}, $subtitle" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(
            modifier = Modifier.size(34.dp).clip(RoundedCornerShape(Radii.md)).background(PantopusColors.businessBg),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = service.icon,
                contentDescription = null,
                size = 16.dp,
                strokeWidth = 2f,
                tint = PantopusColors.business,
            )
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = service.name,
                color = PantopusColors.appText,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                letterSpacing = (-0.1).sp,
            )
            Text(text = subtitle, color = PantopusColors.appTextSecondary, fontSize = 11.sp, maxLines = 1)
        }
        if (onClick != null) {
            PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextMuted)
        }
    }
}

// MARK: - Team summary row

/** B2C — entry-point card on the owner dashboard that opens the Team &
 *  roles management screen. */
@Composable
private fun TeamSummaryRow(
    onOpen: () -> Unit,
    canManage: Boolean,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .clickable(onClick = onOpen)
                .padding(horizontal = 14.dp, vertical = Spacing.s3)
                .testTag("businessOwner.teamRow"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(
            modifier = Modifier.size(34.dp).clip(RoundedCornerShape(Radii.md)).background(PantopusColors.businessBg),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Users,
                contentDescription = null,
                size = 16.dp,
                strokeWidth = 2f,
                tint = PantopusColors.business,
            )
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = "Team & roles",
                color = PantopusColors.appText,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                letterSpacing = (-0.1).sp,
            )
            Text(
                text =
                    if (canManage) {
                        "Invite teammates and manage what each role can do"
                    } else {
                        "View your business teammates and their roles"
                    },
                color = PantopusColors.appTextSecondary,
                fontSize = 11.sp,
                maxLines = 1,
            )
        }
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextMuted)
    }
}

// MARK: - Service area card (owner)

@Composable
private fun OwnerServiceAreaCard(area: BusinessServiceArea) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface),
    ) {
        MapPreview(
            identity = IdentityPillar.Business,
            serviceAreaRadius = if (area.hasCoordinates) 56.dp else null,
            pinGlyph = PantopusIcon.Building2,
        )
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 11.dp),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
            verticalAlignment = Alignment.Top,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = area.title,
                    color = PantopusColors.appText,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    letterSpacing = (-0.1).sp,
                )
                if (!area.detail.isNullOrEmpty()) {
                    Text(text = area.detail, color = PantopusColors.appTextSecondary, fontSize = 11.sp)
                }
                if (!area.serviceArea.isNullOrEmpty()) {
                    Row(
                        modifier = Modifier.padding(top = Spacing.s1),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
                    ) {
                        PantopusIconImage(
                            icon = PantopusIcon.Navigation,
                            contentDescription = null,
                            size = 11.dp,
                            tint = PantopusColors.success,
                        )
                        Text(text = area.serviceArea, color = PantopusColors.success, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
    }
}

// MARK: - Owner dock (Preview · Edit page)

@Composable
private fun OwnerDock(
    onPreview: () -> Unit,
    onEditPage: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxWidth().background(PantopusColors.appSurface)) {
        HorizontalDivider(color = PantopusColors.appBorder)
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp).padding(top = 10.dp, bottom = Spacing.s2),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            DockButton(
                label = "Preview",
                icon = PantopusIcon.Eye,
                filled = false,
                onClick = onPreview,
                testTag = "businessOwner.previewAction",
                modifier = Modifier.weight(1f),
            )
            if (onEditPage != null) {
                DockButton(
                    label = "Edit page",
                    icon = PantopusIcon.Edit2,
                    filled = true,
                    onClick = onEditPage,
                    testTag = "businessOwner.editPage",
                    modifier = Modifier.weight(1f),
                )
            }
        }
    }
}

@Composable
private fun DockButton(
    label: String,
    icon: PantopusIcon,
    filled: Boolean,
    onClick: () -> Unit,
    testTag: String,
    modifier: Modifier = Modifier,
) {
    val base =
        modifier
            .heightIn(min = 44.dp)
            .clip(RoundedCornerShape(Radii.lg))
    val styled =
        if (filled) {
            base.background(PantopusColors.business)
        } else {
            base.background(PantopusColors.appSurface).border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
        }
    val tint = if (filled) PantopusColors.appTextInverse else PantopusColors.appText
    Row(
        modifier = styled.clickable(onClick = onClick).testTag(testTag).semantics { contentDescription = label },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 16.dp, tint = tint)
        Text(
            text = label,
            color = tint,
            fontSize = 14.sp,
            fontWeight = if (filled) FontWeight.Bold else FontWeight.SemiBold,
            letterSpacing = (-0.1).sp,
            modifier = Modifier.padding(start = Spacing.s1),
        )
    }
}

// MARK: - Loading / message layouts

@Composable
internal fun OwnerLoadingLayout(onBack: () -> Unit) {
    Column(modifier = Modifier.fillMaxSize().testTag("businessOwner.loading")) {
        OwnerTopBar(onBack = onBack, onOpenInsights = null, onOpenSettings = null)
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .height(116.dp)
                    .background(Brush.linearGradient(listOf(PantopusColors.businessDark, PantopusColors.business))),
        )
        Column(
            modifier = Modifier.fillMaxWidth().padding(Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Shimmer(width = 68.dp, height = 68.dp, cornerRadius = 18.dp)
            Shimmer(width = 200.dp, height = 22.dp, cornerRadius = Radii.sm)
            Shimmer(width = 130.dp, height = 14.dp, cornerRadius = Radii.sm)
            Shimmer(width = 320.dp, height = 64.dp, cornerRadius = Radii.lg)
            Shimmer(width = 320.dp, height = 104.dp, cornerRadius = Radii.lg)
        }
    }
}

@Composable
private fun OwnerMessageLayout(
    icon: PantopusIcon,
    headline: String,
    subcopy: String,
    onBack: () -> Unit,
    onRetry: () -> Unit,
) {
    Column(modifier = Modifier.fillMaxSize().testTag("businessOwner.message")) {
        ContentDetailTopBar(title = null, onBack = onBack)
        EmptyState(
            icon = icon,
            headline = headline,
            subcopy = subcopy,
            ctaTitle = "Try again",
            onCta = onRetry,
        )
    }
}

/** Wave E: who sees "Mail & Offers" (`ads.view`) and who may scan a coupon at the counter. */
private const val MAIL_ADS_VIEW = "ads.view"
private const val BOOKINGS_MANAGE = "bookings.manage"

/** Lets the page above the reviews be laid out before it scrolls down to them. */
private const val REVIEWS_SCROLL_MS = 700L

/** The reviews' heading with a screen's worth under it, so it comes up to the top and not just into view. */
private val REVIEWS_TOP = Rect(0f, 0f, 1f, 4_000f)
private val MAIL_SCAN_PERMISSIONS = listOf("ads.view", "finance.view", "inbox.reply")
