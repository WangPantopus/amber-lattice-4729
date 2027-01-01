@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "TooManyFunctions")

package app.pantopus.android.ui.screens.compose.pulse

import android.Manifest
import android.app.DatePickerDialog
import android.content.ContentResolver
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.analytics.Analytics
import app.pantopus.android.data.analytics.AnalyticsEvent
import app.pantopus.android.data.api.models.pennames.PenNameDto
import app.pantopus.android.data.api.models.posts.EarlierPostDto
import app.pantopus.android.data.location.HeightReading
import app.pantopus.android.data.posts.PostCameraPhotos
import app.pantopus.android.ui.components.AddressSuggestionList
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.FutureDateTimePickerDialogs
import app.pantopus.android.ui.components.PantopusFieldState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.components.oneLine
import app.pantopus.android.ui.components.rememberAddressSuggestions
import app.pantopus.android.ui.screens.compose.placepicker.MediaCaptureLocation
import app.pantopus.android.ui.screens.compose.placepicker.MediaHeightExtractor
import app.pantopus.android.ui.screens.compose.placepicker.MediaLocationExtractor
import app.pantopus.android.ui.screens.compose.placepicker.PlacePickerSheet
import app.pantopus.android.ui.screens.compose.placepicker.PostPlaceTag
import app.pantopus.android.ui.screens.feed.pulse.PulseQuotedCard
import app.pantopus.android.ui.screens.feed.pulse.PulseQuotedPostCard
import app.pantopus.android.ui.screens.pennames.PenNameChoiceViewModel
import app.pantopus.android.ui.screens.pennames.PenNameCopy
import app.pantopus.android.ui.screens.pennames.PenNamePostAsRow
import app.pantopus.android.ui.screens.pennames.PenNamePostAsUi
import app.pantopus.android.ui.screens.pennames.PenNamePostBar
import app.pantopus.android.ui.screens.pennames.PenNamePostingAsBanner
import app.pantopus.android.ui.screens.pennames.PenNameSetupSheet
import app.pantopus.android.ui.screens.pennames.PenNameVoice
import app.pantopus.android.ui.screens.shared.form.FormFieldGroup
import app.pantopus.android.ui.screens.shared.form.FormFieldState
import app.pantopus.android.ui.screens.shared.form.FormShell
import app.pantopus.android.ui.sky.SkyWords
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.time.LocalDate
import java.time.LocalDateTime
import java.util.UUID

/** Posted: away from the composer, after long enough to read its "Posted". Made from the new Pulse there is none: Pulse says it. */
@Composable
private fun LeavesOncePosted(
    viewModel: PulseComposeViewModel,
    onLeave: (postId: String?) -> Unit,
) {
    val shouldDismiss by viewModel.shouldDismiss.collectAsStateWithLifecycle()
    LaunchedEffect(shouldDismiss) {
        if (!shouldDismiss) return@LaunchedEffect
        val postId = (viewModel.state.value as? PulseComposeUiState.Success)?.postId
        if (viewModel.toast.value != null) delay(700)
        viewModel.acknowledgeDismiss()
        onLeave(postId)
    }
}

/**
 * P2.1 — Pulse compose form. Five intent variants (Ask / Recommend /
 * Event / Lost & Found / Announce). Mirrors the iOS `PulseComposeView`
 * 1:1: same fields, same validators, same identity + visibility chips,
 * same close-confirm via [FormShell].
 */
@Composable
@Suppress("LongParameterList") // The flow's context (target, purpose, business author) and its ways out.
fun PulseComposeScreen(
    onBack: () -> Unit,
    viewModel: PulseComposeViewModel = hiltViewModel(),
    onPosted: (String?) -> Unit = {},
    flowTarget: PulsePostingTarget? = null,
    flowPurpose: PulseComposePurpose? = null,
    /**
     * C2 — when non-null the create submit posts to
     * `POST /api/businesses/:businessId/posts` so the row is authored by the
     * business. Used by the Business owner dashboard's compose FAB.
     */
    businessAuthorId: String? = null,
    /** "Before you ask": opens an earlier post; the composer keeps the draft underneath. */
    onOpenPost: (String) -> Unit = {},
    /** "Repost with your words": "Change" beside "Posting to …" goes back to the audience step; null hides it. */
    onChangeTarget: (() -> Unit)? = null,
    /** The kind by the new Pulse's name for it; false keeps the older Pulse's. */
    newNames: Boolean = false,
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val activeIntent by viewModel.activeIntent.collectAsStateWithLifecycle()
    val identity by viewModel.identity.collectAsStateWithLifecycle()
    val visibility by viewModel.visibility.collectAsStateWithLifecycle()
    val lostFoundKind by viewModel.lostFoundKind.collectAsStateWithLifecycle()
    val lostFoundContactPref by viewModel.lostFoundContactPref.collectAsStateWithLifecycle()
    val dealExpiresAt by viewModel.dealExpiresAt.collectAsStateWithLifecycle()
    val eligibilityWarning by viewModel.eligibilityWarning.collectAsStateWithLifecycle()
    val skyArea by viewModel.skyArea.collectAsStateWithLifecycle()
    val eligibilityBasis by viewModel.eligibilityBasis.collectAsStateWithLifecycle()
    val precheckNudge by viewModel.precheckNudge.collectAsStateWithLifecycle()
    val precheckCooldown by viewModel.precheckCooldown.collectAsStateWithLifecycle()
    val isVisitorPost by viewModel.isVisitorPost.collectAsStateWithLifecycle()
    val announceAudience by viewModel.announceAudience.collectAsStateWithLifecycle()
    val safetyAlertKind by viewModel.safetyAlertKind.collectAsStateWithLifecycle()
    val askCategory by viewModel.askCategory.collectAsStateWithLifecycle()
    val recommendRating by viewModel.recommendRating.collectAsStateWithLifecycle()
    val fields by viewModel.fields.collectAsStateWithLifecycle()
    val photos by viewModel.photos.collectAsStateWithLifecycle()
    val toast by viewModel.toast.collectAsStateWithLifecycle()
    val prefillState by viewModel.prefillState.collectAsStateWithLifecycle()
    val selectedPlaceTag by viewModel.selectedPlaceTag.collectAsStateWithLifecycle()
    val earlierAnswers by viewModel.earlierAnswers.collectAsStateWithLifecycle()
    val postCheckFindings by viewModel.postCheckFindings.collectAsStateWithLifecycle()
    val assist by viewModel.assist.collectAsStateWithLifecycle()
    val canUndoSuggestion by viewModel.canUndoSuggestion.collectAsStateWithLifecycle()
    val aiPostConfirmation by viewModel.aiPostConfirmation.collectAsStateWithLifecycle()
    val quotedPost by viewModel.quotedPost.collectAsStateWithLifecycle()
    var showPlacePicker by remember { mutableStateOf(false) }
    // Made-up names: "Post as" for a new post to a place nearby, and the name screen the first time.
    val penName by viewModel.penName.collectAsStateWithLifecycle()
    val penNameNeeded by viewModel.penNameNeeded.collectAsStateWithLifecycle()
    val penNameRefusal by viewModel.penNameRefusal.collectAsStateWithLifecycle()
    val penNameChoice: PenNameChoiceViewModel = hiltViewModel(key = "composePenName")
    val postAsRow by penNameChoice.postAs.collectAsStateWithLifecycle()
    val postAs = postAsRow?.takeIf { viewModel.offersPostAs }

    LaunchedEffect(flowTarget, flowPurpose) {
        if (flowTarget != null) {
            viewModel.applyFlowContext(flowTarget, flowPurpose)
        }
    }

    LaunchedEffect(businessAuthorId) {
        if (businessAuthorId != null) {
            viewModel.applyBusinessAuthor(businessAuthorId)
        }
    }

    // The new Pulse's Post opens on the words: who sees it, its kind and the place are choices beside them.
    val short = rememberPulseShortPost(viewModel, visibility, selectedPlaceTag?.name)
    PlaceCheckEffect(viewModel, selectedPlaceTag, photos, visibility)
    PenNameChoiceEffect(viewModel, penNameChoice, flowTarget ?: short?.post?.target, activeIntent, postAs, penNameNeeded)

    LaunchedEffect(Unit) {
        Analytics.track(AnalyticsEvent.ScreenPulseComposeViewed(intent = activeIntent.key))
        if (viewModel.isEditing && prefillState is PulseComposePrefillState.Loading) {
            viewModel.loadForEdit()
        }
    }

    LaunchedEffect(toast) {
        if (toast != null) {
            delay(2_000)
            viewModel.dismissToast()
        }
    }

    LeavesOncePosted(viewModel) { postId ->
        viewModel.dropUnsent()
        onPosted(postId)
        onBack()
    }

    var isLoadingMedia by remember { mutableStateOf(false) }
    val media = rememberPulseComposeMedia(viewModel, photoCount = photos.size, onLoading = { isLoadingMedia = it })

    Box(
        modifier =
            Modifier
                .fillMaxSize()
                .background(PantopusColors.appBg)
                .testTag("composePulseShell"),
    ) {
        // `isValid`/`isDirty` are plain VM getters, not Compose state. Read
        // every collected form input here in the outer scope so this
        // composable recomposes when any of them changes — otherwise the
        // gating would stay frozen at its initial (empty-form) value and the
        // Post action could never enable. `state` covers isSubmitting.
        @Suppress("UNUSED_EXPRESSION")
        run {
            fields
            photos
            identity
            visibility
            lostFoundKind
            lostFoundContactPref
            announceAudience
            safetyAlertKind
            askCategory
            recommendRating
            activeIntent
            dealExpiresAt
            selectedPlaceTag
            state
            assist
            penName
        }
        val canCommit = viewModel.isValid && !isLoadingMedia && !viewModel.isSuggesting
        FormShell(
            title = viewModel.displayTitle,
            rightActionLabel = viewModel.ctaLabel,
            isValid = canCommit,
            isDirty = viewModel.isDirty,
            isSaving = viewModel.isSubmitting,
            onClose = {
                viewModel.dropUnsent()
                onBack()
            },
            onCommit = viewModel::submit,
            // While "Post as" shows, the button names the one the post will carry ("Post as Night Gardener").
            // The short Post goes out under the person's own name: the made-up one is in the whole form.
            stickyBottom = postAsBar(postAs.takeUnless { short?.post?.isShort == true }, viewModel, canCommit, penNameRefusal),
        ) {
            when (val prefill = prefillState) {
                PulseComposePrefillState.Loading -> PulseComposePrefillSkeleton()
                is PulseComposePrefillState.Error ->
                    PulseComposePrefillErrorView(
                        message = prefill.message,
                        onRetry = { viewModel.loadForEdit() },
                    )
                PulseComposePrefillState.Ready ->
                    PulseComposeBody(
                        state =
                            PulseComposeContentState(
                                activeIntent = activeIntent,
                                identity = identity,
                                visibility = visibility,
                                lostFoundKind = lostFoundKind,
                                lostFoundContactPref = lostFoundContactPref,
                                dealExpiresAt = dealExpiresAt,
                                eligibilityWarning = eligibilityWarning,
                                isPhotoPlaced = eligibilityBasis == "photo",
                                skyArea = skyArea,
                                skyPinnedAt = viewModel.skyPinnedAt(),
                                precheckNudge = precheckNudge,
                                precheckCooldown = precheckCooldown,
                                isVisitorPost = isVisitorPost,
                                announceAudience = announceAudience,
                                safetyAlertKind = safetyAlertKind,
                                askCategory = askCategory,
                                recommendRating = recommendRating,
                                fields = fields,
                                photos = photos,
                                selectedPlaceTag = selectedPlaceTag,
                                isIntentLocked = viewModel.isIntentLocked,
                                isFlowMode = viewModel.isFlowMode,
                                composePurpose = viewModel.flowPurpose,
                                kindName = viewModel.kindName.takeIf { newNames },
                                postingTargetLabel = viewModel.flowTargetLabel,
                                isNetworkTarget = viewModel.isNetworkFlowTarget,
                                earlierAnswers = earlierAnswers,
                                assist = assist.takeIf { viewModel.showsAssist },
                                assistHasMaterial = viewModel.assistHasMaterial,
                                assistPhotoCount = viewModel.assistPhotoCount,
                                assistCanUndo = canUndoSuggestion,
                                canTakePhoto = media.canTakePhoto,
                                quoted = quotedPost,
                                postAs = postAs,
                                penName = penName,
                                shortPost = short,
                            ),
                        actions =
                            PulseComposeActions(
                                selection =
                                    PulseComposeSelectionActions(
                                        onSelectIntent = viewModel::selectIntent,
                                        onSelectIdentity = viewModel::selectIdentity,
                                        onSelectVisibility = viewModel::selectVisibility,
                                        onSelectLostFoundKind = viewModel::selectLostFoundKind,
                                        onSelectContactPref = viewModel::selectLostFoundContactPref,
                                        onSelectDealExpires = viewModel::selectDealExpires,
                                        onSelectAnnounceAudience = viewModel::selectAnnounceAudience,
                                        onSelectSafetyAlertKind = viewModel::selectSafetyAlertKind,
                                        onSelectAskCategory = viewModel::selectAskCategory,
                                        onSelectRecommendRating = viewModel::selectRecommendRating,
                                    ),
                                onUpdateField = viewModel::update,
                                onPickPhotos = { media.pickFiles(arrayOf("image/*", "video/*", "application/pdf"), false) },
                                onRemovePhoto = viewModel::removePhoto,
                                onBodyEditingEnded = viewModel::runPrecheck,
                                onDismissPrecheckNudge = viewModel::dismissPrecheckNudge,
                                onAddLocation = { showPlacePicker = true },
                                onClearLocation = viewModel::clearPlaceTag,
                                onShareWithConnections = viewModel::shareWithConnectionsInstead,
                                onOpenEarlierPost = onOpenPost,
                                onSuggest = viewModel::suggestPost,
                                onUndoSuggestion = viewModel::undoSuggestion,
                                onAssistTakePhoto = { media.takePhoto(true) },
                                onAssistChoosePhotos = { media.pickFiles(arrayOf("image/*"), true) },
                                onTakePhoto = { media.takePhoto(false) },
                                onChangeTarget = onChangeTarget,
                                onChoosePostAs = penNameChoice::choose,
                            ),
                    )
            }
        }

        toast?.let { payload ->
            PulseComposeToastView(
                payload = payload,
                modifier =
                    Modifier
                        .align(Alignment.BottomCenter)
                        .padding(bottom = Spacing.s10),
            )
        }
    }

    postCheckFindings?.let { findings ->
        PostCheckDialog(
            findings = findings,
            onEdit = viewModel::editAfterPostCheck,
            onPostAnyway = viewModel::postAnyway,
        )
    }

    aiPostConfirmation?.let { message ->
        AIPostConfirmDialog(
            message = message,
            onPost = viewModel::confirmAIPost,
            onKeepEditing = viewModel::keepEditingAIPost,
        )
    }

    PulseComposeLocationAskDialog(media.locationAsk)

    if (showPlacePicker) {
        PlacePickerSheet(
            currentTag = selectedPlaceTag,
            // Media capture anchor, read at presentation time so it
            // tracks the current photo set (the sheet re-seeds its VM on
            // every open).
            mediaLocation = viewModel.mediaCaptureLocation,
            onSelect = { tag ->
                viewModel.selectPlaceTag(tag)
                showPlacePicker = false
            },
            onRemove = {
                viewModel.clearPlaceTag()
                showPlacePicker = false
            },
            onDismiss = { showPlacePicker = false },
        )
    }
}

