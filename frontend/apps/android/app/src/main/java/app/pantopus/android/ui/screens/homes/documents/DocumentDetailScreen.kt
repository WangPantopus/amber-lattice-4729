@file:Suppress(
    "PackageNaming",
    "LongMethod",
    "MagicNumber",
    "LongParameterList",
    "MatchingDeclarationName",
)

package app.pantopus.android.ui.screens.homes.documents

import android.content.ClipData
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.security.SecureScreenEffect
import app.pantopus.android.data.api.models.homes.HomeDocumentDto
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastAppearance
import app.pantopus.android.ui.components.toastDurationMillis
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailShell
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.SubcomposeAsyncImage
import coil.request.CachePolicy
import coil.request.ImageRequest
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okio.ByteString
import java.io.File

/**
 * P2.10 — Document detail. Reads the document via the existing list
 * endpoint (no GET-by-id on the backend today), renders a header card,
 * a preview pane (PDF / image / unsupported), a metadata grid, and a
 * sticky footer with the four design actions.
 */
@Composable
fun DocumentDetailScreen(
    onBack: () -> Unit,
    viewModel: DocumentDetailViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val toast by viewModel.toast.collectAsStateWithLifecycle()
    val shouldDismiss by viewModel.shouldDismiss.collectAsStateWithLifecycle()
    val replacementFile by viewModel.replacementFile.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val scope = rememberCoroutineScope()
    val exports = remember { mutableListOf<File>() }
    var showDeleteConfirm by remember { mutableStateOf(false) }
    var showReplacementConfirm by remember { mutableStateOf(false) }
    val replacementPicker = rememberDocumentReplacementPicker(viewModel)
    LaunchedEffect(replacementFile) { showReplacementConfirm = replacementFile != null }

    DisposableEffect(lifecycle) {
        val observer =
            LifecycleEventObserver { _, event ->
                if (event == Lifecycle.Event.ON_STOP) viewModel.clearContent()
                if (event == Lifecycle.Event.ON_START) viewModel.load()
            }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            viewModel.clearContent()
            exports.forEach { it.deleteRecursively() }
        }
    }
    LaunchedEffect(Unit) { viewModel.load() }

    LaunchedEffect(shouldDismiss) {
        if (shouldDismiss) {
            viewModel.acknowledgeDismiss()
            onBack()
        }
    }
    LaunchedEffect(state) {
        if (state is DocumentDetailUiState.Error || (state as? DocumentDetailUiState.Loaded)?.isMutating == true) {
            exports.forEach { it.deleteRecursively() }
            exports.clear()
        }
    }

    LaunchedEffect(toast) {
        if (toast != null) {
            delay(toastDurationMillis(toast?.text.orEmpty(), minimumMillis = 2_500))
            viewModel.dismissToast()
        }
    }

    SecureScreenEffect()

    Box(
        modifier =
            Modifier
                .fillMaxSize()
                .background(PantopusColors.appBg)
                .testTag("documentDetail"),
    ) {
        Column(Modifier.fillMaxSize()) {
            when (val current = state) {
                DocumentDetailUiState.Loading -> LoadingShell(onBack = onBack)
                is DocumentDetailUiState.Loaded ->
                    LoadedShell(
                        dto = current.document,
                        content = current.content,
                        isMutating = current.isMutating,
                        canManage = current.canManage,
                        onBack = onBack,
                        onOpenExternally = {
                            viewModel.export { dto, bytes -> scope.launch { exportDocument(context, dto, bytes, false, exports) } }
                        },
                        onShare = {
                            viewModel.export { dto, bytes -> scope.launch { exportDocument(context, dto, bytes, true, exports) } }
                        },
                        onReplace = { if (viewModel.beginReplacement()) replacementPicker.launch(ALLOWED_UPLOAD_MIMES) },
                        onDelete = { showDeleteConfirm = true },
                    )
                is DocumentDetailUiState.Error ->
                    ErrorShell(
                        headline = current.headline,
                        message = current.message,
                        onBack = onBack,
                        onRetry = { viewModel.load() },
                    )
            }
        }
        toast?.let { value ->
            Toast(
                text = value.text,
                appearance =
                    ToastAppearance(
                        background = if (value.isError) PantopusColors.error else PantopusColors.success,
                        foreground = PantopusColors.appTextInverse,
                        textStyle = PantopusTextStyle.small,
                    ),
                modifier =
                    Modifier
                        .align(Alignment.BottomCenter)
                        .padding(bottom = Spacing.s12),
            )
        }
    }

    if (showReplacementConfirm) {
        AlertDialog(
            onDismissRequest = {
                showReplacementConfirm = false
                viewModel.cancelReplacement()
            },
            title = { Text("Replace this file?") },
            text = { Text("The document link and details will stay the same.") },
            confirmButton = {
                TextButton(onClick = {
                    showReplacementConfirm = false
                    viewModel.replace()
                }) { Text("Replace file") }
            },
            dismissButton = {
                TextButton(onClick = {
                    showReplacementConfirm = false
                    viewModel.cancelReplacement()
                }) { Text("Cancel") }
            },
        )
    }

    if (showDeleteConfirm) {
        AlertDialog(
            onDismissRequest = { showDeleteConfirm = false },
            title = { Text("Delete this document?") },
            text = { Text("The file will be removed from this home's vault.") },
            confirmButton = {
                TextButton(onClick = {
                    showDeleteConfirm = false
                    viewModel.delete()
                }) {
                    Text("Delete", color = PantopusColors.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { showDeleteConfirm = false }) {
                    Text("Cancel")
                }
            },
        )
    }
}

