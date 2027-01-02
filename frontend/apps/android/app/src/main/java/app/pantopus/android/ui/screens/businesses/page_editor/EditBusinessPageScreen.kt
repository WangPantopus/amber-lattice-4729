@file:Suppress(
    "MagicNumber",
    "LongMethod",
    "PackageNaming",
    "TooManyFunctions",
    "LongParameterList",
    "ComplexMethod",
)

package app.pantopus.android.ui.screens.businesses.page_editor

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.AddressSuggestionList
import app.pantopus.android.ui.components.ChipPicker
import app.pantopus.android.ui.components.ChipPickerOption
import app.pantopus.android.ui.components.ChipPickerStyle
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastAppearance
import app.pantopus.android.ui.components.closesKeyboardOnTapOrScroll
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.components.rememberAddressSuggestions
import app.pantopus.android.ui.components.toastDurationMillis
import app.pantopus.android.ui.screens.businesses.BusinessAccessNotice
import app.pantopus.android.ui.screens.businesses.BusinessEntityType
import app.pantopus.android.ui.screens.businesses.catalog.BusinessCatalogScreen
import app.pantopus.android.ui.screens.businesses.page_editor.components.EditBusinessBannerLogoEditor
import app.pantopus.android.ui.screens.businesses.page_editor.components.EditBusinessCompletionStrip
import app.pantopus.android.ui.screens.businesses.page_editor.components.EditBusinessHoursEditor
import app.pantopus.android.ui.screens.businesses.page_editor.components.EditBusinessIdentityStrip
import app.pantopus.android.ui.screens.businesses.page_editor.components.EditBusinessMapPreview
import app.pantopus.android.ui.screens.businesses.page_editor.components.EditBusinessServiceChipsEditor
import app.pantopus.android.ui.screens.businesses.page_editor.components.EditBusinessStickySave
import app.pantopus.android.ui.screens.businesses.page_editor.components.EditBusinessStickySaveMode
import app.pantopus.android.ui.screens.businesses.rememberSlowAccessCheck
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * P4.2 — A13.10 Edit Business Page. Top-level editor screen. The strip
 * under the top bar swaps between IdentityStrip (published) and
 * CompletionStrip (setup); the sticky save footer swaps between the
 * Discard/Save pair and the Save draft / Publish · N to go pair.
 */