/** The composer's bottom bar while "Post as" shows; null keeps the usual Post action in the top bar. */
private fun postAsBar(
    row: PenNamePostAsUi?,
    viewModel: PulseComposeViewModel,
    canCommit: Boolean,
    refusal: String?,
): (@Composable () -> Unit)? {
    if (row == null) return null
    return {
        PenNamePostBar(
            label = row.carriedName?.let(PenNameCopy::postAsButton) ?: viewModel.ctaLabel,
            warning = row.warning.takeIf { row.isMadeUp },
            refusal = refusal,
            isEnabled = canCommit && viewModel.isDirty,
            isSaving = viewModel.isSubmitting,
            onCommit = viewModel::submit,
        )
    }
}

/**
 * Keeps "Post as" in step with the draft: reads the person's made-up name for a new post to a place, checks the place
 * and the kind of post, hands the choice to the composer, and shows the name screen the first time the made-up name is
 * picked or when the server asks for a name.
 */
@Composable
@Suppress("LongParameterList")
private fun PenNameChoiceEffect(
    viewModel: PulseComposeViewModel,
    choice: PenNameChoiceViewModel,
    flowTarget: PulsePostingTarget?,
    activeIntent: PulseComposeIntent,
    postAs: PenNamePostAsUi?,
    needed: Boolean,
) {
    LaunchedEffect(flowTarget, activeIntent) {
        if (!viewModel.offersPostAs) return@LaunchedEffect
        choice.load()
        val point = viewModel.penNameCheckPoint
        choice.checkAt(point?.first, point?.second)
        choice.setPostType(viewModel.draftPostType)
    }
    LaunchedEffect(postAs) {
        if (viewModel.offersPostAs) viewModel.setPenName(postAs?.takeIf { it.isMadeUp }?.penName)
    }
    LaunchedEffect(needed) {
        if (needed) {
            choice.needName()
            viewModel.consumePenNameNeeded()
        }
    }
    // The first time the made-up name is picked (or the server asks for one): the name screen.
    val setupOpen by choice.setupOpen.collectAsStateWithLifecycle()
    if (setupOpen) {
        PenNameSetupSheet(replace = false, onDone = choice::onTaken, onDismiss = choice::dismissSetup)
    }
}

/** The Place check runs again when the tagged place, the attachments' capture points or the audience change. */
@Composable
private fun PlaceCheckEffect(
    viewModel: PulseComposeViewModel,
    tag: PostPlaceTag?,
    photos: List<PulseComposePhoto>,
    visibility: PulseComposeVisibility,
) {
    val capturePoints = photos.mapNotNull { photo -> photo.capturedLatitude?.let { "$it,${photo.capturedLongitude}" } }
    LaunchedEffect(tag, capturePoints, visibility) {
        if (!viewModel.isEditing) viewModel.checkPlaceEligibility()
    }
}

private fun readAttachment(
    context: Context,
    uri: Uri,
    mimeOverride: String? = null,
): PulseComposePhoto? =
    runCatching {
        val mime = mimeOverride ?: context.contentResolver.getType(uri) ?: ""
        val bytes = readUploadBytes(context, uri, mime)
        require(bytes != null && bytes.isNotEmpty())
        val place = readPickedPlace(context, uri, mime)
        PulseComposePhoto(
            id = UUID.randomUUID().toString(),
            data = bytes,
            capturedLatitude = place.captured?.latitude,
            capturedLongitude = place.captured?.longitude,
            mimeType = mime,
            capturedAt = place.captured?.capturedAt,
            locationSource = uri.takeIf { place.mayBeHidden && mimeOverride == null && !MediaLocationAccess.isHeld(context) },
        )
    }.getOrNull()

private fun maxAttachmentBytes(mime: String): Int =
    when {
        mime.startsWith("video/") -> 100 * 1024 * 1024
        mime == "application/pdf" -> 25 * 1024 * 1024
        mime.startsWith("image/") -> 10 * 1024 * 1024
        else -> 0
    }

/**
 * What's uploaded: Android's copy without the location, where it can give one, else the file as picked. The capture
 * point leaves the device only as `mediaLocations`.
 */
private fun readUploadBytes(
    context: Context,
    uri: Uri,
    mime: String,
): ByteArray? {
    val resolver = context.contentResolver
    val maxBytes = maxAttachmentBytes(mime)
    val redacted = if (mime.startsWith("image/") || mime.startsWith("video/")) MediaLocationExtractor.redactedUri(context, uri) else null
    return redacted?.let { readBytes(resolver, it, maxBytes) }?.takeIf { it.isNotEmpty() } ?: readBytes(resolver, uri, maxBytes)
}

/** Where a picked file was taken, as far as Android shows it, and whether Android may be hiding that. */
internal class PickedPlace(
    val captured: MediaCaptureLocation?,
    val mayBeHidden: Boolean,
    height: () -> HeightReading? = { null },
) {
    /** How high the file says it was taken (a photo's own tag); read only when asked, for a Moment's "Show elevation". */
    val height: HeightReading? by lazy(height)
}

internal fun readPickedPlace(
    context: Context,
    uri: Uri,
    mime: String,
): PickedPlace =
    when {
        mime.startsWith("image/") -> {
            val picked = readBytes(context.contentResolver, uri, maxAttachmentBytes(mime))
            val captured = picked?.let(MediaLocationExtractor::fromImageBytes)
            PickedPlace(
                captured,
                mayBeHidden = captured == null && picked?.let(MediaLocationExtractor::hasHiddenLocation) == true,
                height = { picked?.takeIf { captured != null }?.let(MediaHeightExtractor::fromImageBytes) },
            )
        }
        // A video's hidden location leaves no mark, so any video without one may be hiding it.
        mime.startsWith("video/") -> MediaLocationExtractor.fromVideoUri(context, uri).let { PickedPlace(it, mayBeHidden = it == null) }
        else -> PickedPlace(null, mayBeHidden = false)
    }

private fun readBytes(
    resolver: ContentResolver,
    uri: Uri,
    maxBytes: Int,
): ByteArray? =
    runCatching {
        resolver.openInputStream(uri)?.use { stream ->
            require(maxBytes > 0)
            val output = java.io.ByteArrayOutputStream()
            val buffer = ByteArray(8192)
            while (true) {
                val count = stream.read(buffer)
                if (count < 0) break
                require(output.size() + count <= maxBytes)
                output.write(buffer, 0, count)
            }
            output.toByteArray()
        }
    }.getOrNull()

/**
 * The composer's ways to add attachments: files from the phone, and the camera behind its permission. With `suggest`,
 * the AI assist writes the post from the new photos as soon as they're in ("Take photo" and "Choose photos" on the
 * assist card).
 */
private class PulseComposeMedia(
    val pickFiles: (types: Array<String>, suggest: Boolean) -> Unit,
    val takePhoto: (suggest: Boolean) -> Unit,
    val canTakePhoto: Boolean,
    val locationAsk: PulseComposeLocationAsk,
)