/** Read only the selected file; the view-model enforces size and cancellation. */
@Composable
private fun rememberDocumentReplacementPicker(
    viewModel: DocumentDetailViewModel,
): androidx.activity.compose.ManagedActivityResultLauncher<Array<String>, android.net.Uri?> {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    return rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) {
            viewModel.cancelReplacement()
        } else {
            val resolver = context.contentResolver
            val mime = runCatching { resolver.getType(uri) }.getOrNull()
            val filename =
                runCatching {
                    resolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                        if (cursor.moveToFirst()) cursor.getString(0) else null
                    }
                }.getOrNull() ?: "document"
            scope.launch { viewModel.readReplacement(filename, mime) { resolver.openInputStream(uri) } }
        }
    }
}

// MARK: - Shells

@Composable
private fun LoadingShell(onBack: () -> Unit) {
    ContentDetailShell(
        title = "Document",
        onBack = onBack,
        header = {
            Column(
                modifier = Modifier.padding(horizontal = Spacing.s4),
                verticalArrangement = Arrangement.spacedBy(Spacing.s3),
            ) {
                Shimmer(width = 320.dp, height = 60.dp, cornerRadius = Radii.lg)
                Shimmer(width = 320.dp, height = 260.dp, cornerRadius = Radii.lg)
            }
        },
        body = {
            Column(
                modifier = Modifier.padding(horizontal = Spacing.s4),
                verticalArrangement = Arrangement.spacedBy(Spacing.s3),
            ) {
                repeat(3) {
                    Shimmer(width = 320.dp, height = 56.dp, cornerRadius = Radii.md)
                }
            }
        },
    )
}

@Composable
private fun ErrorShell(
    headline: String,
    message: String,
    onBack: () -> Unit,
    onRetry: () -> Unit,
) {
    ContentDetailShell(
        title = "Document",
        onBack = onBack,
        header = { Spacer(Modifier.height(Spacing.s0)) },
        body = {
            Column(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .padding(Spacing.s5),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.AlertCircle,
                    contentDescription = null,
                    size = 32.dp,
                    tint = PantopusColors.appTextMuted,
                )
                Text(
                    text = headline,
                    style = PantopusTextStyle.body,
                    color = PantopusColors.appText,
                )
                Text(
                    text = message,
                    style = PantopusTextStyle.caption,
                    color = PantopusColors.appTextSecondary,
                )
                TextButton(onClick = onRetry) { Text("Try again") }
            }
        },
    )
}

