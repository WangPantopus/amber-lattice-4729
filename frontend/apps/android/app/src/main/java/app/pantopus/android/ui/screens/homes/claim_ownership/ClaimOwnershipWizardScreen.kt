@file:Suppress("LongMethod", "LongParameterList", "MagicNumber", "PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.homes.claim_ownership

import android.Manifest
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.data.analytics.Analytics
import app.pantopus.android.data.analytics.AnalyticsEvent
import app.pantopus.android.data.homes.readHomeEvidenceBytes
import app.pantopus.android.data.posts.PostCameraPhotos
import app.pantopus.android.ui.screens.homes.claim_ownership.components.ClaimDocumentTypePicker
import app.pantopus.android.ui.screens.homes.claim_ownership.components.ClaimHomeChip
import app.pantopus.android.ui.screens.homes.claim_ownership.components.UploadSlot
import app.pantopus.android.ui.screens.homes.claim_ownership.components.UploadSlotFile
import app.pantopus.android.ui.screens.homes.claim_ownership.components.UploadSlotState
import app.pantopus.android.ui.screens.place.verify.FastCheckNote
import app.pantopus.android.ui.screens.shared.wizard.WizardShell
import app.pantopus.android.ui.screens.shared.wizard.blocks.HeadlineBlock
import app.pantopus.android.ui.screens.shared.wizard.blocks.RequirementsCardBlock
import app.pantopus.android.ui.screens.shared.wizard.blocks.RequirementsRow
import app.pantopus.android.ui.screens.shared.wizard.blocks.SubcopyBlock
import app.pantopus.android.ui.screens.status.StatusWaitingBody
import app.pantopus.android.ui.screens.status.StatusWaitingContent
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Test tag applied to the Claim Ownership wizard root. */
const val CLAIM_OWNERSHIP_SCREEN_TAG: String = "claimOwnershipWizard"

/**
 * Concrete claim-ownership wizard composable. The view model survives
 * config changes via Hilt's `SavedStateHandle`.
 */
@Composable
@Suppress("CyclomaticComplexMethod") // One branch per way out of the wizard and per dialog.
fun ClaimOwnershipWizardScreen(
    onDismiss: () -> Unit,
    onOpenClaimsList: () -> Unit,
    viewModel: ClaimOwnershipWizardViewModel = hiltViewModel(),
    onOpenFindHome: () -> Unit = {},
    /** The Bill check read the bill: "You're verified" (FASTVERIFY phase 4). */
    onBillVerified: () -> Unit = onDismiss,
    /** The claim's status, for an owner who confirms with their ID (VERIFY2). */
    onOpenStatus: () -> Unit = onDismiss,
) {
    val context = LocalContext.current
    val state by viewModel.state.collectAsStateWithLifecycle()
    val pendingEvent by viewModel.pendingEvent.collectAsStateWithLifecycle()

    LaunchedEffect(pendingEvent) {
        when (val event = pendingEvent) {
            ClaimOwnershipOutboundEvent.Dismiss -> {
                viewModel.acknowledgeEvent()
                onDismiss()
            }
            ClaimOwnershipOutboundEvent.OpenClaimsList -> {
                viewModel.acknowledgeEvent()
                onOpenClaimsList()
            }
            ClaimOwnershipOutboundEvent.OpenFindHome -> {
                viewModel.acknowledgeEvent()
                onOpenFindHome()
            }
            ClaimOwnershipOutboundEvent.BillVerified -> {
                viewModel.acknowledgeEvent()
                onBillVerified()
            }
            is ClaimOwnershipOutboundEvent.OpenIdentityPage -> {
                viewModel.acknowledgeEvent()
                ExternalLinks.identityPageUri(event.url)?.let { uri ->
                    runCatching { CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(context, uri) }
                }
                onOpenStatus()
            }
            ClaimOwnershipOutboundEvent.OpenStatus -> {
                viewModel.acknowledgeEvent()
                onOpenStatus()
            }
            null -> Unit
        }
    }

    LaunchedEffect(Unit) {
        Analytics.track(
            AnalyticsEvent.ScreenClaimOwnershipStepViewed(state.currentStep.name),
        )
    }

    // System Back acts like the top bar's Back/X: a step back, or "Discard your progress?" once something is chosen.
    WizardShell(
        model = viewModel,
        handleSystemBack = true,
        modifier = Modifier.testTag(CLAIM_OWNERSHIP_SCREEN_TAG),
    ) {
        if (!state.contextReady) {
            ClaimHomeChip(label = "This home")
            HeadlineBlock(state.verificationType.wizardTitle)
            if (state.isLoadingContext) {
                SubcopyBlock("Loading verification…")
            } else {
                ErrorBanner(state.contextError ?: "Could not load verification. Try again.")
                TextButton(onClick = viewModel::retryContext) { Text("Try again") }
            }
        } else {
            when (state.currentStep) {
                ClaimOwnershipStep.Start ->
                    StartStep(
                        content = state.startContent,
                        showsAskVerifiedOwner = state.showsAskVerifiedOwner,
                        selectedMethod = state.selectedStartMethod,
                        onSelectMethod = viewModel::selectStartMethod,
                        offersIdCheck = state.offersIdCheck,
                        error = state.submitError,
                    )
                ClaimOwnershipStep.Upload -> UploadStep(state, viewModel)
                ClaimOwnershipStep.Success -> SuccessStep(outcomeNote = state.submissionOutcomeNote)
            }
        }
    }

    state.askRequestConfirmation?.let { message ->
        ClaimAlertDialog(
            title = "Request sent",
            message = message,
            confirmLabel = "OK",
            onConfirm = viewModel::acknowledgeAskConfirmation,
            onDismiss = viewModel::acknowledgeAskConfirmation,
            testTag = "claimOwnershipAskRequestSent",
        )
    }
    state.askRequestError?.let { message ->
        ClaimAlertDialog(
            title = "Could not send request",
            message = message,
            confirmLabel = "OK",
            onConfirm = viewModel::acknowledgeAskError,
            onDismiss = viewModel::acknowledgeAskError,
            testTag = "claimOwnershipAskRequestError",
        )
    }
    state.blockedByOtherClaimPrompt?.let { message ->
        ClaimAlertDialog(
            title = "Unable to submit",
            message = message,
            confirmLabel = "Search homes",
            onConfirm = viewModel::openFindHomeFromBlockedClaim,
            dismissLabel = "OK",
            onDismiss = viewModel::dismissBlockedByOtherClaim,
            testTag = "claimOwnershipBlockedByOtherClaim",
        )
    }
    // Backend `routing_classification` acknowledgement — single
    // "Continue" action, matching RN's blocking alert
    // (`claim-owner/evidence.tsx:223-241`).
    state.routingWarning?.let { warning ->
        ClaimAlertDialog(
            title = warning.title,
            message = warning.message,
            confirmLabel = "Continue",
            onConfirm = viewModel::acknowledgeRoutingWarning,
            onDismiss = viewModel::acknowledgeRoutingWarning,
            testTag = "claimOwnershipRoutingWarning",
        )
    }
}

@Composable
private fun ClaimAlertDialog(
    title: String,
    message: String,
    confirmLabel: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
    testTag: String,
    dismissLabel: String? = null,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        modifier = Modifier.testTag(testTag),
        title = { Text(text = title, style = PantopusTextStyle.h3, color = PantopusColors.appText) },
        text = { Text(text = message, style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary) },
        confirmButton = {
            TextButton(onClick = onConfirm) {
                Text(text = confirmLabel, style = PantopusTextStyle.body, color = PantopusColors.primary600)
            }
        },
        dismissButton =
            dismissLabel?.let {
                {
                    TextButton(onClick = onDismiss) {
                        Text(text = it, style = PantopusTextStyle.body, color = PantopusColors.appTextSecondary)
                    }
                }
            },
    )
}