@Composable
fun EditBusinessPageScreen(
    onBack: () -> Unit,
    onPreview: () -> Unit = {},
    onBusinessClosed: () -> Unit = onBack,
    /** The business's payouts, when the catalog says a service needs them to be booked online. */
    onOpenPayments: () -> Unit = {},
    viewModel: EditBusinessPageViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val toast by viewModel.toast.collectAsStateWithLifecycle()
    val showsDiscard by viewModel.showsDiscardConfirm.collectAsStateWithLifecycle()
    val uploadingMedia by viewModel.uploadingMedia.collectAsStateWithLifecycle()
    val access by viewModel.access.collectAsStateWithLifecycle()
    val showsCatalog by viewModel.showsCatalog.collectAsStateWithLifecycle()
    val isClosing by viewModel.isClosing.collectAsStateWithLifecycle()
    val closeError by viewModel.closeError.collectAsStateWithLifecycle()
    val businessClosed by viewModel.businessClosed.collectAsStateWithLifecycle()
    var showsCloseConfirm by remember { mutableStateOf(false) }
    var showsUnpublishConfirm by remember { mutableStateOf(false) }
    var leaveAfterDiscard by remember { mutableStateOf(false) }
    val hasUnsavedEdits =
        (state as? EditBusinessPageUiState.Loaded)?.content?.let { EditBusinessPageMapper.unsavedCount(it) > 0 } == true
    val requestBack = {
        if (!isClosing) {
            if (hasUnsavedEdits) {
                leaveAfterDiscard = true
                viewModel.discardRequested()
            } else {
                onBack()
            }
        }
    }
    val cancelDiscard = {
        leaveAfterDiscard = false
        viewModel.cancelDiscard()
    }
    val pickMedia = rememberBusinessMediaPicker(onPicked = viewModel::uploadMedia)
    // Current access is read on every arrival and forgotten on every departure, so it stays above the catalog's return.
    LifecycleResumeEffect(Unit) {
        viewModel.resume()
        onPauseOrDispose { viewModel.pause() }
    }
    if (showsCatalog) {
        BackHandler(onBack = viewModel::closeCatalog)
        BusinessCatalogScreen(
            onBack = viewModel::closeCatalog,
            // Hours, the address, the phone and the website are edited on this page, under the catalog.
            onFixBooking = { fix -> if (fix == "payouts") onOpenPayments() else viewModel.closeCatalog() },
        )
        return
    }

    LaunchedEffect(businessClosed) { if (businessClosed) onBusinessClosed() }
    BackHandler(enabled = isClosing || hasUnsavedEdits, onBack = requestBack)

    LaunchedEffect(toast) {
        if (toast != null) {
            delay(toastDurationMillis(toast.orEmpty(), minimumMillis = 2_000))
            viewModel.dismissToast()
        }
    }

    Box(
        modifier =
            Modifier
                .fillMaxSize()
                .background(PantopusColors.appBg)
                .testTag("editBusinessPage"),
    ) {
        when (val current = state) {
            EditBusinessPageUiState.Loading ->
                LoadingLayout(onBack = onBack)
            is EditBusinessPageUiState.Loaded ->
                EditBusinessPageLoadedFrame(
                    content = current.content,
                    onBack = requestBack,
                    onPreview = onPreview,
                    onDiscard = {
                        leaveAfterDiscard = false
                        viewModel.discardRequested()
                    },
                    onSave = viewModel::save,
                    onSaveDraft = viewModel::saveDraft,
                    onPublish = viewModel::publish,
                    onFieldChange = viewModel::update,
                    onBeginDescription = viewModel::beginDescriptionEditing,
                    onDayChange = viewModel::updateHoursDay,
                    onApplyWeekdays = viewModel::applyWeekdayHours,
                    onManageServices = viewModel::openCatalog,
                    onUnpublish =
                        if (access.canEditProfile && current.content.mode is EditBusinessPageMode.Published) {
                            { showsUnpublishConfirm = true }
                        } else {
                            null
                        },
                    onCloseBusiness =
                        if (access.canClose) {
                            {
                                viewModel.prepareClosure()
                                showsCloseConfirm = true
                            }
                        } else {
                            null
                        },
                    ownerLetter = { OwnerLetterSetting() },
                    assistantPause = { AssistantPauseSetting() },
                    uploadingMedia = uploadingMedia,
                    onPickMedia = pickMedia,
                    access = access,
                    onRetryAccess = viewModel::retryAccess,
                )
            EditBusinessPageUiState.Empty ->
                EmptyLayout(
                    onBack = onBack,
                    onRetry = viewModel::refresh,
                )
            is EditBusinessPageUiState.Error ->
                ErrorLayout(
                    onBack = onBack,
                    message = current.message,
                    onRetry = viewModel::refresh,
                )
        }

        // The notice takes the toast's place, and says more.
        toast?.takeIf { access.notice == null }?.let { message ->
            Toast(
                text = message,
                appearance =
                    ToastAppearance(
                        background = PantopusColors.appText.copy(alpha = 0.9f),
                        foreground = PantopusColors.appTextInverse,
                        textStyle = TextStyle(fontSize = 14.sp),
                    ),
                modifier =
                    Modifier
                        .align(Alignment.BottomCenter)
                        .padding(bottom = 100.dp),
            )
        }

        if (showsDiscard) {
            AlertDialog(
                onDismissRequest = cancelDiscard,
                title = { Text("Discard unsaved edits?") },
                confirmButton = {
                    TextButton(onClick = {
                        viewModel.discardConfirmed()
                        if (leaveAfterDiscard) onBack()
                        leaveAfterDiscard = false
                    }) {
                        Text("Discard", color = PantopusColors.error)
                    }
                },
                dismissButton = {
                    TextButton(onClick = cancelDiscard) { Text("Keep editing") }
                },
            )
        }
        if (showsUnpublishConfirm) {
            // The words iOS and the web use (fast business onboarding, Phase 0).
            AlertDialog(
                onDismissRequest = { showsUnpublishConfirm = false },
                title = { Text("Unpublish this page?") },
                text = { Text(UNPUBLISH_BODY) },
                confirmButton = {
                    TextButton(
                        onClick = {
                            showsUnpublishConfirm = false
                            viewModel.unpublish()
                        },
                        modifier = Modifier.testTag("editBusinessPage.unpublishConfirm"),
                    ) {
                        Text("Unpublish", color = PantopusColors.error)
                    }
                },
                dismissButton = {
                    TextButton(onClick = { showsUnpublishConfirm = false }) { Text("Cancel") }
                },
            )
        }
        if (showsCloseConfirm) {
            (state as? EditBusinessPageUiState.Loaded)?.content?.let { content ->
                CloseBusinessDialog(
                    businessName = content.name.original,
                    isClosing = isClosing,
                    error = closeError,
                    onCancel = { showsCloseConfirm = false },
                    onConfirm = viewModel::closeBusiness,
                )
            }
        }
    }
}

@Composable
private fun CloseBusinessDialog(
    businessName: String,
    isClosing: Boolean,
    error: String?,
    onCancel: () -> Unit,
    onConfirm: () -> Unit,
) {
    var confirmation by remember { mutableStateOf("") }
    AlertDialog(
        modifier = Modifier.closesKeyboardOnTapOrScroll(),
        onDismissRequest = { if (!isClosing) onCancel() },
        title = { Text("Close $businessName?") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                Text(
                    "This unpublishes the business and removes access for its entire team. " +
                        "Existing records are retained. You can't undo this in the app.",
                )
                PantopusTextField(
                    label = "Type CLOSE to confirm",
                    value = confirmation,
                    onValueChange = { confirmation = it },
                    enabled = !isClosing,
                )
                error?.let { Text(it, color = PantopusColors.error) }
            }
        },
        confirmButton = {
            TextButton(enabled = confirmation == "CLOSE" && !isClosing, onClick = onConfirm) {
                Text(if (isClosing) "Closing…" else "Close business", color = PantopusColors.error)
            }
        },
        dismissButton = {
            TextButton(enabled = !isClosing, onClick = onCancel) { Text("Cancel") }
        },
    )
}