@Composable
private fun LoadedShell(
    dto: HomeDocumentDto,
    content: ByteString?,
    isMutating: Boolean,
    canManage: Boolean,
    onBack: () -> Unit,
    onOpenExternally: () -> Unit,
    onShare: () -> Unit,
    onReplace: () -> Unit,
    onDelete: () -> Unit,
) {
    val fileType = remember(dto) { DocumentFileType.fromMime(dto.mimeType, dto.title) }
    val category = remember(dto) { DocumentCategory.fromDocType(dto.docType) }
    val projection =
        remember(dto) {
            DocumentsViewModel.project(dto, java.time.Instant.now())
        }
    val tags = remember(dto) { parseTags(dto.details ?: emptyMap()) }
    val linkedEntity = remember(dto) { parseLinkedEntity(dto.details ?: emptyMap()) }

    Box(modifier = Modifier.fillMaxSize()) {
        ContentDetailShell(
            title = "Document",
            onBack = onBack,
            header = {
                HeaderCard(
                    dto = dto,
                    fileType = fileType,
                    category = category,
                    modifier = Modifier.padding(horizontal = Spacing.s4),
                )
            },
            body = {
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.s4)) {
                    PreviewPane(
                        bytes = content,
                        fileType = fileType,
                        hasFile = dto.contentUrl != null,
                        onOpenExternally = onOpenExternally,
                        modifier = Modifier.padding(horizontal = Spacing.s4),
                    )
                    MetadataGrid(
                        dto = dto,
                        projection = projection,
                        modifier = Modifier.padding(horizontal = Spacing.s4),
                    )
                    if (tags.isNotEmpty()) {
                        TagsRow(tags = tags, modifier = Modifier.padding(horizontal = Spacing.s4))
                    }
                    linkedEntity?.let {
                        LinkedToCard(link = it, modifier = Modifier.padding(horizontal = Spacing.s4))
                    }
                    Spacer(Modifier.height(80.dp))
                }
            },
        )
        StickyActionFooter(
            isMutating = isMutating,
            hasFile = content != null,
            canReplace = dto.fileVersion != null,
            canManage = canManage,
            onOpenExternally = onOpenExternally,
            onShare = onShare,
            onReplace = onReplace,
            onDelete = onDelete,
            modifier = Modifier.align(Alignment.BottomCenter),
        )
    }
}

// MARK: - Header

@Composable
private fun HeaderCard(
    dto: HomeDocumentDto,
    fileType: DocumentFileType,
    category: DocumentCategory,
    modifier: Modifier = Modifier,
) {
    val sizeLabel = remember(dto) { formatBytes(dto.sizeBytes) }
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorderSubtle, RoundedCornerShape(Radii.lg))
                .padding(Spacing.s4),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        FileTypeTile(fileType = fileType, width = 48.dp, height = 56.dp)
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Text(
                text = dto.title,
                style = PantopusTextStyle.h3,
                color = PantopusColors.appText,
                modifier =
                    Modifier
                        .semantics { heading() }
                        .testTag("documentDetailTitle"),
            )
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                CategoryBadge(category = category)
                if (!sizeLabel.isNullOrEmpty()) {
                    Text(
                        text = sizeLabel,
                        style = PantopusTextStyle.caption,
                        color = PantopusColors.appTextSecondary,
                    )
                }
            }
        }
    }
}

@Composable
private fun CategoryBadge(category: DocumentCategory) {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(category.background)
                .padding(horizontal = Spacing.s2, vertical = Spacing.s1)
                .semantics { contentDescription = "Category ${category.label}" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(
            icon = category.icon,
            contentDescription = null,
            size = Radii.lg,
            tint = category.foreground,
        )
        Text(
            text = category.label,
            style = PantopusTextStyle.caption,
            fontWeight = FontWeight.SemiBold,
            color = category.foreground,
        )
    }
}

// MARK: - Preview pane

@Composable
private fun PreviewPane(
    bytes: ByteString?,
    fileType: DocumentFileType,
    hasFile: Boolean,
    onOpenExternally: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val rendersFile =
        bytes != null && fileType in setOf(DocumentFileType.Pdf, DocumentFileType.Scan, DocumentFileType.Image)
    Box(
        modifier =
            modifier
                .fillMaxWidth()
                // A rendered file fills a fixed frame. The "Preview not supported" fallback may grow past it at large
                // text sizes, where a fixed frame cut off its Open externally label.
                .then(if (rendersFile) Modifier.height(260.dp) else Modifier.heightIn(min = 260.dp))
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurfaceSunken)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .testTag("documentDetailPreview"),
        contentAlignment = Alignment.Center,
    ) {
        when {
            bytes != null && (fileType == DocumentFileType.Pdf || fileType == DocumentFileType.Scan) ->
                PdfPreview(bytes = bytes)
            bytes != null && fileType == DocumentFileType.Image ->
                ImagePreview(bytes = bytes, onOpenExternally = onOpenExternally)
            // A document saved with details only has no file for another app to open.
            else -> UnsupportedPreview(fileType = fileType, onOpenExternally = onOpenExternally.takeIf { hasFile })
        }
    }
}