// MARK: - Step 1

@Composable
internal fun StartStep(
    content: ClaimOwnershipStartContent = ClaimOwnershipStartContent("This home"),
    showsAskVerifiedOwner: Boolean = false,
    selectedMethod: ClaimStartMethod = ClaimStartMethod.VerifyOwnership,
    onSelectMethod: (ClaimStartMethod) -> Unit = {},
    offersIdCheck: Boolean = false,
    error: String? = null,
) {
    ClaimHomeChip(label = content.homeLabel)
    content.contestedClaim?.let { ContestedClaimNotice(it) }
    if (offersIdCheck) {
        OwnerStartStep(showsAskVerifiedOwner, selectedMethod, onSelectMethod, error)
        return
    }
    HeadlineBlock(if (content.isContested) "File a competing claim" else "Let's verify you own this home")
    SubcopyBlock(
        if (content.isContested) {
            "Same process, but the reviewer compares both submissions side-by-side. Bring your strongest documents."
        } else {
            "Submit an ownership document for review. Uploading does not verify identity or grant Home access. " +
                "Residency is verified separately."
        },
    )
    if (showsAskVerifiedOwner) {
        ClaimMethodPicker(selected = selectedMethod, onSelect = onSelectMethod)
    }
    if (selectedMethod == ClaimStartMethod.VerifyOwnership) {
        RequirementsCardBlock(
            rows = requirementsRows(content.isContested),
        )
        WhyWeAskSection()
    }
}