/**
 * The loaded-state body extracted as an `internal` composable so the
 * Paparazzi snapshot test can render the two frames without standing up
 * a Hilt VM.
 */
@Composable
internal fun EditBusinessPageLoadedFrame(
    content: EditBusinessPageContent,
    onBack: () -> Unit,
    onPreview: () -> Unit,
    onDiscard: () -> Unit,
    onSave: () -> Unit,
    onSaveDraft: () -> Unit,
    onPublish: () -> Unit,
    onFieldChange: (EditBusinessPageFieldKey, String) -> Unit = { _, _ -> },
    onBeginDescription: () -> Unit = {},
    onDayChange: (String, EditBusinessPageHoursRow.State) -> Unit = { _, _ -> },
    onApplyWeekdays: () -> Unit = {},
    onManageServices: () -> Unit = {},
    onUnpublish: (() -> Unit)? = null,
    onCloseBusiness: (() -> Unit)? = null,
    uploadingMedia: EditBusinessMediaKind? = null,
    onPickMedia: (EditBusinessMediaKind) -> Unit = {},
    access: EditBusinessPageAccess = EditBusinessPageAccess.Full,
    onRetryAccess: () -> Unit = {},
    /** The owner's letter setting ([OwnerLetterSetting]); it draws nothing for anyone else. */
    ownerLetter: @Composable () -> Unit = {},
    /** The business's own pause ([AssistantPauseSetting]); it draws nothing for anyone who may not press it. */
    assistantPause: @Composable () -> Unit = {},
    modifier: Modifier = Modifier,
) {
    val isSetup = content.mode is EditBusinessPageMode.Setup
    // A check too slow to go unnoticed counts as no access: fields lock and the notice says why.
    val isSlowCheck = rememberSlowAccessCheck(access.isChecking)
    val modeFor = { allowed: Boolean ->
        when {
            !allowed || isSlowCheck -> EditBusinessFieldMode.ReadOnly
            access.isChecking -> EditBusinessFieldMode.Held
            else -> EditBusinessFieldMode.Editable
        }
    }
    val profileMode = modeFor(access.canEditProfile)
    val notice = access.notice ?: "Checking edit access…".takeIf { isSlowCheck }
    // Locked for real, not held for a quick check: the keyboard goes, and Retry access doesn't bring it back over Save.
    val focusManager = LocalFocusManager.current
    LaunchedEffect(notice != null) { if (notice != null) focusManager.clearFocus() }
    Box(modifier = modifier.fillMaxSize()) {
        Column(modifier = Modifier.fillMaxSize()) {
            EditBusinessTopBar(
                rightEnabled = !isSetup,
                onBack = onBack,
                onRight = onPreview,
            )
            when (val mode = content.mode) {
                is EditBusinessPageMode.Published ->
                    EditBusinessIdentityStrip(
                        name = content.name.current,
                        lastPublishedLabel = mode.lastPublishedLabel,
                    )
                is EditBusinessPageMode.Setup ->
                    EditBusinessCompletionStrip(
                        done = mode.done,
                        total = mode.total,
                        items = mode.items,
                    )
            }
            Column(
                modifier =
                    Modifier
                        .fillMaxSize()
                        .verticalScroll(rememberScrollState())
                        .padding(bottom = 100.dp),
                verticalArrangement = Arrangement.spacedBy(Spacing.s5),
            ) {
                EditBusinessBannerLogoEditor(
                    banner = content.banner,
                    logo = content.logo,
                    modifier = Modifier.padding(horizontal = Spacing.s4).padding(top = Spacing.s4),
                    uploading = uploadingMedia,
                    onPick = onPickMedia.takeUnless { profileMode == EditBusinessFieldMode.ReadOnly },
                )
                NameAndTaglineSection(content = content, mode = profileMode, onFieldChange = onFieldChange)
                BusinessTypeSection(content = content, mode = profileMode, onFieldChange = onFieldChange)
                DescriptionSection(
                    content = content,
                    mode = profileMode,
                    onFieldChange = onFieldChange,
                    onBeginDescription = onBeginDescription,
                )
                HoursSection(
                    content = content,
                    mode = modeFor(access.canEditHours),
                    onDayChange = onDayChange,
                    onApplyWeekdays = onApplyWeekdays,
                )
                ServicesSection(content = content, canManage = access.canManageCatalog && !isSlowCheck, onManage = onManageServices)
                // No gallery backend yet: the Gallery section only held add tiles
                // that did nothing, so it stays hidden until one exists (as on iOS).
                ContactSection(content = content, mode = profileMode, onFieldChange = onFieldChange)
                LocationSection(content = content, mode = modeFor(access.canEditLocation), onFieldChange = onFieldChange)
                onUnpublish?.let { unpublish ->
                    SectionWrapper(overline = "Your page is public") {
                        Text(
                            text = UNPUBLISH_BODY,
                            style = TextStyle(fontSize = 13.sp),
                            color = PantopusColors.appTextSecondary,
                        )
                        TextButton(onClick = unpublish, modifier = Modifier.testTag("editBusinessPage.unpublish")) {
                            Text("Unpublish", color = PantopusColors.error)
                        }
                    }
                }
                ownerLetter()
                assistantPause()
                onCloseBusiness?.let { close ->
                    TextButton(onClick = close, modifier = Modifier.padding(horizontal = Spacing.s4)) {
                        Text("Close business", color = PantopusColors.error)
                    }
                }
                Spacer(modifier = Modifier.height(40.dp))
            }
        }
        Column(modifier = Modifier.align(Alignment.BottomCenter)) {
            notice?.let {
                BusinessAccessNotice(
                    message = it,
                    canRetry = !access.isChecking,
                    onRetry = onRetryAccess,
                    testTag = "editBusinessPage.accessNotice",
                )
            }
            EditBusinessStickySave(
                mode = stickyMode(content),
                onDiscard = onDiscard,
                onSave = onSave,
                onSaveDraft = onSaveDraft,
                onPublish = onPublish,
                canSave = access.canEditAnything && !isSlowCheck,
                canPublish = access.canEditProfile && !isSlowCheck,
            )
        }
    }
}