@Composable
private fun PdfPreview(bytes: ByteString) {
    val context = LocalContext.current
    val preview by produceState<Pair<Boolean, Bitmap?>>(initialValue = false to null, key1 = bytes) {
        value = true to withContext(Dispatchers.IO) { renderFirstPage(context, bytes) }
    }
    val bitmap = preview.second
    if (!preview.first) {
        CircularProgressIndicator(
            color = PantopusColors.primary600,
            modifier = Modifier.size(28.dp),
        )
    } else if (bitmap != null) {
        Image(
            bitmap = bitmap.asImageBitmap(),
            contentDescription = "PDF preview",
            modifier = Modifier.fillMaxSize(),
            contentScale = ContentScale.Fit,
        )
    } else {
        Text("Preview unavailable", style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary)
    }
}

@Composable
private fun ImagePreview(
    bytes: ByteString,
    onOpenExternally: () -> Unit,
) {
    SubcomposeAsyncImage(
        model =
            ImageRequest.Builder(LocalContext.current).data(bytes.toByteArray())
                .memoryCachePolicy(CachePolicy.DISABLED).diskCachePolicy(CachePolicy.DISABLED).build(),
        contentDescription = "Image preview",
        modifier = Modifier.fillMaxSize(),
        contentScale = ContentScale.Fit,
        loading = {
            CircularProgressIndicator(
                color = PantopusColors.primary600,
                modifier = Modifier.size(28.dp),
            )
        },
        error = {
            // The bytes arrived but don't decode here; another app may still open them.
            UnsupportedPreview(fileType = DocumentFileType.Image, onOpenExternally = onOpenExternally)
        },
    )
}

/** With no [onOpenExternally], the document has no file: it says so and offers nothing to open. */
@Composable
private fun UnsupportedPreview(
    fileType: DocumentFileType,
    onOpenExternally: (() -> Unit)?,
) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        modifier = Modifier.padding(Spacing.s5),
    ) {
        FileTypeTile(fileType = fileType, width = 56.dp, height = 68.dp)
        Text(
            text = if (onOpenExternally != null) "Preview not supported" else "No file attached",
            style = PantopusTextStyle.body,
            color = PantopusColors.appText,
        )
        Text(
            text =
                if (onOpenExternally != null) {
                    "Open the file in another app to view its contents."
                } else {
                    "This document has details only, so there's nothing to open."
                },
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextSecondary,
        )
        if (onOpenExternally != null) {
            Row(
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(PantopusColors.appSurface)
                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                        .clickable(onClick = onOpenExternally)
                        .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                        .testTag("documentDetailPreviewOpenExternally"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.ExternalLink,
                    contentDescription = null,
                    size = 14.dp,
                    tint = PantopusColors.primary600,
                )
                Text(
                    text = "Open externally",
                    style = PantopusTextStyle.caption,
                    color = PantopusColors.primary600,
                )
            }
        }
    }
}

// MARK: - Metadata grid

@Composable
private fun MetadataGrid(
    dto: HomeDocumentDto,
    projection: DocumentRowProjection,
    modifier: Modifier = Modifier,
) {
    // A member who deleted their account leaves the document with the household.
    val uploadedBy =
        if (dto.createdBy == null) {
            "Former member"
        } else {
            // The server's display name; never the raw user id.
            dto.uploadedByName?.takeIf { it.isNotEmpty() }
                ?: dto.details?.get("uploaded_by")?.takeIf { it.isNotEmpty() }
                ?: "—"
        }
    // The day alone: the "Uploaded by" row above already names the uploader.
    val uploadedLabel = DocumentsViewModel.uploadedDayLabel(dto) ?: "—"
    val visibility =
        when (dto.visibility) {
            "managers" -> "Managers and owners"
            "members" -> "All members"
            "private" -> "Private"
            "public" -> "Public"
            else -> dto.visibility?.replaceFirstChar { it.uppercase() } ?: "—"
        }
    val sizeLabel = remember(dto) { formatBytes(dto.sizeBytes) }
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorderSubtle, RoundedCornerShape(Radii.lg)),
    ) {
        MetaRow(label = "Uploaded by", value = uploadedBy)
        Divider()
        MetaRow(label = "Uploaded", value = uploadedLabel)
        projection.expiresLabel?.let {
            Divider()
            MetaRow(
                label = "Expires",
                value = it,
                valueIsWarning = projection.expiresUrgent,
            )
        }
        Divider()
        MetaRow(label = "Visibility", value = visibility)
        sizeLabel?.let {
            Divider()
            MetaRow(label = "Size", value = it)
        }
    }
}