/**
 * The start with "Confirm with your ID" before the deed (VERIFY2, SPEC-2 section 4): no deed for an owner whose ID
 * matches the county's owner of record. The consent line is under the ID choice; the document choice keeps its rows.
 */
@Composable
private fun OwnerStartStep(
    showsAskVerifiedOwner: Boolean,
    selected: ClaimStartMethod,
    onSelect: (ClaimStartMethod) -> Unit,
    error: String?,
) {
    HeadlineBlock("Let's verify you own this home")
    Column(
        modifier = Modifier.fillMaxWidth().testTag("claimOwnershipMethodPicker"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        ClaimMethodRow(
            selected = selected == ClaimStartMethod.ConfirmWithId,
            icon = PantopusIcon.IdCard,
            label = "Confirm with your ID",
            subcopy = "No deed needed. We compare the name on your ID with the county's owner of record.",
            testTag = "claimOwnershipMethod.confirmWithId",
            onClick = { onSelect(ClaimStartMethod.ConfirmWithId) },
        )
        ClaimMethodRow(
            selected = selected == ClaimStartMethod.VerifyOwnership,
            icon = PantopusIcon.FileText,
            label = "Upload a deed or tax bill",
            subcopy = "A person at Pantopus reviews it.",
            testTag = "claimOwnershipMethod.verifyOwnership",
            onClick = { onSelect(ClaimStartMethod.VerifyOwnership) },
        )
        if (showsAskVerifiedOwner) AskVerifiedOwnerRow(selected, onSelect)
    }
    when (selected) {
        ClaimStartMethod.ConfirmWithId ->
            FastCheckNote(
                PantopusIcon.Lock,
                "Stripe checks your ID. We send only this address to a property-records service and compare the owner's name " +
                    "ourselves. We keep yes or no, never the name.",
                sky = false,
            )
        ClaimStartMethod.VerifyOwnership -> {
            RequirementsCardBlock(rows = requirementsRows(isContested = false))
            WhyWeAskSection()
        }
        ClaimStartMethod.AskVerifiedOwner -> Unit
    }
    error?.let { ErrorBanner(it) }
}

@Composable
private fun AskVerifiedOwnerRow(
    selected: ClaimStartMethod,
    onSelect: (ClaimStartMethod) -> Unit,
) {
    ClaimMethodRow(
        selected = selected == ClaimStartMethod.AskVerifiedOwner,
        icon = PantopusIcon.Users,
        label = "Ask a verified owner to add me",
        subcopy =
            "Sends a notification to verified owner(s). They can add you from Members " +
                "with the role you need.",
        testTag = "claimOwnershipMethod.askVerifiedOwner",
        onClick = { onSelect(ClaimStartMethod.AskVerifiedOwner) },
    )
}

/**
 * A12.3 method picker. Rendered only when the home already has a
 * verified owner and the viewer is not a member, so a non-member can
 * ask the owners to add them instead of filing an ownership claim.
 */
@Composable
private fun ClaimMethodPicker(
    selected: ClaimStartMethod,
    onSelect: (ClaimStartMethod) -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxWidth().testTag("claimOwnershipMethodPicker"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text(
            text = "Verification method",
            style = PantopusTextStyle.overline,
            color = PantopusColors.appTextSecondary,
        )
        ClaimMethodRow(
            selected = selected == ClaimStartMethod.VerifyOwnership,
            icon = PantopusIcon.FileText,
            label = "Upload ownership document",
            subcopy = "Deed, tax bill, or closing disclosure.",
            testTag = "claimOwnershipMethod.verifyOwnership",
            onClick = { onSelect(ClaimStartMethod.VerifyOwnership) },
        )
        AskVerifiedOwnerRow(selected, onSelect)
    }
}

@Composable
private fun ClaimMethodRow(
    selected: Boolean,
    icon: PantopusIcon,
    label: String,
    subcopy: String,
    testTag: String,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(if (selected) PantopusColors.primary50 else PantopusColors.appSurface)
                .border(
                    1.dp,
                    if (selected) PantopusColors.primary600 else PantopusColors.appBorder,
                    RoundedCornerShape(Radii.lg),
                ).clickable(role = Role.RadioButton, onClick = onClick)
                .padding(Spacing.s3)
                .testTag(testTag)
                .semantics { contentDescription = "$label. $subcopy" },
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalAlignment = Alignment.Top,
    ) {
        Box(
            modifier =
                Modifier
                    .size(42.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(if (selected) PantopusColors.personalBg else PantopusColors.appSurfaceSunken),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = icon,
                contentDescription = null,
                size = Radii.xl2,
                tint = if (selected) PantopusColors.primary600 else PantopusColors.appTextSecondary,
            )
        }
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            Text(
                text = label,
                style = PantopusTextStyle.body,
                color = if (selected) PantopusColors.primary600 else PantopusColors.appText,
            )
            Text(text = subcopy, style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary)
        }
        Box(
            modifier =
                Modifier
                    .size(22.dp)
                    .clip(CircleShape)
                    .border(
                        2.dp,
                        if (selected) PantopusColors.primary600 else PantopusColors.appBorderStrong,
                        CircleShape,
                    ),
            contentAlignment = Alignment.Center,
        ) {
            if (selected) {
                Box(
                    modifier =
                        Modifier
                            .size(12.dp)
                            .clip(CircleShape)
                            .background(PantopusColors.primary600),
                )
            }
        }
    }
}