/**
 * Photo-picker launcher for the banner and logo. Reads the bytes off the
 * main thread and hands them to [onPicked] with the target and MIME type.
 */
@Composable
private fun rememberBusinessMediaPicker(onPicked: (EditBusinessMediaKind, ByteArray, String) -> Unit): (EditBusinessMediaKind) -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var pending by remember { mutableStateOf<EditBusinessMediaKind?>(null) }
    val launcher =
        rememberLauncherForActivityResult(
            contract = ActivityResultContracts.PickVisualMedia(),
        ) { uri: Uri? ->
            val kind = pending ?: return@rememberLauncherForActivityResult
            pending = null
            if (uri == null) return@rememberLauncherForActivityResult
            val mimeType = context.contentResolver.getType(uri) ?: "image/jpeg"
            scope.launch {
                val bytes =
                    withContext(Dispatchers.IO) {
                        runCatching {
                            context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
                        }.getOrNull()
                    } ?: return@launch
                onPicked(kind, bytes, mimeType)
            }
        }
    return { kind ->
        pending = kind
        launcher.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
    }
}

private fun stickyMode(content: EditBusinessPageContent): EditBusinessStickySaveMode =
    when (val mode = content.mode) {
        is EditBusinessPageMode.Published -> EditBusinessStickySaveMode.Dirty(count = mode.unsavedCount)
        is EditBusinessPageMode.Setup -> EditBusinessStickySaveMode.Setup(remaining = content.missingPublishRequirements)
    }

@Composable
private fun EditBusinessTopBar(
    rightEnabled: Boolean,
    onBack: () -> Unit,
    onRight: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(44.dp)
                .background(PantopusColors.appSurface),
    ) {
        Text(
            text = "Edit business page",
            style = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.SemiBold),
            color = PantopusColors.appText,
            modifier =
                Modifier
                    .align(Alignment.Center)
                    .semantics { heading() },
        )
        Box(
            modifier =
                Modifier
                    .align(Alignment.CenterStart)
                    .size(44.dp)
                    .clickable(onClick = onBack)
                    .testTag("editBusinessPage.back"),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.ChevronLeft,
                contentDescription = "Back",
                size = 22.dp,
                tint = PantopusColors.appText,
            )
        }
        Box(
            modifier =
                Modifier
                    .align(Alignment.CenterEnd)
                    .padding(end = Spacing.s2)
                    .heightIn(min = 44.dp)
                    .clickable(enabled = rightEnabled, onClick = onRight)
                    .padding(horizontal = Spacing.s3)
                    .testTag("editBusinessPage.preview")
                    .semantics {
                        contentDescription =
                            if (rightEnabled) "Preview public page" else "Preview (unavailable)"
                    },
            contentAlignment = Alignment.CenterEnd,
        ) {
            Text(
                text = "Preview",
                style = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.SemiBold),
                color = if (rightEnabled) PantopusColors.business else PantopusColors.appTextMuted,
                modifier = Modifier.wrapContentSize().padding(vertical = 12.dp),
            )
        }
        HorizontalDivider(
            color = PantopusColors.appBorderSubtle,
            thickness = 1.dp,
            modifier = Modifier.align(Alignment.BottomCenter),
        )
    }
}

// MARK: - Sections

@Composable
private fun SectionWrapper(
    overline: String,
    content: @Composable () -> Unit,
) {
    Column(
        modifier = Modifier.padding(horizontal = Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            text = overline.uppercase(),
            style =
                TextStyle(
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    letterSpacing = 0.6.sp,
                ),
            color = PantopusColors.appTextSecondary,
            modifier = Modifier.semantics { heading() },
        )
        content()
    }
}