@Composable
private fun rememberPulseComposeMedia(
    viewModel: PulseComposeViewModel,
    photoCount: Int,
    onLoading: (Boolean) -> Unit,
): PulseComposeMedia {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var suggestsAfterPicking by rememberSaveable { mutableStateOf(false) }
    val added = { photos: List<PulseComposePhoto>, requested: Int ->
        photos.forEach(viewModel::appendPhoto)
        onLoading(false)
        if (photos.size < requested) viewModel.attachmentReadFailed()
        if (suggestsAfterPicking && photos.isNotEmpty()) viewModel.suggestPost()
        suggestsAfterPicking = false
    }
    val locationAsk = rememberPulseComposeLocationAsk(viewModel)
    val filePicker =
        rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
            val requested = uris.take(PULSE_COMPOSE_MAX_PHOTOS - photoCount)
            onLoading(requested.isNotEmpty())
            scope.launch {
                val loaded = withContext(Dispatchers.IO) { requested.mapNotNull { readAttachment(context, it) } }
                added(loaded, requested.size)
                locationAsk.onAttached(loaded)
            }
        }
    // The camera app writes into a cache file shared through the FileProvider (xml/file_paths.xml, post-camera/); its
    // bytes are read and the file deleted at once. Saveable, so the capture still lands if the app was stopped while the
    // camera was open.
    var pendingCameraFile by rememberSaveable { mutableStateOf<String?>(null) }
    val camera =
        rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { taken ->
            val file = pendingCameraFile?.let(::File)
            pendingCameraFile = null
            val captured = file?.takeIf { taken }
            onLoading(captured != null)
            scope.launch {
                val photo =
                    withContext(Dispatchers.IO) {
                        val read = captured?.let { readAttachment(context, Uri.fromFile(it), mimeOverride = "image/jpeg") }
                        file?.delete()
                        read
                    }
                added(listOfNotNull(photo), if (captured != null) 1 else 0)
                // Taken here and now: without the camera app's own GPS, the device fix says where.
                if (photo != null && photo.capturedLatitude == null) viewModel.stampCameraPhoto(photo.id)
            }
        }
    // CAMERA is declared in the manifest, so the camera app needs the runtime grant. A refusal skips the capture.
    val cameraPermission =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (!granted) viewModel.cameraRefused()
            val file = PostCameraPhotos.newFile(context.cacheDir).takeIf { granted }
            pendingCameraFile = file?.absolutePath

            fun open(target: File) = camera.launch(FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", target))
            // No camera app (or a broken resolver) must not crash the composer: the capture is just dropped.
            if (file == null || runCatching { open(file) }.isFailure) {
                pendingCameraFile = null
                file?.delete()
                suggestsAfterPicking = false
            }
        }
    val canTakePhoto = remember { context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY) }
    return PulseComposeMedia(
        pickFiles = { types, suggest ->
            suggestsAfterPicking = suggest
            filePicker.launch(types)
        },
        takePhoto = { suggest ->
            suggestsAfterPicking = suggest
            cameraPermission.launch(Manifest.permission.CAMERA)
        },
        canTakePhoto = canTakePhoto,
        locationAsk = locationAsk,
    )
}

@Composable
internal fun PulseComposeToastView(
    payload: PulseComposeToast,
    modifier: Modifier = Modifier,
) {
    Toast(
        message =
            ToastMessage(
                text = payload.text,
                kind = if (payload.isError) ToastKind.Error else ToastKind.Success,
            ),
        modifier = modifier.testTag("composePulseToast"),
    )
}

/** Pure-data snapshot the body composable renders against. */
internal data class PulseComposeContentState(
    val activeIntent: PulseComposeIntent,
    val identity: PulseComposeIdentity = PulseComposeIdentity.Personal,
    val visibility: PulseComposeVisibility = PulseComposeVisibility.Neighbors,
    val lostFoundKind: PulseLostFoundKind = PulseLostFoundKind.Lost,
    val lostFoundContactPref: PulseLostFoundContactPref = PulseLostFoundContactPref.Dm,
    val dealExpiresAt: LocalDateTime? = LocalDateTime.now().plusDays(7),
    val eligibilityWarning: String? = null,
    /** The draft may post to its tagged place because an attachment was taken there (the check's `photo` basis). */
    val isPhotoPlaced: Boolean = false,
    /** The Sky (phase A): the town the post floats over ("Around Camas, WA"); null draws "Posting to …". */
    val skyArea: String? = null,
    /** The Sky: the venue the post pins at ("At Esther Short Park"); null while it floats. */
    val skyPinnedAt: String? = null,
    /** Soft nudge from `POST /api/posts/precheck` — dismissible. */
    val precheckNudge: String? = null,
    /** Cooldown copy when the viewer is rate-limited / restricted. */
    val precheckCooldown: String? = null,
    /** True when the precheck classified this as a visitor post. */
    val isVisitorPost: Boolean = false,
    val announceAudience: PulseAnnounceAudience = PulseAnnounceAudience.Neighbors,
    val safetyAlertKind: PulseSafetyAlertKind? = PulseSafetyAlertKind.Hazard,
    val askCategory: PulseAskCategory? = PulseAskCategory.Handyman,
    val recommendRating: Int = 5,
    val fields: Map<PulseComposeField, FormFieldState> = emptyMap(),
    val photos: List<PulseComposePhoto> = emptyList(),
    /** Instagram-style venue tag picked in the PlacePickerSheet. */
    val selectedPlaceTag: PostPlaceTag? = null,
    /** True when the intent picker is non-interactive (edit mode). */
    val isIntentLocked: Boolean = false,
    val isFlowMode: Boolean = false,
    val composePurpose: PulseComposePurpose? = null,
    /** The kind by the new Pulse's name for it, on the draft's first line and over its fields; null: the older Pulse's. */
    val kindName: String? = null,
    val postingTargetLabel: String? = null,
    /** Composing to the Connections target: the general form reads "Post" and speaks of connections. */
    val isNetworkTarget: Boolean = false,
    /** "Before you ask": earlier questions and recommendations nearby matching the question being written. */
    val earlierAnswers: List<EarlierPostDto> = emptyList(),
    /** The AI assist card; null hides it (editing a post). */
    val assist: PulseComposeAssistState? = null,
    /** A photo or words in the form for the assist to write from. */
    val assistHasMaterial: Boolean = false,
    /** How many attachments the assist reads. */
    val assistPhotoCount: Int = 0,
    /** Undo on the assist card, until the person edits the suggestion. */
    val assistCanUndo: Boolean = false,
    /** The phone has a camera ("Take photo"). */
    val canTakePhoto: Boolean = false,
    /** "Repost with your words": the quoted post's card under the text box (read-only); null for an ordinary post. */
    val quoted: PulseQuotedCard? = null,
    /** "Post as" (a new post to a place nearby); null hides it. */
    val postAs: PenNamePostAsUi? = null,
    /** The made-up name the post goes out under (chosen, or an edited made-up-name post's); null: the person's own. */
    val penName: PenNameDto? = null,
    /** The new Pulse's Post, which opens on the words; null for every other composer. */
    val shortPost: PulseShortPostUi? = null,
)

internal data class PulseComposeSelectionActions(
    val onSelectIntent: (PulseComposeIntent) -> Unit,
    val onSelectIdentity: (PulseComposeIdentity) -> Unit,
    val onSelectVisibility: (PulseComposeVisibility) -> Unit,
    val onSelectLostFoundKind: (PulseLostFoundKind) -> Unit,
    val onSelectContactPref: (PulseLostFoundContactPref) -> Unit,
    val onSelectDealExpires: (LocalDateTime) -> Unit,
    val onSelectAnnounceAudience: (PulseAnnounceAudience) -> Unit,
    val onSelectSafetyAlertKind: (PulseSafetyAlertKind) -> Unit,
    val onSelectAskCategory: (PulseAskCategory) -> Unit,
    val onSelectRecommendRating: (Int) -> Unit,
)

internal data class PulseComposeActions(
    val selection: PulseComposeSelectionActions,
    val onUpdateField: (PulseComposeField, String) -> Unit,
    val onPickPhotos: () -> Unit,
    val onRemovePhoto: (String) -> Unit,
    /** Body-field blur — runs `POST /api/posts/precheck`. */
    val onBodyEditingEnded: () -> Unit = {},
    /** X on the precheck nudge banner. */
    val onDismissPrecheckNudge: () -> Unit = {},
    /** Opens the PlacePickerSheet (also re-opens it from a set tag row). */
    val onAddLocation: () -> Unit = {},
    /** ✕ on the set-tag row — clears the venue tag. */
    val onClearLocation: () -> Unit = {},
    /** The refused draft's way forward: share it with connections instead. */
    val onShareWithConnections: () -> Unit = {},
    /** A "Before you ask" row: opens that earlier post. */
    val onOpenEarlierPost: (String) -> Unit = {},
    /** The AI assist: suggest the whole post from the photos, the place and the words. */
    val onSuggest: () -> Unit = {},
    /** Undo on the assist card: the form as it was before the suggestion. */
    val onUndoSuggestion: () -> Unit = {},
    /** The assist card's "Take photo" and "Choose photos": a suggestion follows the new photos. */
    val onAssistTakePhoto: () -> Unit = {},
    val onAssistChoosePhotos: () -> Unit = {},
    /** "Take photo" in the attachments menu. */
    val onTakePhoto: () -> Unit = {},
    /** A quote's "Change" beside "Posting to Connections" (the composer picks the audience on its first step). */
    val onChangeTarget: (() -> Unit)? = null,
    /** A tap on one of "Post as"'s names. */
    val onChoosePostAs: (PenNameVoice) -> Unit = {},
)

/**
 * Body-field blur hook. Provided by [PulseComposeBody] and consumed by
 * every per-intent `BodyEditor`, so the pre-post safety precheck fires
 * on blur without threading a callback through seven intent sections.
 */
internal val LocalPulseBodyEditingEnded = staticCompositionLocalOf<() -> Unit> { {} }

@Composable
internal fun PulseComposeBody(
    state: PulseComposeContentState,
    actions: PulseComposeActions,
) {
    CompositionLocalProvider(LocalPulseBodyEditingEnded provides actions.onBodyEditingEnded) {
        val short = state.shortPost?.takeIf { it.post.isShort }
        if (short != null) PulseShortPostSections(short, state, actions) else PulseComposeBodySections(state, actions)
    }
}

/**
 * "Pulse, made simple", step 2: the words with the keyboard up, a photo, who sees it, its kind and the place. The rest
 * of the form is behind "More options", with everything kept.
 */
@Composable
private fun PulseShortPostSections(
    short: PulseShortPostUi,
    state: PulseComposeContentState,
    actions: PulseComposeActions,
) {
    PrecheckBanners(
        cooldown = state.precheckCooldown,
        isVisitorPost = state.isVisitorPost && !state.isPhotoPlaced,
        nudge = state.precheckNudge,
        onDismissNudge = actions.onDismissPrecheckNudge,
    )
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PulseShortPostWhere(short)
        BodyEditor(
            label = "Your post",
            placeholder = shortPlaceholder(short.post.purpose),
            fields = state.fields,
            onUpdate = actions.onUpdateField,
            isShort = true,
        )
        val onTakePhoto = actions.onTakePhoto.takeIf { state.canTakePhoto }
        if (state.photos.isNotEmpty()) PhotoStrip(state.photos, actions.onPickPhotos, actions.onRemovePhoto, onTakePhoto)
        PulseShortPostChoices(short) {
            if (state.photos.isEmpty()) {
                AddPhotoMenu(onPick = actions.onPickPhotos, onTakePhoto = onTakePhoto) { open ->
                    PulseShortPostPill(PantopusIcon.Camera, "Photo", "Add photo, video, or PDF", "composePulseAddPhoto", onClick = open)
                }
            }
        }
    }
    BeforeYouAskSection(posts = state.earlierAnswers, onOpenPost = actions.onOpenEarlierPost)
    Column(modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s4)) {
        val note = placeNoteFor(state, actions)
        LocationRows(tag = state.selectedPlaceTag, onAdd = actions.onAddLocation, onClear = actions.onClearLocation, note = note)
        // The whole form says it at its top.
        if (state.selectedPlaceTag == null) PlaceCheckNoteRow(note.copy(isPhotoPlaced = false))
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clickable(role = Role.Button, onClickLabel = "Open the whole form", onClick = short.onMore)
                    .padding(horizontal = Spacing.s2)
                    .testTag("shortPostMore"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(
                icon = PantopusIcon.SlidersHorizontal,
                contentDescription = null,
                size = 18.dp,
                strokeWidth = 2f,
                tint = PantopusColors.primary600,
            )
            Text(text = "More options", style = PantopusTextStyle.small, color = PantopusColors.primary600)
        }
    }
}