private fun requirementsRows(isContested: Boolean): List<RequirementsRow> =
    listOf(
        RequirementsRow(
            id = "ownership-document",
            icon = PantopusIcon.FileText,
            title = if (isContested) "Strongest ownership document" else "Ownership document",
            subcopy = "Choose a deed, tax bill, or closing disclosure for this Home.",
            emphasized = isContested,
        ),
    )

@Composable
private fun ContestedClaimNotice(claim: ClaimOwnershipContestedClaim) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.warningBg)
                .border(1.dp, PantopusColors.warningLight, RoundedCornerShape(Radii.lg))
                .padding(Spacing.s4)
                .testTag("claimOwnershipContestedNotice"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
            verticalAlignment = Alignment.Top,
        ) {
            Box(
                modifier =
                    Modifier
                        .size(30.dp)
                        .clip(CircleShape)
                        .background(PantopusColors.warning),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Users,
                    contentDescription = null,
                    size = 15.dp,
                    tint = PantopusColors.appTextInverse,
                )
            }
            Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(Spacing.s1),
            ) {
                Text(
                    text = claim.title,
                    style = PantopusTextStyle.body,
                    color = PantopusColors.warning,
                )
                Text(
                    text = claim.body,
                    style = PantopusTextStyle.caption,
                    color = PantopusColors.appTextStrong,
                )
            }
        }
        ClaimantChip(claim)
    }
}

