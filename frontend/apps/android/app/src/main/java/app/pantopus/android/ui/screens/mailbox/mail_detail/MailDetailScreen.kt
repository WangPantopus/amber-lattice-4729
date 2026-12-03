@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "TooManyFunctions", "LongParameterList", "CyclomaticComplexMethod")

package app.pantopus.android.ui.screens.mailbox.mail_detail

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.data.api.models.mailbox.MailRemovedDto
import app.pantopus.android.data.api.models.mailbox.v2.CommunityRsvpStatus
import app.pantopus.android.data.api.models.mailbox.v2.PartyRsvpStatus
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.PauseBanner
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastAppearance
import app.pantopus.android.ui.components.toastDurationMillis
import app.pantopus.android.ui.screens.gigs.checkout.GigBidCheckoutHost
import app.pantopus.android.ui.screens.mailbox.item_detail.MailItemCategory
import app.pantopus.android.ui.screens.mailbox.mail_detail.letter.LetterActions
import app.pantopus.android.ui.screens.mailbox.mail_detail.letter.LetterLayout
import app.pantopus.android.ui.screens.mailbox.mail_detail.letter.LetterSheets
import app.pantopus.android.ui.screens.mailbox.mail_detail.letter.MailCantOpen
import app.pantopus.android.ui.screens.mailbox.mail_detail.variants.BookletDetailLayout
import app.pantopus.android.ui.screens.mailbox.mail_detail.variants.CertifiedDetailLayout
import app.pantopus.android.ui.screens.mailbox.mail_detail.variants.CommunityDetailLayout
import app.pantopus.android.ui.screens.mailbox.mail_detail.variants.CouponDetailLayout
import app.pantopus.android.ui.screens.mailbox.mail_detail.variants.GenericMailDetailLayout
import app.pantopus.android.ui.screens.mailbox.mail_detail.variants.GigDetailLayout
import app.pantopus.android.ui.screens.mailbox.mail_detail.variants.MemoryDetailLayout
import app.pantopus.android.ui.screens.mailbox.mail_detail.variants.PackageDetailLayout
import app.pantopus.android.ui.screens.mailbox.mail_detail.variants.PartyDetailLayout
import app.pantopus.android.ui.screens.mailbox.mail_detail.variants.RecordsDetailLayout
import app.pantopus.android.ui.screens.place.verify.PlaceVerifyMethod
import app.pantopus.android.ui.screens.place.verify.PlaceVerifySheet
import app.pantopus.android.ui.screens.shared.mail_item_detail.MailItemDetailTopBar
import app.pantopus.android.ui.screens.shared.mail_item_detail.MailTopBarConfig
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * T6.5b (P20) — Android generic A17.1 mail item detail. Mirror of iOS
 * `MailDetailView`. Sits on the shared [MailItemDetailShell] (P19) and
 * wires every slot from the mail item DTO.
 */