private fun shortPlaceholder(purpose: PulseComposePurpose?): String =
    when (purpose) {
        null -> "Share with your connections…"
        PulseComposePurpose.LocalUpdate -> "What's happening?"
        else -> purpose.placeholder
    }

/** What the Place check said about the tagged place, with the refused draft's way forward. */
private fun placeNoteFor(
    state: PulseComposeContentState,
    actions: PulseComposeActions,
): PlaceCheckNote =
    PlaceCheckNote(
        warning = state.eligibilityWarning,
        isPhotoPlaced = state.isPhotoPlaced,
        // The Sky: only a venue keeps the exact pin; an address or a bare photo floats.
        skyFloats = state.skyArea != null && state.skyPinnedAt == null,
        onShareWithConnections =
            actions.onShareWithConnections.takeIf { state.isFlowMode && state.visibility != PulseComposeVisibility.Connections },
    )

@Composable
private fun PulseComposeBodySections(
    state: PulseComposeContentState,
    actions: PulseComposeActions,
) {
    val pen = state.penName
    if (pen != null) {
        // The top of the composer takes the made-up name's look.
        PenNamePostingAsBanner(
            text = PenNameCopy.postingAs(pen.name),
            pictureUrl = pen.avatarUrl,
            modifier = Modifier.padding(horizontal = Spacing.s4),
        )
    }
    if (state.isFlowMode) {
        // A post that opened on its words keeps its two choices here, in place of "Posting to …" and the kind.
        val short = state.shortPost
        if (short != null) {
            PulseShortPostChoices(short, modifier = Modifier.padding(horizontal = Spacing.s4))
            PulseShortPostWhere(short, modifier = Modifier.padding(horizontal = Spacing.s4))
        }
        // A tagged place's check shows under the place, in the Location section.
        FlowContextHeader(
            state.composePurpose.takeIf { short == null },
            state.postingTargetLabel.takeIf { short == null },
            state.eligibilityWarning.takeIf { state.selectedPlaceTag == null },
            kindName = state.kindName,
            onChangeTarget = actions.onChangeTarget,
            sky =
                state.skyArea?.takeIf { pen == null }?.let {
                    PulseSkyLine(area = it, pinnedAt = state.skyPinnedAt, onPin = actions.onAddLocation)
                },
        )
        state.postAs?.let { row ->
            PenNamePostAsRow(state = row, onChoose = actions.onChoosePostAs, modifier = Modifier.padding(horizontal = Spacing.s4))
        }
    } else {
        IntentPicker(
            active = state.activeIntent,
            isLocked = state.isIntentLocked,
            onSelect = actions.selection.onSelectIntent,
        )
        IdentitySection(active = state.identity, onSelect = actions.selection.onSelectIdentity)
    }
    PrecheckBanners(
        cooldown = state.precheckCooldown,
        // A photo-placed post shows "Photo taken here", not a visitor badge (the Location section says so).
        isVisitorPost = state.isVisitorPost && !state.isPhotoPlaced,
        nudge = state.precheckNudge,
        onDismissNudge = actions.onDismissPrecheckNudge,
    )
    // The assist writes from photos; a made-up-name post is words only.
    state.assist?.takeIf { pen == null }?.let { assist ->
        val focusManager = LocalFocusManager.current
        PulseComposeAssistCard(assist = assist, state = state, actions = actions) {
            // The suggestion replaces the text being typed, so the keyboard goes first.
            focusManager.clearFocus()
            actions.onSuggest()
        }
    }
    IntentSpecificSection(
        state = state,
        onUpdateField = actions.onUpdateField,
        onSelectLostFoundKind = actions.selection.onSelectLostFoundKind,
        onSelectContactPref = actions.selection.onSelectContactPref,
        onSelectDealExpires = actions.selection.onSelectDealExpires,
        onSelectAnnounceAudience = actions.selection.onSelectAnnounceAudience,
        onSelectSafetyAlertKind = actions.selection.onSelectSafetyAlertKind,
        onSelectAskCategory = actions.selection.onSelectAskCategory,
        onSelectRecommendRating = actions.selection.onSelectRecommendRating,
    )
    // The post being quoted, under the text box: the same compact card the post will show, not tappable here.
    state.quoted?.let { quoted ->
        PulseQuotedPostCard(
            card = quoted,
            testTag = "pulseQuoteComposerCard",
            onOpen = null,
            modifier = Modifier.padding(horizontal = Spacing.s4),
        )
    }
    BeforeYouAskSection(posts = state.earlierAnswers, onOpenPost = actions.onOpenEarlierPost)
    PhotosSection(
        photos = state.photos,
        onPick = actions.onPickPhotos,
        onRemove = actions.onRemovePhoto,
        onTakePhoto = actions.onTakePhoto.takeIf { state.canTakePhoto },
        // A made-up-name post is words only: no new attachment, and one already there has to come off.
        wordsOnly =
            pen?.let { if (state.photos.isEmpty()) PenNameCopy.WORDS_ONLY else PenNameCopy.WORDS_ONLY_WITH_PHOTO },
    )
    // Place tags are create-only (the update pipeline carries no location
    // fields), so hide the row in edit mode — offering a picker whose
    // input the Save path drops would lose data. Mirrors iOS. A made-up-name post floats over its area: no tag.
    if (!state.isIntentLocked && pen == null) {
        LocationSection(
            tag = state.selectedPlaceTag,
            onAdd = actions.onAddLocation,
            onClear = actions.onClearLocation,
            note = placeNoteFor(state, actions),
        )
    }
    // The audience is fixed after posting (edits don't send it), so edit mode shows no selector, like web.
    // A made-up name goes to people nearby only.
    if (!state.isIntentLocked && !state.isNetworkTarget && pen == null) {
        VisibilitySection(
            active = state.visibility,
            onSelect = actions.selection.onSelectVisibility,
            taggedPlace = state.selectedPlaceTag?.name,
        )
    }
}

@Composable
private fun FlowContextHeader(
    purpose: PulseComposePurpose?,
    targetLabel: String?,
    eligibilityWarning: String? = null,
    /** The purpose by the new Pulse's name for it; null: its own. */
    kindName: String? = null,
    /** A quote's "Change" beside "Posting to …": back to the first step, where the audience is picked. */
    onChangeTarget: (() -> Unit)? = null,
    /** The Sky: "Around Camas, WA" and "Pin it at a place" in place of "Posting to …". */
    sky: PulseSkyLine? = null,
) {
    purpose?.let { p ->
        Row(
            modifier = Modifier.padding(horizontal = Spacing.s4, vertical = Spacing.s1),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(icon = purposeIconFor(p), contentDescription = null, size = 16.dp, tint = PantopusColors.primary600)
            Text(
                text = kindName ?: p.label,
                style = PantopusTextStyle.small.copy(fontWeight = FontWeight.SemiBold),
                color = PantopusColors.appText,
            )
        }
    }
    if (sky != null) PulseSkyPlaceLine(sky, onChangeTarget)
    targetLabel?.takeIf { sky == null }?.let { label ->
        Row(
            modifier = Modifier.padding(horizontal = Spacing.s4, vertical = Spacing.s1),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(icon = PantopusIcon.MapPin, contentDescription = null, size = 14.dp, tint = PantopusColors.appTextSecondary)
            Text(text = "Posting to $label", style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary)
            onChangeTarget?.let { change ->
                Text(
                    text = "Change",
                    style = PantopusTextStyle.caption.copy(fontWeight = FontWeight.SemiBold),
                    color = PantopusColors.primary600,
                    modifier =
                        Modifier
                            .clickable(onClickLabel = "Change who sees it", role = Role.Button, onClick = change)
                            .testTag("composePulseChangeTarget"),
                )
            }
        }
    }
    eligibilityWarning?.let { warning ->
        Row(
            modifier =
                Modifier
                    .padding(horizontal = Spacing.s4)
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.warningBg)
                    .padding(Spacing.s3)
                    .testTag("composePulseEligibilityWarning"),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(
                icon = PantopusIcon.AlertCircle,
                contentDescription = null,
                size = 16.dp,
                strokeWidth = 2f,
                tint = PantopusColors.warning,
            )
            Text(
                text = warning,
                style = PantopusTextStyle.small.copy(fontSize = 13.sp, lineHeight = 18.sp),
                color = PantopusColors.appText,
            )
        }
    }
}

/**
 * The three precheck outcomes RN renders above the body field: the hard
 * cooldown block, the visitor badge, and the soft nudge
 * (`PostComposerModal.tsx:617-657`).
 */
@Composable
private fun PrecheckBanners(
    cooldown: String?,
    isVisitorPost: Boolean,
    nudge: String?,
    onDismissNudge: () -> Unit,
) {
    cooldown?.let { text ->
        Row(
            modifier =
                Modifier
                    .padding(horizontal = Spacing.s4)
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.errorBg)
                    .padding(Spacing.s3)
                    .testTag("composePulsePrecheckCooldown"),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Ban,
                contentDescription = null,
                size = 17.dp,
                strokeWidth = 2f,
                tint = PantopusColors.error,
            )
            Text(text = text, style = PantopusTextStyle.caption, color = PantopusColors.error)
        }
    }
    if (isVisitorPost) {
        Row(
            modifier =
                Modifier
                    .padding(horizontal = Spacing.s4)
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.successBg)
                    .padding(Spacing.s3)
                    .testTag("composePulseVisitorBanner"),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Plane,
                contentDescription = null,
                size = 17.dp,
                strokeWidth = 2f,
                tint = PantopusColors.success,
            )
            Text(
                text = "You're posting as a visitor. Your post will show a visitor badge.",
                style = PantopusTextStyle.caption,
                color = PantopusColors.success,
            )
        }
    }
    nudge?.let { text ->
        Row(
            modifier =
                Modifier
                    .padding(horizontal = Spacing.s4)
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.warmAmberBg)
                    .padding(Spacing.s3)
                    .testTag("composePulsePrecheckNudge"),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Lightbulb,
                contentDescription = null,
                size = 17.dp,
                strokeWidth = 2f,
                tint = PantopusColors.warmAmber,
            )
            Text(
                text = text,
                style = PantopusTextStyle.caption,
                color = PantopusColors.appText,
                modifier = Modifier.weight(1f),
            )
            PantopusIconImage(
                icon = PantopusIcon.X,
                contentDescription = "Dismiss suggestion",
                size = 15.dp,
                strokeWidth = 2f,
                tint = PantopusColors.appTextSecondary,
                modifier =
                    Modifier
                        .clickable { onDismissNudge() }
                        .testTag("composePulsePrecheckNudgeDismiss"),
            )
        }
    }
}

internal fun purposeIconFor(purpose: PulseComposePurpose): PantopusIcon =
    when (purpose) {
        PulseComposePurpose.Ask -> PantopusIcon.HelpCircle
        PulseComposePurpose.HeadsUp -> PantopusIcon.Megaphone
        PulseComposePurpose.Recommend -> PantopusIcon.Star
        PulseComposePurpose.LostFound -> PantopusIcon.Search
        PulseComposePurpose.LocalUpdate -> PantopusIcon.FileText
        PulseComposePurpose.NeighborhoodWin -> PantopusIcon.Crown
        PulseComposePurpose.VisitorGuide -> PantopusIcon.Compass
        PulseComposePurpose.Event -> PantopusIcon.Calendar
        PulseComposePurpose.Deal -> PantopusIcon.Tag
    }