@Composable
private fun ClaimantChip(claim: ClaimOwnershipContestedClaim) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.warningLight, RoundedCornerShape(Radii.md))
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag("claimOwnershipExistingClaimant"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier =
                Modifier
                    .size(28.dp)
                    .clip(CircleShape)
                    .background(PantopusColors.businessBg),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = claim.claimantInitials,
                style = PantopusTextStyle.caption,
                color = PantopusColors.business,
            )
        }
        Text(
            text = "${claim.claimantName} · ${claim.filedLabel} · ${claim.statusLabel}",
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextStrong,
            modifier = Modifier.weight(1f),
        )
        PantopusIconImage(
            icon = PantopusIcon.Lock,
            contentDescription = null,
            size = 13.dp,
            tint = PantopusColors.appTextMuted,
        )
    }
}

@Composable
private fun WhyWeAskSection() {
    var expanded by rememberSaveable { mutableStateOf(false) }
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.primary50)
                .border(1.dp, PantopusColors.primary100, RoundedCornerShape(Radii.lg))
                .padding(Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 44.dp)
                    .testTag("claimOwnershipWhyWeAsk")
                    .semantics {
                        contentDescription = if (expanded) "Hide why we ask" else "Show why we ask"
                        role = Role.Button
                    }.clickable { expanded = !expanded },
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier =
                    Modifier
                        .size(28.dp)
                        .clip(RoundedCornerShape(Radii.md))
                        .background(PantopusColors.appSurface),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.ShieldCheck,
                    contentDescription = null,
                    size = 15.dp,
                    tint = PantopusColors.primary600,
                )
            }
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(Spacing.s1),
            ) {
                Text(
                    text = "Why we ask",
                    style = PantopusTextStyle.body,
                    color = PantopusColors.primary700,
                )
                Text(
                    text = "Documents help a reviewer check your connection to this Home.",
                    style = PantopusTextStyle.caption,
                    color = PantopusColors.appTextSecondary,
                )
            }
            PantopusIconImage(
                icon = if (expanded) PantopusIcon.ChevronUp else PantopusIcon.ChevronDown,
                contentDescription = null,
                size = Radii.xl,
                tint = PantopusColors.primary600,
            )
        }
        if (expanded) {
            Text(
                text =
                    "A reviewer checks the ownership document for this Home. Uploading does not verify your identity " +
                        "or residency. Evidence access is limited to the claimant and authorized reviewers.",
                style = PantopusTextStyle.caption,
                color = PantopusColors.appTextStrong,
                modifier =
                    Modifier
                        .padding(start = Spacing.s10)
                        .testTag("claimOwnershipWhyWeAskDetail"),
            )
        }
    }
}

// MARK: - Step 2