@Composable
private fun NameAndTaglineSection(
    content: EditBusinessPageContent,
    mode: EditBusinessFieldMode,
    onFieldChange: (EditBusinessPageFieldKey, String) -> Unit,
) {
    SectionWrapper(overline = "Business name & tagline") {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            BizField(
                label = "Name",
                required = true,
                field = content.name,
                state = BizFieldState.Valid,
                mode = mode,
                onValueChange = { onFieldChange(EditBusinessPageFieldKey.Name, it) },
            )
            BizField(
                label = "Tagline",
                hint = "Shows in search and on map pins",
                field = content.tagline,
                mode = mode,
                onValueChange = { onFieldChange(EditBusinessPageFieldKey.Tagline, it) },
            )
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                Box(modifier = Modifier.weight(1f)) {
                    BizField(
                        label = "Category",
                        required = content.categoryRequired,
                        field = content.category,
                        trailing = BizFieldTrailing.Chevron,
                        mode = mode,
                        onValueChange = { onFieldChange(EditBusinessPageFieldKey.Category, it) },
                    )
                }
                Box(modifier = Modifier.width(110.dp)) {
                    BizField(
                        label = "Price",
                        field = content.price,
                        mode = mode,
                        onValueChange = { onFieldChange(EditBusinessPageFieldKey.Price, it) },
                    )
                }
            }
        }
    }
}

private const val UNPUBLISH_BODY = "Your page goes offline right away. People can't find or view it until you publish it again."

/**
 * The legal kind of business (`business_type`), the eight the server takes,
 * named as on the web. Saved with the rest of the page.
 */
@Composable
private fun BusinessTypeSection(
    content: EditBusinessPageContent,
    mode: EditBusinessFieldMode,
    onFieldChange: (EditBusinessPageFieldKey, String) -> Unit,
) {
    val picked = BusinessEntityType.from(content.entityType.current)
    SectionWrapper(overline = "Business type") {
        if (mode == EditBusinessFieldMode.ReadOnly) {
            Text(
                text = picked?.label ?: "Not set",
                style = TextStyle(fontSize = 14.sp),
                color = PantopusColors.appText,
            )
        } else {
            ChipPicker(
                options = BusinessEntityType.entries.map { ChipPickerOption(id = it.wire, label = it.label) },
                selectedId = picked?.wire,
                onSelectionChange = { id ->
                    if (id != null && mode == EditBusinessFieldMode.Editable) {
                        onFieldChange(EditBusinessPageFieldKey.EntityType, id)
                    }
                },
                style = ChipPickerStyle.Tinted,
                testTag = "editBusinessPage.businessType",
            )
        }
        picked?.let {
            Text(
                text = it.detail,
                style = TextStyle(fontSize = 12.sp),
                color = PantopusColors.appTextSecondary,
            )
        }
    }
}

@Composable
private fun DescriptionSection(
    content: EditBusinessPageContent,
    mode: EditBusinessFieldMode,
    onFieldChange: (EditBusinessPageFieldKey, String) -> Unit,
    onBeginDescription: () -> Unit,
) {
    SectionWrapper(overline = "Description") {
        when (val desc = content.description) {
            is EditBusinessPageDescriptionState.Field -> {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    BizLabel(label = "About", dirty = desc.field.isDirty, hint = "Markdown supported")
                    BizTextarea(
                        field = desc.field,
                        charLimit = desc.charLimit,
                        mode = mode,
                        onValueChange = { onFieldChange(EditBusinessPageFieldKey.Description, it) },
                    )
                }
            }
            is EditBusinessPageDescriptionState.Prompt ->
                if (mode == EditBusinessFieldMode.ReadOnly) {
                    Text(
                        text = "No description yet.",
                        style = TextStyle(fontSize = 13.sp),
                        color = PantopusColors.appTextSecondary,
                    )
                } else {
                    PromptBlock(prompt = desc.prompt, onTap = onBeginDescription)
                }
        }
    }
}

@Composable
private fun HoursSection(
    content: EditBusinessPageContent,
    mode: EditBusinessFieldMode,
    onDayChange: (String, EditBusinessPageHoursRow.State) -> Unit,
    onApplyWeekdays: () -> Unit,
) {
    SectionWrapper(overline = "Hours") {
        EditBusinessHoursEditor(state = content.hours, onDayChange = onDayChange, onApplyWeekdays = onApplyWeekdays, mode = mode)
    }
}

@Composable
private fun ServicesSection(
    content: EditBusinessPageContent,
    canManage: Boolean,
    onManage: () -> Unit,
) {
    // Nothing to show and nothing this person can do about it.
    if (!canManage && content.services is EditBusinessPageServicesState.Prompt) return
    SectionWrapper(overline = "Services") {
        when (val svc = content.services) {
            is EditBusinessPageServicesState.Chips -> {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    BizLabel(label = "What you offer")
                    EditBusinessServiceChipsEditor(
                        chips = svc.chips,
                        modifier = if (canManage) Modifier.clickable(onClick = onManage) else Modifier,
                        canManage = canManage,
                    )
                }
            }
            is EditBusinessPageServicesState.Prompt -> PromptBlock(prompt = svc.prompt, onTap = onManage)
        }
    }
}