@Composable
private fun IntentPicker(
    active: PulseComposeIntent,
    isLocked: Boolean,
    onSelect: (PulseComposeIntent) -> Unit,
) {
    FormFieldGroup("Post type") {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState())
                    .testTag("composePulseIntentPicker"),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PulseComposeIntent.entries.forEach { intent ->
                IntentChip(
                    intent = intent,
                    isActive = intent == active,
                    isLocked = isLocked,
                    onSelect = onSelect,
                )
            }
        }
    }
}

@Composable
private fun IntentChip(
    intent: PulseComposeIntent,
    isActive: Boolean,
    isLocked: Boolean,
    onSelect: (PulseComposeIntent) -> Unit,
) {
    val fg = if (isActive) PantopusColors.appTextInverse else PantopusColors.appTextStrong
    val bg = if (isActive) PantopusColors.primary600 else PantopusColors.appSurface
    val border = if (isActive) Color.Transparent else PantopusColors.appBorder
    val chipModifier =
        Modifier
            .heightIn(min = 32.dp)
            .clip(RoundedCornerShape(Radii.pill))
            .background(bg)
            .border(width = 1.dp, color = border, shape = RoundedCornerShape(Radii.pill))
            .let { base -> if (isLocked) base else base.clickable { onSelect(intent) } }
            .padding(horizontal = Spacing.s3, vertical = Spacing.s1)
            .testTag("composePulseIntentChip_${intent.key}")
            .semantics { contentDescription = "${intent.label} post" }
    Row(
        modifier = chipModifier.alpha(if (isLocked && !isActive) 0.4f else 1f),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(
            icon = iconFor(intent),
            contentDescription = null,
            size = 14.dp,
            strokeWidth = 2f,
            tint = fg,
        )
        Text(
            text = intent.label,
            style = PantopusTextStyle.small,
            color = fg,
        )
    }
}

private fun iconFor(intent: PulseComposeIntent): PantopusIcon =
    when (intent) {
        PulseComposeIntent.Ask -> PantopusIcon.HelpCircle
        PulseComposeIntent.Recommend -> PantopusIcon.ThumbsUp
        PulseComposeIntent.Event -> PantopusIcon.Calendar
        PulseComposeIntent.Lost -> PantopusIcon.Search
        PulseComposeIntent.Announce -> PantopusIcon.Megaphone
    }

@Composable
private fun IdentitySection(
    active: PulseComposeIdentity,
    onSelect: (PulseComposeIdentity) -> Unit,
) {
    FormFieldGroup("Posting as") {
        Row(
            modifier = Modifier.fillMaxWidth().testTag("composePulseIdentityPicker"),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            // Not as a business: those never start a post, and the server refuses it.
            PulseComposeIdentity.entries.filter { it != PulseComposeIdentity.Business }.forEach { identity ->
                IdentityChip(
                    identity = identity,
                    isActive = identity == active,
                    onSelect = onSelect,
                    modifier = Modifier.weight(1f),
                )
            }
        }
    }
}

@Composable
private fun IdentityChip(
    identity: PulseComposeIdentity,
    isActive: Boolean,
    onSelect: (PulseComposeIdentity) -> Unit,
    modifier: Modifier = Modifier,
) {
    val (fg, bg) =
        when (identity) {
            PulseComposeIdentity.Personal -> PantopusColors.personal to PantopusColors.personalBg
            PulseComposeIdentity.Home -> PantopusColors.home to PantopusColors.homeBg
            PulseComposeIdentity.Business -> PantopusColors.business to PantopusColors.businessBg
        }
    val fill = if (isActive) bg else PantopusColors.appSurface
    val border = if (isActive) fg else PantopusColors.appBorder
    Row(
        modifier =
            modifier
                .heightIn(min = 36.dp)
                .clip(RoundedCornerShape(Radii.md))
                .background(fill)
                .border(width = if (isActive) 1.5.dp else 1.dp, color = border, shape = RoundedCornerShape(Radii.md))
                .clickable { onSelect(identity) }
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag("composePulseIdentityChip_${identity.key}")
                .semantics { contentDescription = "${identity.label} identity" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Box(
            modifier =
                Modifier
                    .size(8.dp)
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(fg),
        )
        Text(
            text = identity.label,
            style = PantopusTextStyle.small,
            color = if (isActive) fg else PantopusColors.appText,
        )
    }
}

@Composable
@Suppress("LongParameterList")
private fun IntentSpecificSection(
    state: PulseComposeContentState,
    onUpdateField: (PulseComposeField, String) -> Unit,
    onSelectLostFoundKind: (PulseLostFoundKind) -> Unit,
    onSelectContactPref: (PulseLostFoundContactPref) -> Unit,
    onSelectDealExpires: (LocalDateTime) -> Unit,
    onSelectAnnounceAudience: (PulseAnnounceAudience) -> Unit,
    onSelectSafetyAlertKind: (PulseSafetyAlertKind) -> Unit,
    onSelectAskCategory: (PulseAskCategory) -> Unit,
    onSelectRecommendRating: (Int) -> Unit,
) {
    when (state.activeIntent) {
        PulseComposeIntent.Ask ->
            AskSection(
                title = state.kindName ?: "Ask",
                titleLabel = titleLabel(state, "Title"),
                fields = state.fields,
                category = state.askCategory,
                onUpdateField = onUpdateField,
                onSelectCategory = onSelectAskCategory,
            )
        PulseComposeIntent.Recommend ->
            RecommendSection(
                title = state.kindName ?: "Recommend",
                fields = state.fields,
                rating = state.recommendRating,
                onUpdateField = onUpdateField,
                onSelectRating = onSelectRecommendRating,
            )
        PulseComposeIntent.Event ->
            EventSection(
                title = state.kindName ?: "Event",
                fields = state.fields,
                fromWords = state.shortPost != null,
                onUpdateField = onUpdateField,
            )
        PulseComposeIntent.Lost ->
            LostSection(
                title = state.kindName ?: "Lost & Found",
                fields = state.fields,
                kind = state.lostFoundKind,
                contactPref = state.lostFoundContactPref,
                isContactLocked = state.isIntentLocked,
                onUpdateField = onUpdateField,
                onSelectKind = onSelectLostFoundKind,
                onSelectContactPref = onSelectContactPref,
            )
        PulseComposeIntent.Announce ->
            when (state.composePurpose) {
                PulseComposePurpose.HeadsUp ->
                    HeadsUpSection(
                        title = state.kindName ?: "Heads Up",
                        fields = state.fields,
                        audience = state.announceAudience,
                        safetyKind = state.safetyAlertKind,
                        showAudience = !state.isFlowMode && !state.isIntentLocked,
                        onUpdateField = onUpdateField,
                        onSelectAudience = onSelectAnnounceAudience,
                        onSelectSafetyKind = onSelectSafetyAlertKind,
                    )
                PulseComposePurpose.Deal ->
                    DealSection(
                        title = state.kindName ?: "Deal",
                        fields = state.fields,
                        dealExpiresAt = state.dealExpiresAt,
                        onUpdateField = onUpdateField,
                        onSelectDealExpires = onSelectDealExpires,
                    )
                else ->
                    AnnounceSection(
                        fields = state.fields,
                        audience = state.announceAudience,
                        wording = announceWording(state),
                        showAudience = !state.isFlowMode && !state.isIntentLocked,
                        onUpdateField = onUpdateField,
                        onSelectAudience = onSelectAnnounceAudience,
                    )
            }
    }
}

@Composable
private fun AskSection(
    title: String,
    titleLabel: String,
    fields: Map<PulseComposeField, FormFieldState>,
    category: PulseAskCategory?,
    onUpdateField: (PulseComposeField, String) -> Unit,
    onSelectCategory: (PulseAskCategory) -> Unit,
) {
    FormFieldGroup(title) {
        FieldRow(
            field = PulseComposeField.Title,
            label = titleLabel,
            placeholder = "What do you need?",
            fields = fields,
            onUpdate = onUpdateField,
        )
        ChipRow(
            label = "Category",
            options = PulseAskCategory.entries.map { it.key to it.label },
            // No category: no chip is active.
            activeKey = category?.key.orEmpty(),
            identifierPrefix = "composePulseAskCategory",
            onSelect = { key -> onSelectCategory(PulseAskCategory.entries.first { it.key == key }) },
        )
        BodyEditor(
            label = "Details",
            placeholder = "Share what you're looking for…",
            fields = fields,
            onUpdate = onUpdateField,
        )
    }
}

@Composable
private fun RecommendSection(
    title: String,
    fields: Map<PulseComposeField, FormFieldState>,
    rating: Int,
    onUpdateField: (PulseComposeField, String) -> Unit,
    onSelectRating: (Int) -> Unit,
) {
    FormFieldGroup(title) {
        FieldRow(
            field = PulseComposeField.RecommendBusiness,
            label = "Business name",
            placeholder = "Search or type…",
            fields = fields,
            onUpdate = onUpdateField,
        )
        RatingPicker(rating = rating, onSelect = onSelectRating)
        BodyEditor(
            label = "Why you recommend it",
            placeholder = "Share your experience…",
            fields = fields,
            onUpdate = onUpdateField,
        )
    }
}

@Composable
private fun RatingPicker(
    rating: Int,
    onSelect: (Int) -> Unit,
) {
    val focusManager = LocalFocusManager.current
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Text(
            text = "Rating",
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextSecondary,
        )
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            for (value in 1..5) {
                Box(
                    modifier =
                        Modifier
                            .size(44.dp)
                            .clickable {
                                focusManager.clearFocus()
                                onSelect(value)
                            }
                            .testTag("composePulseRecommendStar_$value")
                            .semantics {
                                contentDescription = if (value == 1) "1 star" else "$value stars"
                            },
                    contentAlignment = Alignment.Center,
                ) {
                    PantopusIconImage(
                        icon = PantopusIcon.Star,
                        contentDescription = null,
                        size = 28.dp,
                        tint =
                            if (value <= rating) {
                                PantopusColors.warning
                            } else {
                                PantopusColors.appBorderStrong
                            },
                    )
                }
            }
        }
    }
}

@Composable
private fun EventSection(
    title: String,
    fields: Map<PulseComposeField, FormFieldState>,
    /** Opened from the short Post: the words written there stay first, and the title asks for something else. */
    fromWords: Boolean,
    onUpdateField: (PulseComposeField, String) -> Unit,
) {
    FormFieldGroup(title) {
        if (fromWords) EventDetails(fields, onUpdateField)
        FieldRow(
            field = PulseComposeField.Title,
            label = "Title",
            placeholder = if (fromWords) "Name the event" else "What's happening?",
            fields = fields,
            onUpdate = onUpdateField,
        )
        DateTimeRow(
            field = PulseComposeField.EventDate,
            label = "Date & time",
            optional = false,
            fields = fields,
            onUpdate = onUpdateField,
        )
        DateTimeRow(
            field = PulseComposeField.EventEndDate,
            label = "End time (optional)",
            fields = fields,
            onUpdate = onUpdateField,
        )
        PlaceFieldRow(
            field = PulseComposeField.EventLocation,
            label = "Location",
            placeholder = "Where?",
            fields = fields,
            onUpdate = onUpdateField,
        )
        if (!fromWords) EventDetails(fields, onUpdateField)
    }
}

@Composable
private fun EventDetails(
    fields: Map<PulseComposeField, FormFieldState>,
    onUpdateField: (PulseComposeField, String) -> Unit,
) {
    BodyEditor(
        label = "Details",
        placeholder = "Add anything attendees should know…",
        fields = fields,
        onUpdate = onUpdateField,
    )
}