@Composable
@Suppress("CyclomaticComplexMethod")
private fun UploadStep(
    state: ClaimOwnershipUiState,
    vm: ClaimOwnershipWizardViewModel,
) {
    val context = LocalContext.current
    var pickerSlot by remember { mutableStateOf<Pair<ClaimEvidenceSlot, String>?>(null) }
    val picker =
        rememberLauncherForActivityResult(
            contract = ActivityResultContracts.OpenDocument(),
        ) { uri: Uri? ->
            val (slot, ticket) = pickerSlot ?: return@rememberLauncherForActivityResult
            pickerSlot = null
            if (uri == null) return@rememberLauncherForActivityResult
            vm.acceptPick(slot, ticket) {
                withContext(Dispatchers.IO) {
                    val resolver = context.contentResolver
                    val mime = resolver.getType(uri) ?: "application/octet-stream"
                    val name =
                        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                            if (it.moveToFirst()) it.getString(0) else null
                        } ?: "evidence"
                    resolver.openInputStream(uri)?.use { ClaimPickedFile(name, mime, readHomeEvidenceBytes(it)) }
                }
            }
        }

    // The Bill check's "Take a photo": the camera app writes into one of the FileProvider's folders, the bytes are
    // read at once and the file deleted (as a post's camera photo is).
    var cameraFile by remember { mutableStateOf<java.io.File?>(null) }
    val camera =
        rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { saved ->
            val file = cameraFile.also { cameraFile = null }
            val (slot, ticket) = pickerSlot.also { pickerSlot = null } ?: return@rememberLauncherForActivityResult
            if (!saved || file == null) {
                file?.delete()
                return@rememberLauncherForActivityResult
            }
            vm.acceptPick(slot, ticket) {
                withContext(Dispatchers.IO) {
                    try {
                        file.inputStream().use { ClaimPickedFile("bill-photo.jpg", "image/jpeg", readHomeEvidenceBytes(it)) }
                    } finally {
                        file.delete()
                    }
                }
            }
        }

    // CAMERA is declared in the manifest, so the camera app needs the runtime grant (as the Pulse composer's camera).
    val cameraPermission =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            val slot = state.activeSlots.firstOrNull()
            val ticket = slot?.takeIf { granted }?.let(vm::beginPick)
            if (slot != null && ticket != null) {
                val file = PostCameraPhotos.newFile(context.cacheDir)
                cameraFile = file
                pickerSlot = slot to ticket
                // No camera app (or a broken resolver) must not crash the wizard: the capture is just dropped.
                runCatching { camera.launch(FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)) }
                    .onFailure {
                        cameraFile = null
                        pickerSlot = null
                        file.delete()
                    }
            }
        }
    val canTakePhoto = remember { context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY) }

    state.waitWords?.let {
        InfoBanner(it)
        Spacer(Modifier.height(Spacing.s4))
    }
    UploadStepContent(
        homeLabel = state.startContent.homeLabel,
        slots =
            state.activeSlots.map { slot ->
                // A chooser slot takes the label of the document kind the
                // user picked, so the tile reads "Utility Bill" rather
                // than a generic "Proof of residency".
                val pickedLabel =
                    slot.documentOptions.firstOrNull { it.id == state.selectedDocumentType }?.label
                ClaimUploadSlotModel(
                    id = slot.name,
                    label = pickedLabel ?: slot.title,
                    required = true,
                    hint = slot.acceptHint,
                    state =
                        (state.slots[slot] ?: ClaimSlotState.Empty)
                            .toUploadState(billCheck = state.billMode),
                )
            },
        verificationType = state.verificationType,
        documentOptions = state.documentOptions,
        selectedDocumentType = state.selectedDocumentType,
        submitError = state.submitError,
        onPick = { id ->
            val slot = ClaimEvidenceSlot.entries.firstOrNull { it.name == id } ?: return@UploadStepContent
            val ticket = vm.beginPick(slot) ?: return@UploadStepContent
            pickerSlot = slot to ticket
            picker.launch(arrayOf("image/*", "application/pdf", "text/plain"))
        },
        onRemove = { id ->
            val slot = ClaimEvidenceSlot.entries.firstOrNull { it.name == id } ?: return@UploadStepContent
            vm.remove(slot)
        },
        onSelectDocumentType = vm::selectDocumentType,
        billMode = state.billMode,
        billResult = state.billResult,
        onTakePhoto = { cameraPermission.launch(Manifest.permission.CAMERA) },
        canTakePhoto = canTakePhoto,
    )
}