@Composable
private fun ContactSection(
    content: EditBusinessPageContent,
    mode: EditBusinessFieldMode,
    onFieldChange: (EditBusinessPageFieldKey, String) -> Unit,
) {
    SectionWrapper(overline = "Contact") {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            BizField(
                label = "Phone",
                field = content.phone,
                leading = "+1",
                state = BizFieldState.Valid,
                mode = mode,
                onValueChange = { onFieldChange(EditBusinessPageFieldKey.Phone, it) },
            )
            BizField(
                label = "Email",
                field = content.email,
                state = BizFieldState.Valid,
                mode = mode,
                onValueChange = { onFieldChange(EditBusinessPageFieldKey.Email, it) },
            )
            BizField(
                label = "Website",
                field = content.website,
                leading = "https://",
                mode = mode,
                onValueChange = { onFieldChange(EditBusinessPageFieldKey.Website, it) },
            )
            content.bookingLink?.let { booking ->
                BizField(
                    label = "Booking link",
                    hint = "Public on profile",
                    field = booking,
                    leading = "https://",
                    mode = mode,
                    onValueChange = { onFieldChange(EditBusinessPageFieldKey.BookingLink, it) },
                )
            }
        }
    }
}

@Composable
private fun LocationSection(
    content: EditBusinessPageContent,
    mode: EditBusinessFieldMode,
    onFieldChange: (EditBusinessPageFieldKey, String) -> Unit,
) {
    val addressSuggestions = rememberAddressSuggestions()
    SectionWrapper(overline = "Location") {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            BizField(
                label = "Address",
                required = true,
                field = content.location.address,
                state =
                    content.location.error?.let { BizFieldState.Error(it) }
                        ?: BizFieldState.Valid,
                trailing = BizFieldTrailing.MapPin,
                mode = mode,
                testTag = "editBusinessPage.field.address",
                onValueChange = {
                    onFieldChange(EditBusinessPageFieldKey.Address, it)
                    addressSuggestions?.onTextChanged(it)
                },
            )
            AddressSuggestionList(addressSuggestions, testTagPrefix = "editBusinessPage.addressSuggestion") { picked ->
                picked.address?.takeIf { it.isNotBlank() }?.let { street ->
                    onFieldChange(EditBusinessPageFieldKey.Address, street)
                    // A suite belongs to its building; one the owner typed stays.
                    val suite = content.location.suite
                    if (!suite.isDirty && suite.current.isNotEmpty() && !sameStreet(street, content.location.address.original)) {
                        onFieldChange(EditBusinessPageFieldKey.Suite, "")
                    }
                }
                picked.city?.takeIf { it.isNotBlank() }?.let { onFieldChange(EditBusinessPageFieldKey.City, it) }
                picked.state?.takeIf { it.isNotBlank() }?.let { onFieldChange(EditBusinessPageFieldKey.State, it) }
                picked.zipcode?.takeIf { it.isNotBlank() }?.let { onFieldChange(EditBusinessPageFieldKey.Zip, it) }
            }
            BizField(
                label = "Suite / unit",
                hint = "Optional",
                field = content.location.suite,
                mode = mode,
                testTag = "editBusinessPage.field.suite",
                onValueChange = { onFieldChange(EditBusinessPageFieldKey.Suite, it) },
            )
            BizField(
                label = "City",
                required = true,
                field = content.location.city,
                state = BizFieldState.Valid,
                mode = mode,
                testTag = "editBusinessPage.field.city",
                onValueChange = { onFieldChange(EditBusinessPageFieldKey.City, it) },
            )
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                Box(modifier = Modifier.weight(1f)) {
                    BizField(
                        label = "State",
                        field = content.location.state,
                        mode = mode,
                        testTag = "editBusinessPage.field.state",
                        onValueChange = { onFieldChange(EditBusinessPageFieldKey.State, it) },
                    )
                }
                Box(modifier = Modifier.width(110.dp)) {
                    BizField(
                        label = "ZIP code",
                        field = content.location.zip,
                        keyboardType = KeyboardType.Number,
                        mode = mode,
                        testTag = "editBusinessPage.field.zip",
                        onValueChange = { onFieldChange(EditBusinessPageFieldKey.Zip, it) },
                    )
                }
            }
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                BizLabel(label = "Map", hint = "Drag the pin to refine".takeUnless { mode == EditBusinessFieldMode.ReadOnly })
                EditBusinessMapPreview(
                    verified = content.location.mapVerified,
                    pinDirty = content.location.pinDirty,
                )
            }
        }
    }
}

/** "805 Broadway St." and "805  broadway st" are the same street line. */
private fun sameStreet(
    lhs: String,
    rhs: String,
): Boolean {
    fun folded(value: String) = value.lowercase().split(Regex("[\\s.,]+")).filter { it.isNotEmpty() }.joinToString(" ")
    return folded(lhs) == folded(rhs)
}

// MARK: - BizLabel + BizField