@Composable
@Suppress("LongParameterList") // The form's title, its fields and what each choice does.
private fun LostSection(
    title: String,
    fields: Map<PulseComposeField, FormFieldState>,
    kind: PulseLostFoundKind,
    contactPref: PulseLostFoundContactPref,
    isContactLocked: Boolean,
    onUpdateField: (PulseComposeField, String) -> Unit,
    onSelectKind: (PulseLostFoundKind) -> Unit,
    onSelectContactPref: (PulseLostFoundContactPref) -> Unit,
) {
    FormFieldGroup(title) {
        LostFoundToggle(active = kind, onSelect = onSelectKind)
        BodyEditor(
            label = "Description",
            placeholder = "Describe the item…",
            fields = fields,
            onUpdate = onUpdateField,
        )
        PlaceFieldRow(
            field = PulseComposeField.LostLastSeenLocation,
            label = "Last seen location",
            placeholder = "Where?",
            fields = fields,
            onUpdate = onUpdateField,
        )
        DateRow(
            field = PulseComposeField.LostLastSeenDate,
            label = "Last seen date (optional)",
            allowFuture = false,
            allowPast = true,
            fields = fields,
            onUpdate = onUpdateField,
        )
        ChipRow(
            label = "How should people contact you?",
            options = PulseLostFoundContactPref.entries.map { it.key to it.label },
            activeKey = contactPref.key,
            identifierPrefix = "composePulseContactPref",
            isLocked = isContactLocked,
            onSelect = { key -> onSelectContactPref(PulseLostFoundContactPref.entries.first { it.key == key }) },
        )
        // Editing shows the saved number read-only (none saved, no field).
        if (contactPref == PulseLostFoundContactPref.Phone &&
            (!isContactLocked || fields[PulseComposeField.ContactPhone]?.value.orEmpty().isNotEmpty())
        ) {
            FieldRow(
                field = PulseComposeField.ContactPhone,
                label = "Phone number",
                placeholder = "(555) 555-0123",
                keyboardType = KeyboardType.Phone,
                enabled = !isContactLocked,
                fields = fields,
                onUpdate = onUpdateField,
            )
        }
        // The edit can't store a phone number, so the contact stays as posted, as on the web.
        if (isContactLocked) {
            Text(
                text = "Contact can't be changed after posting.",
                style = PantopusTextStyle.caption,
                color = PantopusColors.appTextSecondary,
                modifier = Modifier.testTag("composePulseContactLockedNote"),
            )
        }
    }
}

@Composable
private fun LostFoundToggle(
    active: PulseLostFoundKind,
    onSelect: (PulseLostFoundKind) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Text(
            text = "Type",
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextSecondary,
        )
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Radii.md))
                    .border(width = 1.dp, color = PantopusColors.appBorder, shape = RoundedCornerShape(Radii.md))
                    .selectableGroup(),
        ) {
            PulseLostFoundKind.entries.forEach { kind ->
                val isActive = kind == active
                Box(
                    modifier =
                        Modifier
                            .weight(1f)
                            .heightIn(min = 36.dp)
                            .background(if (isActive) PantopusColors.primary600 else PantopusColors.appSurface)
                            .selectable(selected = isActive, role = Role.RadioButton) { onSelect(kind) }
                            .testTag("composePulseLostFoundKind_${kind.key}")
                            .semantics { contentDescription = "${kind.label} item" },
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = kind.label,
                        style = PantopusTextStyle.small,
                        color =
                            if (isActive) {
                                PantopusColors.appTextInverse
                            } else {
                                PantopusColors.appText
                            },
                    )
                }
            }
        }
    }
}

@Composable
@Suppress("LongParameterList") // The form's title, its fields and what each choice does.
private fun HeadsUpSection(
    title: String,
    fields: Map<PulseComposeField, FormFieldState>,
    audience: PulseAnnounceAudience,
    safetyKind: PulseSafetyAlertKind?,
    showAudience: Boolean,
    onUpdateField: (PulseComposeField, String) -> Unit,
    onSelectAudience: (PulseAnnounceAudience) -> Unit,
    onSelectSafetyKind: (PulseSafetyAlertKind) -> Unit,
) {
    FormFieldGroup(title) {
        if (safetyKind == null) {
            Text(
                text = "Keep the current alert type, or choose a new one.",
                style = PantopusTextStyle.caption,
                color = PantopusColors.appTextSecondary,
            )
        }
        ChipRow(
            label = "Alert type",
            options = PulseSafetyAlertKind.entries.map { it.key to it.label },
            activeKey = safetyKind?.key.orEmpty(),
            identifierPrefix = "composePulseSafetyKind",
            onSelect = { key ->
                PulseSafetyAlertKind.fromKey(key)?.let(onSelectSafetyKind)
            },
        )
        FieldRow(
            field = PulseComposeField.Title,
            label = "Headline",
            placeholder = "What should people nearby know?",
            fields = fields,
            onUpdate = onUpdateField,
        )
        if (showAudience) {
            ChipRow(
                label = "Audience",
                options = PulseAnnounceAudience.entries.map { it.key to it.label },
                activeKey = audience.key,
                identifierPrefix = "composePulseAnnounceAudience",
                onSelect = { key -> onSelectAudience(PulseAnnounceAudience.entries.first { it.key == key }) },
            )
        }
        BodyEditor(
            label = "Details",
            placeholder = "Describe what happened…",
            fields = fields,
            onUpdate = onUpdateField,
        )
    }
}

@Composable
private fun AnnounceSection(
    fields: Map<PulseComposeField, FormFieldState>,
    audience: PulseAnnounceAudience,
    wording: AnnounceWording,
    showAudience: Boolean,
    onUpdateField: (PulseComposeField, String) -> Unit,
    onSelectAudience: (PulseAnnounceAudience) -> Unit,
) {
    FormFieldGroup(wording.title) {
        if (wording.showsHeadline) {
            FieldRow(
                field = PulseComposeField.Title,
                label = wording.headlineLabel,
                placeholder = "What's the news?",
                fields = fields,
                onUpdate = onUpdateField,
            )
        }
        if (showAudience) {
            ChipRow(
                label = "Audience",
                options = PulseAnnounceAudience.entries.map { it.key to it.label },
                activeKey = audience.key,
                identifierPrefix = "composePulseAnnounceAudience",
                onSelect = { key -> onSelectAudience(PulseAnnounceAudience.entries.first { it.key == key }) },
            )
        }
        BodyEditor(
            label = wording.bodyLabel,
            placeholder = wording.bodyPlaceholder,
            fields = fields,
            onUpdate = onUpdateField,
        )
    }
}

/** The plain post form's words: its title, whether it asks for a headline, and the text box's label and hint. */
private data class AnnounceWording(
    val title: String,
    val showsHeadline: Boolean,
    val bodyLabel: String,
    val bodyPlaceholder: String,
    val headlineLabel: String = "Headline",
)

private fun announceWording(state: PulseComposeContentState): AnnounceWording {
    val title = state.kindName ?: if (state.isNetworkTarget) "Post" else announceSectionTitle(state.composePurpose)
    // "Repost with your words" as a plain post: the words alone, no headline (the view-model's rule).
    if (state.quoted != null && state.composePurpose == null) {
        return AnnounceWording(title, showsHeadline = false, "Your words", "Say something about this post…")
    }
    val hint =
        if (state.isNetworkTarget) {
            "Share with your connections…"
        } else {
            state.composePurpose?.placeholder ?: "Share what people near you should know…"
        }
    return AnnounceWording(title, showsHeadline = true, "Details", hint, titleLabel(state, "Headline"))
}

/** A post that opened on its words needs no title ([PulseComposeViewModel.opensOnWords]). */
private fun titleLabel(
    state: PulseComposeContentState,
    name: String,
): String = if (state.shortPost == null) name else "$name (optional)"

private fun announceSectionTitle(purpose: PulseComposePurpose?): String =
    when (purpose) {
        PulseComposePurpose.LocalUpdate -> "Local Update"
        PulseComposePurpose.NeighborhoodWin -> "Local Win"
        PulseComposePurpose.VisitorGuide -> "Visitor Guide"
        else -> "Announcement"
    }

@Composable
private fun DealSection(
    title: String,
    fields: Map<PulseComposeField, FormFieldState>,
    dealExpiresAt: LocalDateTime?,
    onUpdateField: (PulseComposeField, String) -> Unit,
    onSelectDealExpires: (LocalDateTime) -> Unit,
) {
    FormFieldGroup(title) {
        FieldRow(
            field = PulseComposeField.Title,
            label = "Headline",
            placeholder = "What's the deal?",
            fields = fields,
            onUpdate = onUpdateField,
        )
        FieldRow(
            field = PulseComposeField.DealBusinessName,
            label = "Business (optional)",
            placeholder = "Who's offering it?",
            fields = fields,
            onUpdate = onUpdateField,
        )
        DealExpiryRow(value = dealExpiresAt, onSelect = onSelectDealExpires)
        BodyEditor(
            label = "Details",
            placeholder = "Describe the deal and where to find it…",
            fields = fields,
            onUpdate = onUpdateField,
        )
    }
}

/** A Deal's last calendar day. Existing network posts without one can add it. */
@Composable
private fun DealExpiryRow(
    value: LocalDateTime?,
    onSelect: (LocalDateTime) -> Unit,
) {
    val context = LocalContext.current
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Text(
            text = "Deal ends",
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextSecondary,
        )
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 44.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.appSurface)
                    .border(width = 1.dp, color = PantopusColors.appBorder, shape = RoundedCornerShape(Radii.md))
                    .clickable {
                        val today = LocalDate.now()
                        val shown = (value?.toLocalDate() ?: today.plusDays(7)).coerceAtLeast(today)
                        DatePickerDialog(
                            context,
                            { _, year, month, day -> onSelect(LocalDate.of(year, month + 1, day).atStartOfDay()) },
                            shown.year,
                            shown.monthValue - 1,
                            shown.dayOfMonth,
                        ).apply { datePicker.minDate = System.currentTimeMillis() }.show()
                    }
                    .padding(horizontal = Spacing.s3)
                    .testTag("composePulseField_dealExpires"),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = value?.toLocalDate()?.toString() ?: "Add expiry",
                style = PantopusTextStyle.body,
                color = PantopusColors.appText,
            )
        }
    }
}

@Composable
private fun PhotosSection(
    photos: List<PulseComposePhoto>,
    onPick: () -> Unit,
    onRemove: (String) -> Unit,
    onTakePhoto: (() -> Unit)? = null,
    /** A made-up-name post: the sentence that says it is words only, in place of the add tile; null keeps the tile. */
    wordsOnly: String? = null,
) {
    FormFieldGroup("Attachments (optional)") {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            if (photos.isNotEmpty() || wordsOnly == null) {
                PhotoStrip(photos, onPick, onRemove, onTakePhoto, showsAdd = wordsOnly == null)
            }
            Text(
                text = wordsOnly ?: "Up to $PULSE_COMPOSE_MAX_PHOTOS photos, videos, or PDFs. Tap an attachment to remove it.",
                style = PantopusTextStyle.caption,
                color = if (wordsOnly != null && photos.isNotEmpty()) PantopusColors.error else PantopusColors.appTextSecondary,
                modifier = if (wordsOnly != null) Modifier.testTag("penNameWordsOnly") else Modifier,
            )
        }
    }
}

/** What is attached, with the tile that adds more. */
@Composable
private fun PhotoStrip(
    photos: List<PulseComposePhoto>,
    onPick: () -> Unit,
    onRemove: (String) -> Unit,
    onTakePhoto: (() -> Unit)?,
    showsAdd: Boolean = true,
) {
    Row(modifier = Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        photos.forEach { photo ->
            PhotoThumbnail(photo = photo, onRemove = onRemove)
        }
        if (photos.size < PULSE_COMPOSE_MAX_PHOTOS && showsAdd) {
            AddPhotoMenu(onPick = onPick, onTakePhoto = onTakePhoto) { open -> AddPhotoTileFace(onClick = open) }
        }
    }
}