@Composable
private fun MetaRow(
    label: String,
    value: String,
    valueIsWarning: Boolean = false,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
                .semantics { contentDescription = "$label $value" },
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text(
            text = label,
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextSecondary,
            modifier = Modifier.width(110.dp),
        )
        Text(
            text = value,
            style = PantopusTextStyle.body,
            color = if (valueIsWarning) PantopusColors.warning else PantopusColors.appText,
            modifier = Modifier.weight(1f),
        )
    }
}

@Composable
private fun Divider() {
    HorizontalDivider(color = PantopusColors.appBorderSubtle, thickness = 1.dp)
}

// MARK: - Tags + linked

@Composable
private fun TagsRow(
    tags: List<String>,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier.testTag("documentDetailTags"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            text = "TAGS",
            style = PantopusTextStyle.overline,
            color = PantopusColors.appTextSecondary,
        )
        LazyRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            items(tags, key = { it }) { tag ->
                Text(
                    text = tag,
                    style = PantopusTextStyle.caption,
                    color = PantopusColors.appText,
                    modifier =
                        Modifier
                            .clip(RoundedCornerShape(Radii.pill))
                            .background(PantopusColors.appSurface)
                            .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                            .padding(horizontal = Spacing.s2, vertical = Spacing.s1),
                )
            }
        }
    }
}

@Composable
private fun LinkedToCard(
    link: DocumentLinkedEntity,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier.testTag("documentDetailLinkedTo"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            text = "LINKED TO",
            style = PantopusTextStyle.overline,
            color = PantopusColors.appTextSecondary,
        )
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorderSubtle, RoundedCornerShape(Radii.md))
                    .padding(Spacing.s3),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(
                icon = link.kind.icon,
                contentDescription = null,
                size = Radii.xl,
                tint = PantopusColors.home,
            )
            Column {
                Text(
                    text = link.title,
                    style = PantopusTextStyle.body,
                    color = PantopusColors.appText,
                )
                Text(
                    text = link.kind.label,
                    style = PantopusTextStyle.caption,
                    color = PantopusColors.appTextSecondary,
                )
            }
        }
    }
}

// MARK: - Sticky footer

@Composable
private fun StickyActionFooter(
    isMutating: Boolean,
    hasFile: Boolean,
    canReplace: Boolean,
    canManage: Boolean,
    onOpenExternally: () -> Unit,
    onShare: () -> Unit,
    onReplace: () -> Unit,
    onDelete: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxWidth()) {
        HorizontalDivider(color = PantopusColors.appBorderSubtle, thickness = 1.dp)
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .background(PantopusColors.appSurface)
                    .padding(vertical = Spacing.s2),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            FooterButton(
                icon = PantopusIcon.ExternalLink,
                label = "Open",
                contentDesc = "Open externally",
                testTag = "documentDetailOpenExternally",
                tint = PantopusColors.appText,
                modifier = Modifier.weight(1f),
                enabled = !isMutating && hasFile,
                onClick = onOpenExternally,
            )
            FooterButton(
                icon = PantopusIcon.Share,
                label = "Share",
                contentDesc = "Share document",
                testTag = "documentDetailShare",
                tint = PantopusColors.appText,
                modifier = Modifier.weight(1f),
                enabled = !isMutating && hasFile,
                onClick = onShare,
            )
            if (canManage) {
                FooterButton(
                    icon = PantopusIcon.RefreshCw,
                    label = "Replace",
                    contentDesc = "Replace file",
                    testTag = "documentDetailReplace",
                    tint = PantopusColors.appText,
                    modifier = Modifier.weight(1f),
                    enabled = !isMutating && canReplace,
                    onClick = onReplace,
                )
                FooterButton(
                    icon = PantopusIcon.Trash2,
                    label = "Delete",
                    contentDesc = "Delete document",
                    testTag = "documentDetailDelete",
                    tint = PantopusColors.error,
                    modifier = Modifier.weight(1f),
                    enabled = !isMutating,
                    onClick = onDelete,
                )
            }
        }
    }
}