/** One slot's display descriptor, assembled from the view model (or from
 * sample fixtures in snapshot tests). */
internal data class ClaimUploadSlotModel(
    val id: String,
    val label: String,
    val required: Boolean,
    val hint: String,
    val state: UploadSlotState,
)

/**
 * The Evidence step body as a pure function of its state. [UploadStep] builds
 * this from the view model; Paparazzi snapshots render it from fixtures.
 */
@Composable
internal fun UploadStepContent(
    homeLabel: String,
    slots: List<ClaimUploadSlotModel>,
    submitError: String?,
    onPick: (String) -> Unit,
    onRemove: (String) -> Unit,
    verificationType: ClaimVerificationType = ClaimVerificationType.Owner,
    documentOptions: List<ClaimDocumentOption> = emptyList(),
    selectedDocumentType: String? = null,
    onSelectDocumentType: (String) -> Unit = {},
    billMode: Boolean = false,
    billResult: String? = null,
    onTakePhoto: () -> Unit = {},
    canTakePhoto: Boolean = false,
) {
    if (billMode) {
        BillCheckContent(homeLabel, slots, submitError, billResult, onPick, onRemove, onTakePhoto.takeIf { canTakePhoto })
        return
    }
    val attached = slots.count { it.state.isAttached }
    val isResidency = verificationType == ClaimVerificationType.Residency
    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        ClaimHomeChip(label = homeLabel)
        HeadlineBlock(if (isResidency) "Verify you live here" else "Upload your evidence")
        SubcopyBlock(
            if (isResidency) {
                "Upload a document that proves you live at $homeLabel. " +
                    "Your access will be limited until verified."
            } else {
                "Upload an ownership document for $homeLabel. A Pantopus reviewer will check it."
            },
        )
        // Copy lifted from RN's info banner (`evidence.tsx:283-289`).
        InfoBanner(
            if (isResidency) {
                "For residency verification, please upload a lease agreement, utility bill " +
                    "(electric, gas, water, internet), or similar document showing your name at this address."
            } else {
                "For ownership verification, please upload a deed, closing disclosure, or property " +
                    "tax statement. Utility bills and leases can only be used for residency verification."
            },
        )
        if (documentOptions.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                Text(
                    text = "1. Select document type",
                    style = PantopusTextStyle.overline,
                    color = PantopusColors.appTextSecondary,
                )
                ClaimDocumentTypePicker(
                    options = documentOptions,
                    selected = selectedDocumentType,
                    onSelect = onSelectDocumentType,
                )
            }
        }
        if (documentOptions.isEmpty() || selectedDocumentType != null) {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                val heading =
                    if (documentOptions.isEmpty()) "Documents" else "2. Upload your document"
                Text(
                    // Multi-slot variants (owner: ID + ownership proof)
                    // keep the attached-count readout; the single-slot
                    // residency variant matches RN's plain heading.
                    text =
                        if (slots.size > 1) {
                            "$heading · $attached of ${slots.size} attached"
                        } else {
                            heading
                        },
                    style = PantopusTextStyle.overline,
                    color = PantopusColors.appTextSecondary,
                )
                slots.forEach { slot ->
                    UploadSlot(
                        id = slot.id,
                        label = slot.label,
                        hint = slot.hint,
                        state = slot.state,
                        required = slot.required,
                        onPick = { onPick(slot.id) },
                        onRemove = { onRemove(slot.id) },
                    )
                }
            }
        }
        submitError?.let { ErrorBanner(it) }
        EncryptionFooter()
    }
}

@Composable
private fun InfoBanner(text: String) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.primary50)
                .padding(Spacing.s3)
                .testTag("claimOwnership_infoBanner"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        verticalAlignment = Alignment.Top,
    ) {
        PantopusIconImage(
            icon = PantopusIcon.Info,
            contentDescription = null,
            size = Radii.lg,
            tint = PantopusColors.primary600,
        )
        Text(
            text = text,
            color = PantopusColors.primary700,
            fontSize = 12.5.sp,
            modifier = Modifier.weight(1f),
        )
    }
}