@Composable
private fun PhotoThumbnail(
    photo: PulseComposePhoto,
    onRemove: (String) -> Unit,
) {
    val bitmap = remember(photo.id) { if (photo.mimeType.startsWith("image/")) decodeImage(photo.data) else null }
    Box(
        modifier =
            Modifier
                .size(64.dp)
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.appSurfaceSunken)
                .clickable { onRemove(photo.id) }
                .testTag("composePulsePhotoThumb_${photo.id}"),
    ) {
        if (bitmap != null) {
            Image(
                bitmap = bitmap,
                contentDescription = "Photo",
                modifier = Modifier.fillMaxSize(),
                contentScale = ContentScale.Crop,
            )
        }
        if (bitmap == null) {
            Text(if (photo.mimeType == "application/pdf") "PDF" else "Video", modifier = Modifier.align(Alignment.Center))
        }
        Box(
            modifier =
                Modifier
                    .align(Alignment.TopEnd)
                    .padding(2.dp)
                    .size(18.dp)
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(PantopusColors.appText.copy(alpha = 0.7f)),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.X,
                contentDescription = "Remove attachment",
                size = 10.dp,
                strokeWidth = 2.5f,
                tint = PantopusColors.appTextInverse,
            )
        }
    }
}

private fun decodeImage(bytes: ByteArray): ImageBitmap? =
    runCatching {
        android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
    }.getOrNull()

/** "Add": a photo from the camera, or photos, videos and PDFs from the phone (a menu when there's a camera). */
@Composable
private fun AddPhotoMenu(
    onPick: () -> Unit,
    onTakePhoto: (() -> Unit)?,
    /** The form's tile, or the short Post's "Photo"; it calls what it is given when tapped. */
    face: @Composable (() -> Unit) -> Unit,
) {
    var showsMenu by remember { mutableStateOf(false) }
    Box {
        face { if (onTakePhoto != null) showsMenu = true else onPick() }
        DropdownMenu(expanded = showsMenu, onDismissRequest = { showsMenu = false }) {
            DropdownMenuItem(
                text = { Text("Take photo") },
                onClick = {
                    showsMenu = false
                    onTakePhoto?.invoke()
                },
                modifier = Modifier.testTag("composePulseAddPhotoCamera"),
            )
            DropdownMenuItem(
                text = { Text("Photos, videos, or PDFs") },
                onClick = {
                    showsMenu = false
                    onPick()
                },
                modifier = Modifier.testTag("composePulseAddPhotoFiles"),
            )
        }
    }
}

@Composable
private fun AddPhotoTileFace(onClick: () -> Unit) {
    Column(
        modifier =
            Modifier
                .size(64.dp)
                .clip(RoundedCornerShape(Radii.md))
                .border(width = 1.dp, color = PantopusColors.appBorderStrong, shape = RoundedCornerShape(Radii.md))
                .clickable(onClick = onClick)
                .testTag("composePulseAddPhoto")
                .semantics { contentDescription = "Add photo, video, or PDF" },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        PantopusIconImage(
            icon = PantopusIcon.Camera,
            contentDescription = null,
            size = 18.dp,
            strokeWidth = 2f,
            tint = PantopusColors.appTextSecondary,
        )
        Text(
            text = "Add",
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextSecondary,
        )
    }
}

/**
 * Instagram-style place tag — "Add location" opens the shared
 * PlacePickerSheet; a set tag renders name + address with a ✕ clear
 * button (the row itself re-opens the picker).
 */
@Composable
private fun LocationSection(
    tag: PostPlaceTag?,
    onAdd: () -> Unit,
    onClear: () -> Unit,
    note: PlaceCheckNote = PlaceCheckNote(),
) {
    FormFieldGroup("Location (optional)") { LocationRows(tag, onAdd, onClear, note) }
}

/** "Add location", or the place that was picked with what the Place check said about it. */
@Composable
private fun LocationRows(
    tag: PostPlaceTag?,
    onAdd: () -> Unit,
    onClear: () -> Unit,
    note: PlaceCheckNote,
) {
    if (tag == null) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 44.dp)
                    .clickable(onClick = onAdd)
                    .padding(horizontal = Spacing.s2)
                    .testTag("composePulseAddLocationRow")
                    .semantics { contentDescription = "Add location" },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(
                icon = PantopusIcon.MapPin,
                contentDescription = null,
                size = 18.dp,
                strokeWidth = 2f,
                tint = PantopusColors.appTextSecondary,
            )
            Text(
                text = "Add location",
                style = PantopusTextStyle.small,
                color = PantopusColors.appText,
                modifier = Modifier.weight(1f),
            )
            PantopusIconImage(
                icon = PantopusIcon.ChevronRight,
                contentDescription = null,
                size = 14.dp,
                strokeWidth = 2f,
                tint = PantopusColors.appTextMuted,
            )
        }
    } else {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 44.dp)
                    .clickable(onClick = onAdd)
                    .padding(horizontal = Spacing.s2)
                    .testTag("composePulseAddLocationRow"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(
                icon = PantopusIcon.MapPin,
                contentDescription = null,
                size = 18.dp,
                strokeWidth = 2f,
                tint = PantopusColors.primary600,
            )
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = tag.name,
                    style = PantopusTextStyle.small,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                )
                tag.address?.takeIf { it.isNotBlank() }?.let { address ->
                    Text(
                        text = address,
                        style = PantopusTextStyle.caption,
                        color = PantopusColors.appTextSecondary,
                    )
                }
            }
            Box(
                modifier =
                    Modifier
                        .size(28.dp)
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(PantopusColors.appSurfaceSunken)
                        .clickable(onClick = onClear)
                        .testTag("composePulseClearLocationButton")
                        .semantics { contentDescription = "Remove location" },
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.X,
                    contentDescription = null,
                    size = 14.dp,
                    strokeWidth = 2f,
                    tint = PantopusColors.appTextSecondary,
                )
            }
        }
        PlaceCheckNoteRow(note)
    }
}

private const val PHOTO_PLACED_NOTE =
    "Your photo was taken here, so you can post to this place. Your post will say \u201CPhoto taken here.\u201D"

/** What the Place check said about the tagged place, with the refused draft's way forward. */
private data class PlaceCheckNote(
    val warning: String? = null,
    val isPhotoPlaced: Boolean = false,
    /** The Sky: the photo doesn't pin the post ("The post shows only the area"). */
    val skyFloats: Boolean = false,
    val onShareWithConnections: (() -> Unit)? = null,
)

@Composable
private fun PlaceCheckNoteRow(note: PlaceCheckNote) {
    val warning = note.warning
    if (warning == null && !note.isPhotoPlaced) return
    Column(
        modifier =
            Modifier
                .padding(top = Spacing.s2)
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .background(if (warning != null) PantopusColors.warningBg else PantopusColors.successBg)
                .padding(Spacing.s3)
                .testTag(if (warning != null) "composePulseLocationEligibilityWarning" else "composePulsePhotoPlacedNote"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            PantopusIconImage(
                icon = if (warning != null) PantopusIcon.AlertCircle else PantopusIcon.Camera,
                contentDescription = null,
                size = 16.dp,
                strokeWidth = 2f,
                tint = if (warning != null) PantopusColors.warning else PantopusColors.success,
            )
            Text(
                text = warning ?: if (note.skyFloats) SkyWords.PHOTO_FLOATS else PHOTO_PLACED_NOTE,
                style = PantopusTextStyle.caption,
                color = if (warning != null) PantopusColors.appText else PantopusColors.success,
            )
        }
        val share = note.onShareWithConnections
        if (warning != null && share != null) {
            Text(
                text = "Share with your connections instead",
                style = PantopusTextStyle.caption.copy(fontWeight = FontWeight.SemiBold),
                color = PantopusColors.primary700,
                modifier =
                    Modifier
                        .padding(start = Spacing.s5)
                        .heightIn(min = 32.dp)
                        .clickable(onClick = share)
                        .testTag("composePulseShareWithConnections"),
            )
        }
    }
}

@Composable
private fun VisibilitySection(
    active: PulseComposeVisibility,
    onSelect: (PulseComposeVisibility) -> Unit,
    taggedPlace: String? = null,
) {
    FormFieldGroup("Who can see this") {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            PulseComposeVisibility.entries.forEach { option ->
                // A tagged place's neighbors are the people near that place, not near the author.
                val caption =
                    taggedPlace?.takeIf { option == PulseComposeVisibility.Neighbors && it.isNotBlank() }?.let { "People near $it" }
                VisibilityRow(option = option, isActive = option == active, onSelect = onSelect, caption = caption)
            }
        }
    }
}

@Composable
private fun VisibilityRow(
    option: PulseComposeVisibility,
    isActive: Boolean,
    onSelect: (PulseComposeVisibility) -> Unit,
    caption: String? = null,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 44.dp)
                .clickable { onSelect(option) }
                .padding(horizontal = Spacing.s2)
                .testTag("composePulseVisibility_${option.key}")
                .semantics { contentDescription = caption?.let { "${option.label}, $it" } ?: option.label },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Box(
            modifier =
                Modifier
                    .size(20.dp)
                    .clip(RoundedCornerShape(Radii.pill))
                    .border(
                        width = 2.dp,
                        color = if (isActive) PantopusColors.primary600 else PantopusColors.appBorderStrong,
                        shape = RoundedCornerShape(Radii.pill),
                    ),
            contentAlignment = Alignment.Center,
        ) {
            if (isActive) {
                Box(
                    modifier =
                        Modifier
                            .size(10.dp)
                            .clip(RoundedCornerShape(Radii.pill))
                            .background(PantopusColors.primary600),
                )
            }
        }
        Column {
            Text(
                text = option.label,
                style = PantopusTextStyle.body,
                color = PantopusColors.appText,
            )
            caption?.let {
                Text(text = it, style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary, maxLines = 1)
            }
        }
    }
}

// MARK: - Shared field helpers

/**
 * A "Where?" field that suggests addresses and places as it is typed, near the person's home (FASTVERIFY section 11);
 * a pick fills the line, and any place can still be typed.
 */
@Composable
private fun PlaceFieldRow(
    field: PulseComposeField,
    label: String,
    placeholder: String,
    fields: Map<PulseComposeField, FormFieldState>,
    onUpdate: (PulseComposeField, String) -> Unit,
) {
    val suggestions = rememberAddressSuggestions(streetOnly = false)
    FieldRow(
        field = field,
        label = label,
        placeholder = placeholder,
        fields = fields,
        onUpdate = { changed, value ->
            onUpdate(changed, value)
            suggestions?.onTextChanged(value)
        },
    )
    AddressSuggestionList(suggestions, testTagPrefix = "pulseCompose.${field.name}.suggestion", keepAboveKeyboard = true) { picked ->
        onUpdate(field, picked.oneLine())
    }
}

@Composable
private fun FieldRow(
    field: PulseComposeField,
    label: String,
    fields: Map<PulseComposeField, FormFieldState>,
    onUpdate: (PulseComposeField, String) -> Unit,
    placeholder: String = "",
    keyboardType: KeyboardType = KeyboardType.Text,
    enabled: Boolean = true,
) {
    val snapshot = fields[field] ?: FormFieldState(id = field.key)
    val state =
        when {
            snapshot.error != null -> PantopusFieldState.Error(snapshot.error.orEmpty())
            snapshot.touched && snapshot.isDirty -> PantopusFieldState.Valid
            else -> PantopusFieldState.Default
        }
    PantopusTextField(
        label = label,
        value = snapshot.value,
        onValueChange = { onUpdate(field, it) },
        placeholder = placeholder,
        state = state,
        keyboardType = keyboardType,
        fieldTestTag = "composePulseField_${field.key}",
        enabled = enabled,
    )
}