@Composable
fun MailDetailScreen(
    onBack: () -> Unit,
    onOpenSenderProfile: (String) -> Unit = {},
    // Opens a business's page from the sender card of a letter sent as that business.
    onOpenSenderBusiness: (String) -> Unit = {},
    onTranslate: (() -> Unit)? = null,
    // A17.12 — opens the Elf-extracted task for this mail (certified
    // notices only). Receives the mail id so the host can resolve the
    // task. Null hides the affordance.
    onOpenExtractedTask: ((String) -> Unit)? = null,
    // Mail carrying a stationery theme belongs in the ceremonial open
    // experience, not here. When set, the host *replaces* this screen with
    // `CeremonialMailOpenScreen` — mirroring RN's `router.replace` in
    // `src/app/mailbox/detail.tsx:43-49`.
    onOpenCeremonialMail: ((String) -> Unit)? = null,
    // A17.12 — opens the Mail-tasks screen in its create frame for this
    // mail (`POST api/mailbox/v2/p3/tasks/from-mail`). Mirrors RN's
    // "Create Task" affordance in `src/app/mailbox/detail.tsx:221-227`.
    onCreateTask: ((String) -> Unit)? = null,
    // A17.14 — opens the Unboxing flow for this package. Mirrors RN's
    // "Virtual Unboxing" CTA in `src/app/mailbox/package.tsx:183`.
    onOpenUnboxing: ((String) -> Unit)? = null,
    // A17.8 → "Ask a Neighbor". Opens the package-gig form for this package;
    // the flag mirrors RN's `?mode=pre|post`
    // (`src/app/mailbox/package.tsx:196-204`).
    onAskNeighbor: ((String, Boolean) -> Unit)? = null,
    // The Mail tab's letter page: Pay opens the invoice screen by its id, a bundle's piece opens its own page, and a
    // Home letter waiting for proof offers Verify your home (the Place verify sheet's doors).
    onPay: (String) -> Unit = {},
    onOpenPiece: (String) -> Unit = {},
    onStartVerify: ((homeId: String, method: PlaceVerifyMethod) -> Unit)? = null,
    onOpenVerificationStatus: ((homeId: String) -> Unit)? = null,
    // A Christmas card's "Send Hazel a card": the send flow with that person chosen. Null hides it.
    onSendCard: ((userId: String, name: String) -> Unit)? = null,
    /** "Send a thank-you card" on an opened Christmas card (cards-next Wave 5): the flow at the thank-you shelf. */
    onSendThankYou: ((userId: String, name: String) -> Unit)? = null,
    // A card opened from the Mailbox list: the cards waiting after it, oldest first, and how to open the next (plan Part 4).
    nextCards: List<String> = emptyList(),
    onOpenNextCard: ((id: String, rest: List<String>) -> Unit)? = null,
    viewModel: MailDetailViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val toast by viewModel.toast.collectAsStateWithLifecycle()
    val ackInFlight by viewModel.ackInFlight.collectAsStateWithLifecycle()
    val rsvpInFlight by viewModel.rsvpInFlight.collectAsStateWithLifecycle()
    val couponRedeemInFlight by viewModel.couponRedeemInFlight.collectAsStateWithLifecycle()
    val gigBidCheckout by viewModel.bidCheckout.state.collectAsStateWithLifecycle()
    val gigBidInFlight = gigBidCheckout.blocksNewBidActions
    val partyRsvpInFlight by viewModel.partyRsvpInFlight.collectAsStateWithLifecycle()
    val recordsFileInFlight by viewModel.recordsFileInFlight.collectAsStateWithLifecycle()
    val saveToVaultInFlight by viewModel.saveToVaultInFlight.collectAsStateWithLifecycle()
    val bookletDownloadInFlight by viewModel.bookletDownloadInFlight.collectAsStateWithLifecycle()
    val bookletPdfLink by viewModel.bookletPdfLink.collectAsStateWithLifecycle()
    val certifiedProofInFlight by viewModel.certifiedProofInFlight.collectAsStateWithLifecycle()
    val certifiedProofSaved by viewModel.certifiedProofSaved.collectAsStateWithLifecycle()
    val showsSaveToVault by viewModel.showsSaveToVaultPicker.collectAsStateWithLifecycle()
    val vaultFolders by viewModel.saveToVaultFolders.collectAsStateWithLifecycle()
    val categoryActionInFlight by viewModel.categoryActionInFlight.collectAsStateWithLifecycle()
    val pendingDestructiveAction by viewModel.pendingDestructiveAction.collectAsStateWithLifecycle()
    val ceremonialRedirectMailId by viewModel.ceremonialRedirectMailId.collectAsStateWithLifecycle()
    val didLeaveMailbox by viewModel.didLeaveMailbox.collectAsStateWithLifecycle()
    val removed by viewModel.removed.collectAsStateWithLifecycle()
    val restoreInFlight by viewModel.restoreInFlight.collectAsStateWithLifecycle()
    val letterActionInFlight by viewModel.letterActionInFlight.collectAsStateWithLifecycle()
    val letterFolders by viewModel.letterFolders.collectAsStateWithLifecycle()
    val openedEnclosure by viewModel.openedEnclosure.collectAsStateWithLifecycle()
    val enclosureInFlight by viewModel.enclosureInFlight.collectAsStateWithLifecycle()
    val bundle by viewModel.bundle.collectAsStateWithLifecycle()
    val cantOpen by viewModel.cantOpen.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var showEnvelope by remember { mutableStateOf(false) }
    var confirmShred by remember { mutableStateOf(false) }
    var confirmDone by remember { mutableStateOf(false) }
    var verifyHome by remember { mutableStateOf<MailCantOpen.NeedsProof?>(null) }
    val letterActions =
        LetterActions(
            onEnvelope = { showEnvelope = true },
            onPay = onPay,
            onAcknowledge = viewModel::acknowledge,
            onPutOnCounter = viewModel::putOnCounter,
            onDone = { confirmDone = true },
            onFile = viewModel::openFolderPicker,
            onUnfile = viewModel::takeOutOfVault,
            onShred = { confirmShred = true },
            onOpenEnclosure = { enclosure -> viewModel.openEnclosure(enclosure, context.cacheDir) },
            onOpenPiece = onOpenPiece,
            onRetryBundle = viewModel::loadBundle,
            onOpenCard = viewModel::openCard,
            onSendCard = onSendCard,
            onSendThankYou = onSendThankYou,
            nextCards = nextCards,
            onOpenNextCard = onOpenNextCard,
        )
    // Back on the page (from paying, say): read the piece again so it shows where it stands.
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.onLetterResume() }
    // An enclosure saved on the phone opens in the app that reads its type.
    LaunchedEffect(openedEnclosure) {
        val opened = openedEnclosure ?: return@LaunchedEffect
        viewModel.enclosureOpened()
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", opened.file)
        val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, opened.mimeType).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        intent.clipData = ClipData.newRawUri(opened.name, uri)
        try {
            context.startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            viewModel.say("No app on this phone can open this file.")
        }
    }
    // A booklet's PDF opens in a browser tab, as the web's Download link opens it in a new one.
    LaunchedEffect(bookletPdfLink) {
        val link = bookletPdfLink ?: return@LaunchedEffect
        viewModel.bookletPdfOpened()
        // Only a web address opens: the PDF's address comes from the server.
        val uri = ExternalLinks.webUri(link) ?: return@LaunchedEffect
        try {
            CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(context, uri)
        } catch (_: ActivityNotFoundException) {
            viewModel.say("No app on this phone can open this PDF.")
        }
    }
    GigBidCheckoutHost(viewModel.bidCheckout)

    LaunchedEffect(Unit) { viewModel.load() }
    LaunchedEffect(ceremonialRedirectMailId) {
        val redirect = ceremonialRedirectMailId
        if (redirect != null && onOpenCeremonialMail != null) {
            viewModel.acknowledgeCeremonialRedirect()
            onOpenCeremonialMail(redirect)
        }
    }
    // A dismissed or archived letter has left the mailbox; the list has dropped it.
    LaunchedEffect(didLeaveMailbox) { if (didLeaveMailbox) onBack() }
    LaunchedEffect(toast) {
        if (toast != null) {
            kotlinx.coroutines.delay(toastDurationMillis(toast.orEmpty(), minimumMillis = 1_800))
            viewModel.consumeToast()
        }
    }

    Box(modifier = Modifier.fillMaxSize().testTag("mailDetail")) {
        when (val current = state) {
            MailDetailUiState.Loading -> LoadingLayout(onBack = onBack)
            is MailDetailUiState.Loaded ->
                Column(modifier = Modifier.fillMaxSize()) {
                    // A deleted or household-dismissed letter opens from its notice with Restore: above the layout,
                    // or under the Mail tab's letter page's top bar.
                    val removedBanner: (@Composable () -> Unit)? =
                        removed?.let { gone ->
                            { RemovedBanner(removed = gone, restoring = restoreInFlight, onRestore = viewModel::restore) }
                        }
                    LoadedLayout(
                        content = current.content,
                        ackInFlight = ackInFlight,
                        rsvpInFlight = rsvpInFlight,
                        couponRedeemInFlight = couponRedeemInFlight,
                        gigBidInFlight = gigBidInFlight,
                        partyRsvpInFlight = partyRsvpInFlight,
                        recordsFileInFlight = recordsFileInFlight,
                        saveToVaultInFlight = saveToVaultInFlight,
                        onBack = onBack,
                        onAcknowledge = viewModel::acknowledge,
                        onRsvp = viewModel::setRsvp,
                        onRedeemCoupon = viewModel::redeemCoupon,
                        onAcceptGigBid = viewModel::acceptGigBid,
                        onSaveMemory = viewModel::saveMemoryToVault,
                        onPartyRsvp = viewModel::setPartyRsvp,
                        onPartyAdjustPlusOne = viewModel::setPartyPlusOneCount,
                        onPartyClaimBring = { index -> viewModel.togglePartyBringClaim(index, "You") },
                        onPartyReleaseBring = { index -> viewModel.togglePartyBringClaim(index, null) },
                        onFileRecord = viewModel::fileRecordToVault,
                        onOpenSenderProfile = if (current.content.senderIsBusiness) onOpenSenderBusiness else onOpenSenderProfile,
                        onSaveToVault = viewModel::openSaveToVaultPicker,
                        onArchive = viewModel::archive,
                        categoryActionInFlight = categoryActionInFlight,
                        onCategoryAction = viewModel::tapCategoryAction,
                        onTranslate = onTranslate,
                        onOpenExtractedTask =
                            onOpenExtractedTask?.let { open ->
                                { open(current.content.mailId) }
                            },
                        onCreateTask =
                            onCreateTask?.let { open ->
                                { open(current.content.mailId) }
                            },
                        onOpenUnboxing =
                            onOpenUnboxing?.let { open ->
                                { open(current.content.mailId) }
                            },
                        onAskNeighbor =
                            onAskNeighbor?.let { open ->
                                { isPreDelivery: Boolean -> open(current.content.mailId, isPreDelivery) }
                            },
                        onShareEta = viewModel::sharePackageEta,
                        onReportIssue = viewModel::reportPackageIssue,
                        onDownloadBookletPdf = viewModel::downloadBookletPdf,
                        bookletDownloadInFlight = bookletDownloadInFlight,
                        onDownloadCertifiedProof = viewModel::downloadCertifiedProof,
                        certifiedProofSaved = certifiedProofSaved,
                        certifiedProofInFlight = certifiedProofInFlight,
                        letterPage =
                            current.content.letter?.takeIf { LaunchFeatures.mailbox }?.let { letter ->
                                {
                                    LetterLayout(
                                        content = current.content,
                                        letter = letter,
                                        bundle = bundle,
                                        actionInFlight = letterActionInFlight,
                                        ackInFlight = ackInFlight,
                                        enclosureInFlight = enclosureInFlight,
                                        removed = removed != null,
                                        onBack = onBack,
                                        actions = letterActions,
                                        banner = removedBanner,
                                        message = toast,
                                    )
                                }
                            },
                        banner = removedBanner,
                    )
                }
            is MailDetailUiState.Error ->
                when (val reason = cantOpen) {
                    // Home mail waiting for proof of the address: Verify your home, when the mailbox names it.
                    is MailCantOpen.NeedsProof -> {
                        val canVerify = reason.homeId != null && onStartVerify != null
                        ErrorLayout(
                            message = current.message,
                            onBack = onBack,
                            headline = "This is your home's mail",
                            ctaTitle = if (canVerify) "Verify your home" else "Try again",
                            onCta = { if (canVerify) verifyHome = reason else viewModel.refresh() },
                        )
                    }
                    MailCantOpen.NotFound ->
                        ErrorLayout(
                            message = current.message,
                            onBack = onBack,
                            headline = "Couldn't open this mail",
                            ctaTitle = "Back to Mail",
                            onCta = onBack,
                        )
                    null ->
                        ErrorLayout(
                            message = current.message,
                            onBack = onBack,
                            headline = if (LaunchFeatures.mailbox) "Couldn't open this mail" else "Couldn't load this item",
                            ctaTitle = "Try again",
                            onCta = viewModel::refresh,
                        )
                }
        }
        LetterSheets(
            content = (state as? MailDetailUiState.Loaded)?.content,
            showEnvelope = showEnvelope,
            confirmShred = confirmShred,
            confirmDone = confirmDone,
            folders = letterFolders,
            onCloseEnvelope = { showEnvelope = false },
            onOpenSenderPage = { content ->
                showEnvelope = false
                content.senderUserId?.let { id -> if (content.senderIsBusiness) onOpenSenderBusiness(id) else onOpenSenderProfile(id) }
            },
            onShred = {
                confirmShred = false
                viewModel.shred()
            },
            onKeep = { confirmShred = false },
            onDone = {
                confirmDone = false
                viewModel.doneWithIt()
            },
            onNotYet = { confirmDone = false },
            onFileIn = viewModel::fileInVault,
            onCloseFolders = viewModel::closeFolderPicker,
        )
        verifyHome?.let { proof ->
            val homeId = proof.homeId
            if (homeId != null && onStartVerify != null) {
                PlaceVerifySheet(
                    address = proof.address.orEmpty(),
                    homeId = homeId,
                    onStart = { method ->
                        verifyHome = null
                        onStartVerify(homeId, method)
                    },
                    onDismiss = { verifyHome = null },
                    onOpenDocumentStatus =
                        onOpenVerificationStatus?.let { open ->
                            {
                                verifyHome = null
                                open(homeId)
                            }
                        },
                )
            }
        }
        if (showsSaveToVault) {
            AlertDialog(
                onDismissRequest = { viewModel.dismissSaveToVaultPicker() },
                title = { Text(text = "Save to vault") },
                text = {
                    Column {
                        Text(
                            text = "Pick a folder to keep this mail in.",
                            fontSize = 13.sp,
                            color = PantopusColors.appTextSecondary,
                        )
                        Spacer(modifier = Modifier.size(Spacing.s2))
                        vaultFolders.forEach { folder ->
                            Text(
                                text = folder.label,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = PantopusColors.appText,
                                modifier =
                                    Modifier
                                        .fillMaxWidth()
                                        .clickable { viewModel.saveToVault(folder.id) }
                                        .padding(vertical = Spacing.s2)
                                        .testTag("mailDetail_saveToVault_${folder.id}"),
                            )
                        }
                    }
                },
                confirmButton = {
                    TextButton(onClick = { viewModel.dismissSaveToVaultPicker() }) {
                        Text(text = "Cancel", color = PantopusColors.appTextSecondary)
                    }
                },
            )
        }
        pendingDestructiveAction?.let { pending ->
            AlertDialog(
                onDismissRequest = { viewModel.dismissDestructiveAction() },
                title = {
                    Text(
                        text =
                            (state as? MailDetailUiState.Loaded)
                                ?.let { "Dismiss \"${it.content.title}\"?" }
                                ?: "Dismiss this mail?",
                    )
                },
                text = {
                    Text(
                        text = "It moves out of your mailbox and stops showing up in this drawer.",
                        fontSize = 13.sp,
                        color = PantopusColors.appTextSecondary,
                    )
                },
                confirmButton = {
                    TextButton(
                        onClick = { viewModel.performCategoryAction(pending) },
                        modifier = Modifier.testTag("mailDetail_categoryActionConfirm"),
                    ) {
                        Text(text = pending.label, color = PantopusColors.error)
                    }
                },
                dismissButton = {
                    TextButton(onClick = { viewModel.dismissDestructiveAction() }) {
                        Text(text = "Cancel", color = PantopusColors.appTextSecondary)
                    }
                },
            )
        }
        if (toast != null) {
            Box(
                modifier =
                    Modifier
                        .align(Alignment.BottomCenter)
                        .padding(bottom = 110.dp),
            ) {
                Toast(
                    text = toast.orEmpty(),
                    appearance =
                        ToastAppearance(
                            background = PantopusColors.appText.copy(alpha = 0.9f),
                            foreground = PantopusColors.appTextInverse,
                            textStyle = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
                        ),
                    modifier = Modifier,
                )
            }
        }
    }
}