@Composable
private fun FooterButton(
    icon: PantopusIcon,
    label: String,
    contentDesc: String,
    testTag: String,
    tint: androidx.compose.ui.graphics.Color,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Column(
        modifier =
            modifier
                .clickable(enabled = enabled, onClick = onClick)
                .testTag(testTag)
                .semantics { contentDescription = contentDesc }
                // An action that can't run looks unavailable, as on iOS: the design system's disabled alpha (Buttons.kt).
                .alpha(if (enabled) 1f else 0.5f)
                .padding(vertical = Spacing.s2),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(
            icon = icon,
            contentDescription = null,
            size = 18.dp,
            tint = tint,
        )
        Text(
            text = label,
            style = PantopusTextStyle.caption,
            color = tint,
        )
    }
}

// MARK: - Helpers (preview + share)

private suspend fun exportDocument(
    context: android.content.Context,
    dto: HomeDocumentDto,
    bytes: ByteString,
    share: Boolean,
    exports: MutableList<File>,
) {
    val file =
        try {
            withContext(Dispatchers.IO) {
                val directory = app.pantopus.android.core.network.HomeDocumentTemporaryFiles.makeExportDirectory(context.cacheDir)
                val filename = File(dto.details?.get("original_filename") ?: dto.title).name.ifBlank { "document" }
                File(directory, filename).also { it.writeBytes(bytes.toByteArray()) }
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: java.io.IOException) {
            android.widget.Toast.makeText(context, "Couldn't prepare this file. Try again.", android.widget.Toast.LENGTH_SHORT).show()
            return
        }
    exports.add(checkNotNull(file.parentFile))
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
    val intent =
        if (share) {
            Intent(Intent.ACTION_SEND).apply {
                type = dto.mimeType ?: "application/octet-stream"
                putExtra(Intent.EXTRA_STREAM, uri)
                putExtra(Intent.EXTRA_SUBJECT, dto.title)
            }
        } else {
            Intent(Intent.ACTION_VIEW).setDataAndType(uri, dto.mimeType ?: "application/octet-stream")
        }
    intent.clipData = ClipData.newRawUri(dto.title, uri)
    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    runCatching { context.startActivity(Intent.createChooser(intent, if (share) "Share document" else "Open document")) }
}

/** Render the first authenticated PDF page; remove its private temporary file. */
private suspend fun renderFirstPage(
    context: android.content.Context,
    bytes: ByteString,
): Bitmap? =
    runCatching {
        val tempFile = app.pantopus.android.core.network.HomeDocumentTemporaryFiles.makePreview(context.cacheDir)
        try {
            tempFile.writeBytes(bytes.toByteArray())
            ParcelFileDescriptor.open(tempFile, ParcelFileDescriptor.MODE_READ_ONLY).use { fd ->
                PdfRenderer(fd).use { renderer ->
                    if (renderer.pageCount == 0) return@use null
                    renderer.openPage(0).use { page ->
                        val scale = minOf(2f, 1600f / maxOf(page.width, page.height))
                        val bitmap =
                            Bitmap.createBitmap(
                                (page.width * scale).toInt().coerceAtLeast(1),
                                (page.height * scale).toInt().coerceAtLeast(1),
                                Bitmap.Config.ARGB_8888,
                            )
                        page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                        bitmap
                    }
                }
            }
        } finally {
            tempFile.delete()
        }
    }.getOrNull()

/** Parse the comma-separated `tags` payload from a document's `details` map. */
internal fun parseTags(details: Map<String, String>): List<String> {
    val raw = details["tags"].orEmpty()
    if (raw.isEmpty()) return emptyList()
    return raw.split(",").map { it.trim() }.filter { it.isNotEmpty() }
}

/** Parse the linked-entity tuple from a document's `details` map. */
internal fun parseLinkedEntity(details: Map<String, String>): DocumentLinkedEntity? {
    val kindRaw = details["linked_entity_kind"].orEmpty()
    val title = details["linked_entity_title"].orEmpty()
    if (kindRaw.isEmpty() || title.isEmpty()) return null
    val kind =
        DocumentLinkedEntity.Kind.entries.firstOrNull { it.id == kindRaw } ?: return null
    return DocumentLinkedEntity(kind = kind, title = title)
}

/** Parsed linked-entity payload — kind + title. */
data class DocumentLinkedEntity(
    val kind: Kind,
    val title: String,
) {
    enum class Kind(val id: String, val label: String, val icon: PantopusIcon) {
        Bill("bill", "Bill", PantopusIcon.ReceiptText),
        Maintenance("maintenance", "Maintenance", PantopusIcon.Hammer),
        Pet("pet", "Pet", PantopusIcon.PawPrint),
    }
}