@Composable
private fun BodyEditor(
    label: String,
    placeholder: String,
    fields: Map<PulseComposeField, FormFieldState>,
    onUpdate: (PulseComposeField, String) -> Unit,
    /** The short Post's: taller, its name left to the screen reader, and the keyboard up as it opens. */
    isShort: Boolean = false,
) {
    val onEditingEnded = LocalPulseBodyEditingEnded.current
    val focus = remember { FocusRequester() }
    var hasOpened by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        if (isShort && !hasOpened) {
            hasOpened = true
            focus.requestFocus()
        }
    }
    val snapshot = fields[PulseComposeField.Body] ?: FormFieldState(id = PulseComposeField.Body.key)
    // Named like PantopusTextField, so a screen reader hears what the field is for.
    Column(
        modifier =
            Modifier.semantics {
                contentDescription = snapshot.error?.let { "$label, error: $it" } ?: label
            },
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        if (!isShort) {
            Text(
                text = label,
                style = PantopusTextStyle.caption,
                color = PantopusColors.appTextSecondary,
            )
        }
        Box(
            modifier =
                Modifier
                    .keepsKeyboard()
                    .fillMaxWidth()
                    .heightIn(min = if (isShort) 132.dp else 96.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.appSurface)
                    .border(
                        width = 1.dp,
                        color = if (snapshot.error != null) PantopusColors.error else PantopusColors.appBorder,
                        shape = RoundedCornerShape(Radii.md),
                    ).padding(Spacing.s3)
                    .testTag("composePulseField_body"),
        ) {
            BasicTextField(
                value = snapshot.value,
                onValueChange = { onUpdate(PulseComposeField.Body, it) },
                textStyle =
                    TextStyle(
                        color = PantopusColors.appText,
                        fontSize = PantopusTextStyle.body.fontSize,
                    ),
                cursorBrush = SolidColor(PantopusColors.primary600),
                // Enter starts a new line, as on iPhone and the web; Back or a tap beside the box puts the keyboard away.
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Default),
                // RN runs the pre-post safety precheck on body blur
                // (`PostComposerModal.tsx:801`).
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .focusRequester(focus)
                        .onFocusChanged { if (!it.isFocused) onEditingEnded() },
                // The placeholder sits inside the field, so it's read with the field.
                decorationBox = { inner ->
                    if (snapshot.value.isEmpty()) {
                        Text(
                            text = placeholder,
                            style = PantopusTextStyle.body,
                            color = PantopusColors.appTextMuted,
                        )
                    }
                    inner()
                },
            )
        }
        if (snapshot.error != null) {
            Text(
                text = snapshot.error.orEmpty(),
                style = PantopusTextStyle.caption,
                color = PantopusColors.error,
            )
        }
    }
}

@Composable
private fun DateRow(
    field: PulseComposeField,
    label: String,
    allowFuture: Boolean,
    allowPast: Boolean,
    fields: Map<PulseComposeField, FormFieldState>,
    onUpdate: (PulseComposeField, String) -> Unit,
) {
    val context = LocalContext.current
    val snapshot = fields[field] ?: FormFieldState(id = field.key)
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Text(
            text = label,
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextSecondary,
        )
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 44.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.appSurface)
                    .border(
                        width = 1.dp,
                        color = if (snapshot.error != null) PantopusColors.error else PantopusColors.appBorder,
                        shape = RoundedCornerShape(Radii.md),
                    ).clickable {
                        // Opens on the field's day when it has one (a post being edited), else today.
                        val shown = runCatching { LocalDate.parse(snapshot.value) }.getOrNull() ?: LocalDate.now()
                        DatePickerDialog(
                            context,
                            { _, year, month, day ->
                                // ISO digits whatever the phone's language, as the field and validator expect.
                                onUpdate(field, LocalDate.of(year, month + 1, day).toString())
                            },
                            shown.year,
                            shown.monthValue - 1,
                            shown.dayOfMonth,
                        ).apply {
                            if (!allowFuture) datePicker.maxDate = System.currentTimeMillis()
                            if (!allowPast) datePicker.minDate = System.currentTimeMillis()
                        }.show()
                    }.padding(horizontal = Spacing.s3)
                    .testTag("composePulseField_${field.key}")
                    .semantics { contentDescription = "$label, ${snapshot.value.ifEmpty { "not set" }}" },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = if (snapshot.value.isEmpty()) "Tap to pick" else snapshot.value,
                style = PantopusTextStyle.body,
                color =
                    if (snapshot.value.isEmpty()) PantopusColors.appTextMuted else PantopusColors.appText,
                modifier = Modifier.weight(1f).clearAndSetSemantics {},
            )
            if (snapshot.value.isNotEmpty()) {
                Text(
                    text = "Clear",
                    style = PantopusTextStyle.caption,
                    color = PantopusColors.primary600,
                    modifier =
                        Modifier
                            .clickable { onUpdate(field, "") }
                            .padding(start = Spacing.s2)
                            .testTag("composePulseField_${field.key}_clear"),
                )
            }
        }
        if (snapshot.error != null) {
            Text(
                text = snapshot.error.orEmpty(),
                style = PantopusTextStyle.caption,
                color = PantopusColors.error,
            )
        }
    }
}

/**
 * Date+time row backed by [FutureDateTimePickerDialogs], for an event's
 * start and its end. The field stores the picker-emitted
 * `yyyy-MM-dd HH:mm` shape; a Clear affordance empties it back out.
 * An [optional] row (the end) fades while empty; the start stays solid,
 * as on iOS.
 */
@Composable
private fun DateTimeRow(
    field: PulseComposeField,
    label: String,
    fields: Map<PulseComposeField, FormFieldState>,
    onUpdate: (PulseComposeField, String) -> Unit,
    optional: Boolean = true,
) {
    val snapshot = fields[field] ?: FormFieldState(id = field.key)
    var showPicker by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(
                text = label,
                style = PantopusTextStyle.caption,
                color = PantopusColors.appTextSecondary,
                modifier = Modifier.weight(1f),
            )
            if (snapshot.value.isNotEmpty()) {
                Text(
                    text = "Clear",
                    style = PantopusTextStyle.caption,
                    color = PantopusColors.primary600,
                    modifier =
                        Modifier
                            .clickable { onUpdate(field, "") }
                            .padding(start = Spacing.s2)
                            .testTag("composePulseField_${field.key}_clear"),
                )
            }
        }
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 44.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.appSurface)
                    .border(
                        width = 1.dp,
                        color = if (snapshot.error != null) PantopusColors.error else PantopusColors.appBorder,
                        shape = RoundedCornerShape(Radii.md),
                    ).clickable { showPicker = true }
                    .padding(horizontal = Spacing.s3)
                    .alpha(if (optional && snapshot.value.isEmpty()) 0.65f else 1f)
                    .testTag("composePulseField_${field.key}")
                    .semantics { contentDescription = "$label, ${snapshot.value.ifEmpty { "not set" }}" },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = if (snapshot.value.isEmpty()) "Tap to pick" else snapshot.value,
                style = PantopusTextStyle.body,
                color =
                    if (snapshot.value.isEmpty()) PantopusColors.appTextMuted else PantopusColors.appText,
                modifier = Modifier.clearAndSetSemantics {},
            )
        }
        if (snapshot.error != null) {
            Text(
                text = snapshot.error.orEmpty(),
                style = PantopusTextStyle.caption,
                color = PantopusColors.error,
            )
        }
    }
    if (showPicker) {
        FutureDateTimePickerDialogs(
            initial = parsePickerDateTime(snapshot.value),
            onPicked = { picked ->
                showPicker = false
                onUpdate(field, formatPickerDateTime(picked))
            },
            onDismiss = { showPicker = false },
        )
    }
}

/** Encode a [LocalDateTime] as the picker-emitted `yyyy-MM-dd HH:mm` shape. */
private fun formatPickerDateTime(value: LocalDateTime): String =
    "%04d-%02d-%02d %02d:%02d".format(
        value.year,
        value.monthValue,
        value.dayOfMonth,
        value.hour,
        value.minute,
    )

/** Reverse of [formatPickerDateTime]; null for empty/unparsable values. */
private fun parsePickerDateTime(raw: String): LocalDateTime? {
    val trimmed = raw.trim()
    if (trimmed.isEmpty()) return null
    return runCatching { LocalDateTime.parse(trimmed.replaceFirst(" ", "T")) }.getOrNull()
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ChipRow(
    label: String,
    options: List<Pair<String, String>>,
    activeKey: String,
    identifierPrefix: String,
    onSelect: (String) -> Unit,
    /** Shows the choice without letting it change, like the post type when editing. */
    isLocked: Boolean = false,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Text(
            text = label,
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextSecondary,
        )
        // Wraps onto more lines at large text sizes, so every choice stays visible and reachable.
        FlowRow(
            modifier = Modifier.selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            options.forEach { (key, displayLabel) ->
                val isActive = key == activeKey
                Box(
                    modifier =
                        Modifier
                            .alpha(if (isLocked && !isActive) 0.4f else 1f)
                            .heightIn(min = 30.dp)
                            .clip(RoundedCornerShape(Radii.pill))
                            .background(if (isActive) PantopusColors.primary600 else PantopusColors.appSurface)
                            .border(
                                width = 1.dp,
                                color = if (isActive) Color.Transparent else PantopusColors.appBorder,
                                shape = RoundedCornerShape(Radii.pill),
                            )
                            .selectable(selected = isActive, enabled = !isLocked, role = Role.RadioButton) { onSelect(key) }
                            .padding(horizontal = Spacing.s3, vertical = Spacing.s1)
                            .testTag("${identifierPrefix}_$key")
                            .semantics { contentDescription = displayLabel },
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = displayLabel,
                        style = PantopusTextStyle.small,
                        color =
                            if (isActive) {
                                PantopusColors.appTextInverse
                            } else {
                                PantopusColors.appTextStrong
                            },
                        maxLines = 1,
                        softWrap = false,
                    )
                }
            }
        }
    }
}

/**
 * Shimmer skeleton shown while the edit-mode prefill is in flight.
 * Mirrors the loaded geometry so layout doesn't jump on resolve.
 */
@Composable
private fun PulseComposePrefillSkeleton() {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4)
                .testTag("composePulsePrefillSkeleton"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s5),
    ) {
        Shimmer(width = 220.dp, height = 16.dp, cornerRadius = Radii.sm)
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Shimmer(width = 64.dp, height = 32.dp, cornerRadius = Radii.pill)
            Shimmer(width = 80.dp, height = 32.dp, cornerRadius = Radii.pill)
            Shimmer(width = 72.dp, height = 32.dp, cornerRadius = Radii.pill)
        }
        Shimmer(width = 160.dp, height = 16.dp, cornerRadius = Radii.sm)
        Shimmer(width = 320.dp, height = 44.dp, cornerRadius = Radii.md)
        Shimmer(width = 100.dp, height = 16.dp, cornerRadius = Radii.sm)
        Shimmer(width = 320.dp, height = 96.dp, cornerRadius = Radii.md)
    }
}

/**
 * Error state shown when the edit-mode prefill fetch fails. Pairs the
 * message with a retry CTA wired back to `loadForEdit`.
 */
@Composable
private fun PulseComposePrefillErrorView(
    message: String,
    onRetry: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4)
                .testTag("composePulsePrefillError"),
    ) {
        EmptyState(
            icon = PantopusIcon.AlertCircle,
            headline = "Couldn't load this post",
            subcopy = message,
            ctaTitle = "Try again",
            onCta = onRetry,
        )
    }
}