@Composable
private fun LoadedLayout(
    content: MailDetailContent,
    ackInFlight: Boolean,
    rsvpInFlight: Boolean,
    couponRedeemInFlight: Boolean,
    gigBidInFlight: Boolean,
    partyRsvpInFlight: Boolean,
    recordsFileInFlight: Boolean,
    saveToVaultInFlight: Boolean,
    onBack: () -> Unit,
    onAcknowledge: () -> Unit,
    onRsvp: (CommunityRsvpStatus) -> Unit,
    onRedeemCoupon: () -> Unit,
    onAcceptGigBid: () -> Unit,
    onSaveMemory: () -> Unit,
    onPartyRsvp: (PartyRsvpStatus) -> Unit,
    onPartyAdjustPlusOne: (Int) -> Unit,
    onPartyClaimBring: (Int) -> Unit,
    onPartyReleaseBring: (Int) -> Unit,
    onFileRecord: () -> Unit,
    onOpenSenderProfile: (String) -> Unit,
    onSaveToVault: () -> Unit,
    onArchive: () -> Unit,
    categoryActionInFlight: MailCategoryAction? = null,
    onCategoryAction: ((MailCategoryAction) -> Unit)? = null,
    onTranslate: (() -> Unit)? = null,
    onOpenExtractedTask: (() -> Unit)? = null,
    onCreateTask: (() -> Unit)? = null,
    onOpenUnboxing: (() -> Unit)? = null,
    onAskNeighbor: ((Boolean) -> Unit)? = null,
    onShareEta: () -> Unit = {},
    onReportIssue: () -> Unit = {},
    onDownloadBookletPdf: () -> Unit = {},
    bookletDownloadInFlight: Boolean = false,
    onDownloadCertifiedProof: () -> Unit = {},
    certifiedProofSaved: Boolean = false,
    certifiedProofInFlight: Boolean = false,
    // The Mail tab's letter page, in place of the generic layout (it places [banner] itself).
    letterPage: (@Composable () -> Unit)? = null,
    // Shredded or dismissed: Restore, above every other layout.
    banner: (@Composable () -> Unit)? = null,
) {
    // Dispatch to ceremonial variant layouts when the projected content
    // carries decoded payloads. Every variant composes the shared
    // `MailItemDetailShell`; A17.1 is the bespoke fall-through for
    // categories without a decoded ceremonial payload.
    // Launch cut #8 (Mail extras): certified mail (e-signing), community mail, ceremonial
    // keepsakes and party invitations read as plain mail. Launch cut #4 (Open Gigs): a bid
    // by mail has no Accept. Launch cut #7 (Household extras): package tracking (timeline,
    // Share ETA, Report issue, virtual unboxing) reads as plain mail, as on web.
    val booklet = content.bookletDetail
    val certified = content.certifiedDetail?.takeIf { LaunchFeatures.mailExtras }
    val community = content.communityDetail?.takeIf { LaunchFeatures.mailExtras }
    val coupon = content.couponDetail
    val gig = content.gigDetail?.takeIf { LaunchFeatures.openGigs }
    val memory = content.memoryDetail?.takeIf { LaunchFeatures.mailExtras }
    val pkg = content.packageDetail?.takeIf { LaunchFeatures.householdExtras }
    val party = content.partyDetail?.takeIf { LaunchFeatures.mailExtras }
    val records = content.recordsDetail
    // The layouts below with a payload of their own; everything else is the generic letter.
    val hasVariant =
        listOf(
            MailItemCategory.Booklet to booklet,
            MailItemCategory.Certified to certified,
            MailItemCategory.Community to community,
            MailItemCategory.Coupon to coupon,
            MailItemCategory.Gig to gig,
            MailItemCategory.Memory to memory,
            MailItemCategory.Package to pkg,
            MailItemCategory.Party to party,
            MailItemCategory.Records to records,
        ).any { (category, detail) -> content.category == category && detail != null }
    if (letterPage != null && !hasVariant) {
        letterPage()
        return
    }
    banner?.invoke()
    when {
        content.category == MailItemCategory.Booklet && booklet != null ->
            BookletDetailLayout(
                content = content,
                booklet = booklet,
                onBack = onBack,
                onOpenSenderProfile = onOpenSenderProfile,
                onSaveToVault = onSaveToVault,
                onArchive = onArchive,
                onDownloadPdf = onDownloadBookletPdf,
                downloadInFlight = bookletDownloadInFlight,
            )
        content.category == MailItemCategory.Certified && certified != null ->
            CertifiedDetailLayout(
                content = content,
                certified = certified,
                ackInFlight = ackInFlight,
                onBack = onBack,
                onAcknowledge = onAcknowledge,
                onOpenSenderProfile = onOpenSenderProfile,
                onSaveToVault = onSaveToVault,
                onArchive = onArchive,
                onOpenExtractedTask = onOpenExtractedTask,
                onDownloadProof = onDownloadCertifiedProof,
                proofSaved = certifiedProofSaved,
                proofInFlight = certifiedProofInFlight,
            )
        content.category == MailItemCategory.Community && community != null ->
            CommunityDetailLayout(
                content = content,
                community = community,
                rsvpInFlight = rsvpInFlight,
                onBack = onBack,
                onRsvp = onRsvp,
                onOpenSenderProfile = onOpenSenderProfile,
                onSaveToVault = onSaveToVault,
            )
        content.category == MailItemCategory.Coupon && coupon != null ->
            CouponDetailLayout(
                content = content,
                coupon = coupon,
                redeemInFlight = couponRedeemInFlight,
                onBack = onBack,
                onRedeem = onRedeemCoupon,
                onOpenSenderProfile = onOpenSenderProfile,
                onSaveToVault = onSaveToVault,
                onArchive = onArchive,
            )
        content.category == MailItemCategory.Gig && gig != null ->
            GigDetailLayout(
                content = content,
                gig = gig,
                bidInFlight = gigBidInFlight,
                onBack = onBack,
                onAccept = onAcceptGigBid,
                onOpenSenderProfile = onOpenSenderProfile,
                onSaveToVault = onSaveToVault,
                onArchive = onArchive,
            )
        content.category == MailItemCategory.Memory && memory != null ->
            MemoryDetailLayout(
                content = content,
                memory = memory,
                saveInFlight = saveToVaultInFlight,
                onBack = onBack,
                onSaveMemory = onSaveMemory,
                onOpenSenderProfile = onOpenSenderProfile,
                onSaveToVault = onSaveToVault,
                onArchive = onArchive,
            )
        content.category == MailItemCategory.Package && pkg != null ->
            PackageDetailLayout(
                content = content,
                packageDetail = pkg,
                ackInFlight = ackInFlight,
                onBack = onBack,
                onAcknowledgeDelivery = onAcknowledge,
                onOpenSenderProfile = onOpenSenderProfile,
                onSaveToVault = onSaveToVault,
                onArchive = onArchive,
                onOpenUnboxing = onOpenUnboxing,
                onAskNeighbor = onAskNeighbor,
                onShareEta = onShareEta,
                onReportIssue = onReportIssue,
            )
        content.category == MailItemCategory.Party && party != null ->
            PartyDetailLayout(
                content = content,
                party = party,
                rsvpInFlight = partyRsvpInFlight,
                onBack = onBack,
                onSetRsvp = onPartyRsvp,
                onAdjustPlusOne = onPartyAdjustPlusOne,
                onClaimBring = onPartyClaimBring,
                onReleaseBring = onPartyReleaseBring,
                onOpenSenderProfile = onOpenSenderProfile,
                onSaveToVault = onSaveToVault,
            )
        content.category == MailItemCategory.Records && records != null ->
            RecordsDetailLayout(
                content = content,
                records = records,
                fileInFlight = recordsFileInFlight,
                onBack = onBack,
                onFileInVault = onFileRecord,
                onSaveToVault = onSaveToVault,
                onArchive = onArchive,
            )
        else ->
            GenericMailDetailLayout(
                content = content,
                ackInFlight = ackInFlight,
                onBack = onBack,
                onAcknowledge = onAcknowledge,
                onOpenSenderProfile = onOpenSenderProfile,
                onSaveToVault = onSaveToVault,
                onArchive = onArchive,
                onTranslate = onTranslate,
                onCreateTask = onCreateTask,
                categoryActions =
                    MailCategoryActions.actions(
                        rawCategory = content.mailCategoryKey,
                        isSenderUnknown = content.isSenderUnknown,
                    ).filter { it != MailCategoryAction.CreateTask || onCreateTask != null },
                categoryActionInFlight = categoryActionInFlight,
                // Create Task runs the real create-task flow; the rest post the item action.
                onCategoryAction =
                    onCategoryAction?.let { perform ->
                        { action: MailCategoryAction ->
                            if (action == MailCategoryAction.CreateTask) onCreateTask?.invoke() else perform(action)
                        }
                    },
            )
    }
}