@Composable
private fun BizLabel(
    label: String,
    required: Boolean = false,
    dirty: Boolean = false,
    hint: String? = null,
) {
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                text = label,
                style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.SemiBold),
                color = PantopusColors.appTextStrong,
            )
            if (required) {
                Text(
                    text = "*",
                    style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.SemiBold),
                    color = PantopusColors.error,
                )
            }
            if (dirty) {
                Spacer(modifier = Modifier.width(4.dp))
                Box(
                    modifier =
                        Modifier
                            .size(6.dp)
                            .clip(RoundedCornerShape(Radii.pill))
                            .background(PantopusColors.warning),
                )
            }
        }
        Spacer(modifier = Modifier.weight(1f))
        if (hint != null) {
            Text(
                text = hint,
                style = TextStyle(fontSize = 10.5.sp, fontStyle = FontStyle.Italic),
                color = PantopusColors.appTextMuted,
            )
        }
    }
}

private enum class BizFieldTrailing { None, Chevron, MapPin }

private sealed interface BizFieldState {
    data object Default : BizFieldState

    data object Valid : BizFieldState

    data class Error(val message: String) : BizFieldState
}

@Composable
private fun BizField(
    label: String,
    field: EditBusinessPageField,
    required: Boolean = false,
    hint: String? = null,
    state: BizFieldState = BizFieldState.Default,
    leading: String? = null,
    trailing: BizFieldTrailing = BizFieldTrailing.None,
    keyboardType: KeyboardType = KeyboardType.Text,
    mode: EditBusinessFieldMode = EditBusinessFieldMode.Editable,
    testTag: String? = null,
    onValueChange: ((String) -> Unit)? = null,
) {
    val isReadOnly = mode == EditBusinessFieldMode.ReadOnly
    // A field this person can't change isn't "valid" or a picker, only a value.
    val shownState = if (isReadOnly && state == BizFieldState.Valid) BizFieldState.Default else state
    val borderColor =
        when (shownState) {
            BizFieldState.Valid -> PantopusColors.success
            is BizFieldState.Error -> PantopusColors.error
            BizFieldState.Default -> PantopusColors.appBorder
        }
    val a11y =
        buildString {
            append(label)
            if (required) append(", required")
            if (field.current.isNotEmpty()) append(", value: ${field.current}")
            if (field.isDirty) append(", unsaved")
            if (isReadOnly) append(", read only")
            if (shownState is BizFieldState.Error) append(", error: ${shownState.message}")
        }
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .then(if (testTag != null) Modifier.testTag(testTag) else Modifier)
                .semantics { contentDescription = a11y },
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        BizLabel(label = label, required = required, dirty = field.isDirty, hint = hint)
        Row(
            modifier =
                Modifier
                    .keepsKeyboard()
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Radii.md))
                    .background(if (isReadOnly) PantopusColors.appSurfaceSunken else PantopusColors.appSurface)
                    .border(width = 1.dp, color = borderColor, shape = RoundedCornerShape(Radii.md))
                    .heightIn(min = 44.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (leading != null) {
                Text(
                    text = leading,
                    style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
                    color = PantopusColors.appTextSecondary,
                    modifier = Modifier.padding(start = 10.dp),
                )
            }
            BasicTextField(
                value = field.current,
                onValueChange = { onValueChange?.invoke(it) },
                enabled = onValueChange != null,
                // Read-only, not disabled: a field held for a quick check keeps its focus and keyboard.
                readOnly = mode != EditBusinessFieldMode.Editable,
                keyboardOptions = KeyboardOptions(keyboardType = keyboardType),
                textStyle =
                    TextStyle(fontSize = 14.sp, color = if (isReadOnly) PantopusColors.appTextSecondary else PantopusColors.appText),
                cursorBrush = SolidColor(PantopusColors.business),
                decorationBox = { inner ->
                    if (field.current.isEmpty()) {
                        Text(
                            text = field.placeholder,
                            style = TextStyle(fontSize = 14.sp),
                            color = PantopusColors.appTextMuted,
                        )
                    }
                    inner()
                },
                modifier =
                    Modifier
                        .weight(1f)
                        .padding(
                            start = if (leading == null) Spacing.s3 else 6.dp,
                            top = 11.dp,
                            bottom = 11.dp,
                        ),
            )
            TrailingIcon(state = shownState, trailing = if (isReadOnly) BizFieldTrailing.None else trailing)
        }
        if (shownState is BizFieldState.Error) {
            Text(
                text = shownState.message,
                style = TextStyle(fontSize = 11.sp),
                color = PantopusColors.error,
            )
        }
    }
}

@Composable
private fun TrailingIcon(
    state: BizFieldState,
    trailing: BizFieldTrailing,
) {
    when {
        state is BizFieldState.Valid ->
            PantopusIconImage(
                icon = PantopusIcon.Check,
                contentDescription = null,
                size = 16.dp,
                tint = PantopusColors.success,
                modifier = Modifier.padding(end = Spacing.s3),
            )
        state is BizFieldState.Error ->
            PantopusIconImage(
                icon = PantopusIcon.AlertCircle,
                contentDescription = null,
                size = 16.dp,
                tint = PantopusColors.error,
                modifier = Modifier.padding(end = Spacing.s3),
            )
        trailing == BizFieldTrailing.Chevron ->
            PantopusIconImage(
                icon = PantopusIcon.ChevronDown,
                contentDescription = null,
                size = 14.dp,
                tint = PantopusColors.appTextSecondary,
                modifier = Modifier.padding(end = Spacing.s3),
            )
        trailing == BizFieldTrailing.MapPin ->
            PantopusIconImage(
                icon = PantopusIcon.MapPin,
                contentDescription = null,
                size = 14.dp,
                tint = PantopusColors.appTextSecondary,
                modifier = Modifier.padding(end = Spacing.s3),
            )
        else -> Unit
    }
}