// MARK: - Step 3

@Composable
private fun SuccessStep(outcomeNote: String? = null) {
    // Route through the shared T3.6 Status / Waiting body so the
    // claim-submitted state shares its hero, timeline, action cards,
    // and explainer bullets with every other "submitted" surface.
    StatusWaitingBody(content = StatusWaitingContent.claimSubmitted())
    // Extra line on what happens next: who reviews the document, and what
    // the current owner sees when the Home already has one (the web's
    // `submitted` page, `?challenge=1`).
    outcomeNote?.let { note ->
        Text(
            text = note,
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextSecondary,
            modifier =
                Modifier
                    .fillMaxWidth()
                    .padding(top = Spacing.s3)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.appSurfaceMuted)
                    .padding(Spacing.s3)
                    .testTag("claimOwnershipOutcomeNote"),
        )
    }
}

// MARK: - Helpers

/** [billCheck]: the Bill check's button is "Use this photo", so its picked file doesn't point at a Submit. */
private fun ClaimSlotState.toUploadState(billCheck: Boolean = false): UploadSlotState =
    when (this) {
        ClaimSlotState.Empty -> UploadSlotState.Empty
        is ClaimSlotState.Uploading -> UploadSlotState.Uploading(file.toDisplay(), fraction)
        is ClaimSlotState.Picked ->
            UploadSlotState.Pending(file.toDisplay(), if (billCheck) "Selected." else "Selected. Submit to save for review.")
        is ClaimSlotState.Uploaded -> UploadSlotState.Pending(file.toDisplay(), "Saved pending review. No access has been granted.")
        is ClaimSlotState.Failed -> UploadSlotState.Pending(file.toDisplay(), message)
    }

private fun ClaimPickedFile.toDisplay(): UploadSlotFile =
    UploadSlotFile(
        name = filename,
        sizeLabel = formatClaimFileSize(sizeBytes),
        pageCount = null,
        kind =
            if (mimeType == "application/pdf" || filename.lowercase().endsWith(".pdf")) {
                UploadSlotFile.Kind.Pdf
            } else {
                UploadSlotFile.Kind.Image
            },
    )

/** Human-readable file size, e.g. "1.4 MB" / "820 KB". */
@Suppress("MagicNumber")
internal fun formatClaimFileSize(bytes: Long): String {
    val mb = bytes.toDouble() / 1_048_576.0
    if (mb >= 1) return "%.1f MB".format(mb)
    val kb = bytes.toDouble() / 1_024.0
    return "%.0f KB".format(kb)
}

@Composable
private fun EncryptionFooter() {
    Row(
        modifier = Modifier.fillMaxWidth().testTag("claimOwnership_encryptionFooter"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        verticalAlignment = Alignment.Top,
    ) {
        PantopusIconImage(
            icon = PantopusIcon.Lock,
            contentDescription = null,
            size = Radii.lg,
            tint = PantopusColors.appTextSecondary,
        )
        Text(
            text = ClaimUploadCopy.ENCRYPTION_FOOTER,
            color = PantopusColors.appTextSecondary,
            fontSize = 11.5.sp,
            modifier = Modifier.weight(1f),
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ErrorBanner(message: String) {
    // It stands under the documents, and Submit can be pressed from further up: it comes to where the person looks.
    val place = remember { BringIntoViewRequester() }
    LaunchedEffect(message) { place.bringIntoView() }
    Row(
        modifier =
            Modifier
                .bringIntoViewRequester(place)
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.errorBg)
                .padding(Spacing.s3)
                .testTag("claimOwnership_errorBanner")
                .semantics { contentDescription = message },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.AlertCircle,
            contentDescription = null,
            size = 18.dp,
            tint = PantopusColors.error,
        )
        Text(text = message, style = PantopusTextStyle.caption, color = PantopusColors.error)
    }
}