@Composable
private fun LoadingLayout(onBack: () -> Unit) {
    Column(modifier = Modifier.fillMaxSize().testTag("mailDetail_loading")) {
        MailItemDetailTopBar(
            config =
                MailTopBarConfig(
                    eyebrow = null,
                    trust = app.pantopus.android.ui.screens.shared.mail_item_detail.MailDetailTrust.Neutral,
                    onBack = onBack,
                ),
        )
        Column(
            modifier = Modifier.padding(Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Shimmer(modifier = Modifier.fillMaxWidth(), height = 100.dp, cornerRadius = Radii.lg)
            Shimmer(modifier = Modifier.fillMaxWidth(), height = 80.dp, cornerRadius = Radii.lg)
            Shimmer(modifier = Modifier.fillMaxWidth(), height = 160.dp, cornerRadius = Radii.lg)
        }
    }
}

@Composable
private fun ErrorLayout(
    message: String,
    onBack: () -> Unit,
    headline: String,
    ctaTitle: String,
    onCta: () -> Unit,
) {
    Column(modifier = Modifier.fillMaxSize().testTag("mailDetail_error")) {
        MailItemDetailTopBar(
            config =
                MailTopBarConfig(
                    eyebrow = null,
                    trust = app.pantopus.android.ui.screens.shared.mail_item_detail.MailDetailTrust.Warning,
                    onBack = onBack,
                ),
        )
        EmptyState(
            icon = PantopusIcon.AlertCircle,
            headline = headline,
            subcopy = message,
            ctaTitle = ctaTitle,
            onCta = onCta,
            modifier = Modifier.weight(1f),
        )
    }
}

/** Restore banner for a deleted or household-dismissed letter, above the letter. */
@Composable
private fun RemovedBanner(
    removed: MailRemovedDto,
    restoring: Boolean,
    onRestore: () -> Unit,
) {
    val (title, subtitle) = removedBannerText(removed)
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.appBg)
                .padding(horizontal = Spacing.s4, vertical = Spacing.s2)
                .testTag("mailDetail_removedBanner"),
    ) {
        PauseBanner(
            icon = PantopusIcon.Trash,
            title = title,
            subtitle = subtitle,
            actionLabel =
                when {
                    restoring -> if (LaunchFeatures.mailbox) "Bringing it back…" else "Restoring…"
                    LaunchFeatures.mailbox -> "Bring it back"
                    else -> "Restore"
                },
            onAction = onRestore,
        )
    }
}

/** Who deleted it and until when it can be restored, or that it was dismissed. */
private fun removedBannerText(removed: MailRemovedDto): Pair<String, String> {
    // The Mail tab says it in mail words: shredded, and brought back.
    val mailWords = LaunchFeatures.mailbox
    if (!removed.isDeleted) return "Dismissed for the household" to if (mailWords) "You can bring it back" else "You can restore it"
    val gone = if (mailWords) "Shredded" else "Deleted"
    val title = removed.byName?.let { "$gone by $it" } ?: gone
    val until =
        removed.restorableUntil?.let {
            runCatching {
                DateTimeFormatter.ofPattern("MMM d", Locale.US).withZone(ZoneId.systemDefault()).format(Instant.parse(it))
            }.getOrNull()
        }
    val back = if (mailWords) "You can bring it back" else "You can restore it"
    return title to (until?.let { "$back until $it" } ?: "$back for 30 days")
}