@Composable
private fun BizTextarea(
    field: EditBusinessPageField,
    charLimit: Int,
    mode: EditBusinessFieldMode,
    onValueChange: (String) -> Unit,
) {
    val isReadOnly = mode == EditBusinessFieldMode.ReadOnly
    Box(
        modifier =
            Modifier
                .keepsKeyboard()
                .fillMaxWidth()
                .heightIn(min = 124.dp)
                .clip(RoundedCornerShape(Radii.md))
                .background(if (isReadOnly) PantopusColors.appSurfaceSunken else PantopusColors.appSurface)
                .border(width = 1.dp, color = PantopusColors.appBorder, shape = RoundedCornerShape(Radii.md))
                .padding(12.dp)
                .semantics {
                    contentDescription =
                        "Description, ${field.current.length} of $charLimit characters"
                },
    ) {
        BasicTextField(
            value = field.current,
            onValueChange = onValueChange,
            readOnly = mode != EditBusinessFieldMode.Editable,
            textStyle =
                TextStyle(fontSize = 13.sp, color = if (isReadOnly) PantopusColors.appTextSecondary else PantopusColors.appText),
            cursorBrush = SolidColor(PantopusColors.business),
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 72.dp)
                    .align(Alignment.TopStart)
                    .padding(bottom = 20.dp),
        )
        Text(
            text = "${field.current.length} / $charLimit",
            style = TextStyle(fontSize = 11.sp, fontFamily = FontFamily.Monospace),
            color = PantopusColors.appTextMuted,
            modifier = Modifier.align(Alignment.BottomEnd),
        )
    }
}

@Composable
private fun PromptBlock(
    prompt: EditBusinessPagePrompt,
    onTap: (() -> Unit)? = null,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.appSurface)
                .border(
                    width = 1.5.dp,
                    color = PantopusColors.appBorderStrong,
                    shape = RoundedCornerShape(Radii.md),
                )
                .then(if (onTap != null) Modifier.clickable(onClick = onTap) else Modifier)
                .padding(14.dp)
                .semantics {
                    contentDescription = "${prompt.title}. ${prompt.subtitle}"
                },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(
            modifier =
                Modifier
                    .size(36.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.businessBg),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = if (prompt.iconKey == "sparkles") PantopusIcon.Sparkles else PantopusIcon.FileText,
                contentDescription = null,
                size = 18.dp,
                tint = PantopusColors.business,
            )
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = prompt.title,
                style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
                color = PantopusColors.appText,
            )
            Text(
                text = prompt.subtitle,
                style = TextStyle(fontSize = 11.5.sp),
                color = PantopusColors.appTextSecondary,
            )
        }
        Box(
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.sm))
                    .background(PantopusColors.business)
                    .padding(horizontal = 12.dp, vertical = 7.dp),
        ) {
            Text(
                text = prompt.ctaLabel,
                style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.SemiBold),
                color = PantopusColors.appTextInverse,
            )
        }
    }
}

// MARK: - Loading / Error states

@Composable
private fun LoadingLayout(onBack: () -> Unit) {
    Column(modifier = Modifier.fillMaxSize().testTag("editBusinessPage.loading")) {
        EditBusinessTopBar(rightEnabled = false, onBack = onBack, onRight = {})
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = PantopusColors.business)
        }
    }
}

@Composable
private fun EmptyLayout(
    onBack: () -> Unit,
    onRetry: () -> Unit,
) {
    Column(modifier = Modifier.fillMaxSize().testTag("editBusinessPage.empty")) {
        EditBusinessTopBar(rightEnabled = false, onBack = onBack, onRight = {})
        EmptyState(
            icon = PantopusIcon.Building2,
            headline = "Business not found",
            subcopy = "This business page isn't available to edit.",
            ctaTitle = "Try again",
            onCta = onRetry,
            modifier = Modifier.fillMaxSize(),
        )
    }
}

@Composable
private fun ErrorLayout(
    onBack: () -> Unit,
    message: String,
    onRetry: () -> Unit,
) {
    Column(modifier = Modifier.fillMaxSize().testTag("editBusinessPage.error")) {
        EditBusinessTopBar(rightEnabled = false, onBack = onBack, onRight = {})
        EmptyState(
            icon = PantopusIcon.AlertCircle,
            headline = "Couldn't load editor",
            subcopy = message,
            ctaTitle = "Try again",
            onCta = onRetry,
            modifier = Modifier.fillMaxSize(),
        )
    }
}
