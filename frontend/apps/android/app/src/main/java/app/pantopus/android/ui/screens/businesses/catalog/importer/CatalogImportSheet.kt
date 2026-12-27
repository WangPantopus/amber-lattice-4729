@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.catalog.importer

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import app.pantopus.android.data.api.models.businesses.CatalogTemplateDto
import app.pantopus.android.data.businesses.CatalogImportFile
import app.pantopus.android.data.posts.PostCameraPhotos
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.CommerceLabel
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.io.File

private val ImportLane.icon: PantopusIcon
    get() =
        when (this) {
            ImportLane.Website -> PantopusIcon.Globe
            ImportLane.Photos -> PantopusIcon.Camera
            ImportLane.Pos -> PantopusIcon.Zap
            ImportLane.Files -> PantopusIcon.FileSpreadsheet
        }

/** The card at the top of the catalog: the four ways in, one tap each. */
@Composable
internal fun CatalogImportCard(
    onOpen: (ImportLane) -> Unit,
    modifier: Modifier = Modifier,
) {
    val palette = commercePalette
    CommerceCard(modifier = modifier.testTag("catalogImport.card")) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                "Import your catalog in 60 seconds",
                color = palette.text,
                fontSize = 16.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.semantics { heading() },
            )
            Text("Bring in what you already have. No typing.", color = palette.textSecondary, fontSize = 13.sp)
        }
        ImportLane.entries.forEach { lane -> LaneTile(lane, selected = false) { onOpen(lane) } }
    }
}

/** The same, in one line, over a catalog that already has items; a connected POS says how it stands. */
@Composable
internal fun CatalogImportRow(
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
    title: String = "Import your catalog in 60 seconds",
    text: String = "Website, photos, POS, CSV or a trade pack",
    icon: PantopusIcon = PantopusIcon.Sparkles,
    tag: String = "catalogImport.row",
) {
    val palette = commercePalette
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .heightIn(min = 56.dp)
                .clip(shape)
                .background(palette.accentBg)
                .clickable(role = Role.Button, onClick = onOpen)
                .padding(horizontal = Spacing.s3, vertical = 10.dp)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 20.dp, strokeWidth = 2f, tint = palette.accent)
        Column(modifier = Modifier.weight(1f)) {
            Text(title, color = palette.text, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold)
            Text(text, color = palette.textSecondary, fontSize = 12.5.sp)
        }
        PantopusIconImage(PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = palette.textSecondary)
    }
}

@Composable
private fun LaneTile(
    lane: ImportLane,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val palette = commercePalette
    val shape = RoundedCornerShape(Radii.lg)
    val on = selected
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 56.dp)
                .clip(shape)
                .background(if (selected) palette.accentBg else palette.sunken)
                .border(1.dp, if (selected) palette.accent else palette.borderSubtle, shape)
                .clickable(role = Role.Button, onClick = onClick)
                .semantics { this.selected = on }
                .padding(horizontal = Spacing.s3, vertical = 10.dp)
                .testTag("catalogImport.lane.${lane.key}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(icon = lane.icon, contentDescription = null, size = 20.dp, strokeWidth = 2f, tint = palette.accent)
        Column(modifier = Modifier.weight(1f)) {
            Text(lane.title, color = palette.text, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold)
            Text(lane.text, color = palette.textSecondary, fontSize = 12.5.sp, lineHeight = 17.sp)
        }
        if (!selected) PantopusIconImage(PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = palette.textSecondary)
    }
}

/** The open way in, with a button to the other three. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CatalogImportSheet(
    ui: CatalogImportUi,
    viewModel: CatalogImportViewModel,
    /** "Connect your POS", drawn by its own view-model. */
    pos: @Composable () -> Unit,
) {
    if (!ui.open) return
    val palette = commercePalette
    val choosing = ui.choosing
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = viewModel::close,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = palette.background,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .imePadding()
                    .navigationBarsPadding()
                    .padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s6)
                    .testTag("catalogImport.sheet"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Text(
                if (choosing) "Import your catalog" else ui.lane.title,
                color = palette.text,
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.semantics { heading() },
            )
            if (ui.working) {
                Reading(ui.progress)
                return@Column
            }
            if (choosing) {
                ImportLane.entries.forEach { lane ->
                    LaneTile(lane, selected = lane == ui.lane) { viewModel.choose(lane) }
                }
                return@Column
            }
            ui.problem?.let { problem ->
                CommerceBanner(problem.message, CommerceTone.Bad, modifier = Modifier.testTag("catalogImport.problem"))
                problem.suggested.forEach { lane -> LaneTile(lane, selected = false) { viewModel.choose(lane) } }
            }
            when (ui.lane) {
                ImportLane.Website -> WebsiteLane(ui, viewModel)
                ImportLane.Photos -> PhotosLane(ui, viewModel)
                ImportLane.Pos -> pos()
                ImportLane.Files -> FilesLane(ui, viewModel)
            }
            CommerceButton(
                title = "Other ways to import",
                onClick = viewModel::openChoices,
                style = CommerceButtonStyle.Outline,
                modifier = Modifier.fillMaxWidth().testTag("catalogImport.others"),
            )
        }
    }
}

@Composable
private fun Reading(progress: String?) {
    val palette = commercePalette
    Column(
        modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s8).testTag("catalogImport.reading"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        CircularProgressIndicator(color = palette.accent, strokeWidth = 3.dp, modifier = Modifier.size(36.dp))
        Text(progress ?: "Reading…", color = palette.text, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
        Text("This usually takes less than a minute.", color = palette.textSecondary, fontSize = 13.sp)
    }
}

@Composable
private fun WebsiteLane(
    ui: CatalogImportUi,
    viewModel: CatalogImportViewModel,
) {
    PantopusTextField(
        label = "Your website",
        value = ui.url,
        onValueChange = viewModel::setUrl,
        placeholder = "yourbakery.com",
        keyboardType = KeyboardType.Uri,
        fieldTestTag = "catalogImport.url",
    )
    CommerceButton(
        title = "Read my website",
        onClick = viewModel::readWebsite,
        enabled = ui.url.isNotBlank(),
        modifier = Modifier.fillMaxWidth().testTag("catalogImport.url.read"),
    )
    Quiet("We read the items, prices and photos on your own pages, and nothing is published until you say so.")
}

@Composable
private fun PhotosLane(
    ui: CatalogImportUi,
    viewModel: CatalogImportViewModel,
) {
    val context = LocalContext.current
    // Saveable, so the picture still lands if the app was stopped while the camera was open.
    var shot by rememberSaveable { mutableStateOf<String?>(null) }
    val camera =
        rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { taken ->
            val file = shot?.let(::File)
            shot = null
            if (file != null && taken) viewModel.addShot(file) else file?.delete()
        }
    val openCamera = {
        val file = PostCameraPhotos.newFile(context.cacheDir)
        shot = file.absolutePath
        val opened = runCatching { camera.launch(FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)) }
        // No camera app must not crash the import: the picture is just not taken.
        if (opened.isFailure) {
            shot = null
            file.delete()
        }
    }
    val askCamera = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { if (it) openCamera() }
    val gallery =
        rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(CatalogImportUi.MAX_PHOTOS)) {
            viewModel.addPhotos(it)
        }
    val pdf =
        rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            uri?.let { viewModel.readDocument(it, wantsPdf = true) }
        }
    val full = ui.photos.size >= CatalogImportUi.MAX_PHOTOS
    if (ui.photos.isNotEmpty() || ui.addingPhotos) {
        Row(
            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            ui.photos.forEachIndexed { index, photo -> PhotoThumb(photo, index + 1) { viewModel.removePhoto(photo) } }
            if (ui.addingPhotos) Shimmer(width = 84.dp, height = 84.dp, cornerRadius = Radii.lg)
        }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CommerceButton(
            title = "Take a photo",
            icon = PantopusIcon.Camera,
            onClick = {
                val allowed =
                    ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
                if (allowed) openCamera() else askCamera.launch(Manifest.permission.CAMERA)
            },
            style = CommerceButtonStyle.Outline,
            enabled = !full,
            modifier = Modifier.weight(1f).testTag("catalogImport.photos.camera"),
        )
        CommerceButton(
            title = "Choose photos",
            icon = PantopusIcon.Image,
            onClick = { gallery.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
            style = CommerceButtonStyle.Outline,
            enabled = !full,
            modifier = Modifier.weight(1f).testTag("catalogImport.photos.gallery"),
        )
    }
    if (ui.photos.isEmpty()) {
        CommerceButton(
            title = "Pick a PDF",
            icon = PantopusIcon.FileText,
            onClick = { pdf.launch(arrayOf("application/pdf")) },
            style = CommerceButtonStyle.Outline,
            modifier = Modifier.fillMaxWidth().testTag("catalogImport.photos.pdf"),
        )
    } else {
        CommerceButton(
            title = if (ui.photos.size == 1) "Read this photo" else "Read these ${ui.photos.size} photos",
            onClick = viewModel::readPhotos,
            enabled = !ui.addingPhotos,
            modifier = Modifier.fillMaxWidth().testTag("catalogImport.photos.read"),
        )
    }
    Quiet("Your photos are read and then forgotten. Pantopus doesn't keep them.")
}

@Composable
private fun PhotoThumb(
    photo: CatalogImportFile,
    number: Int,
    onRemove: () -> Unit,
) {
    val palette = commercePalette
    val picture =
        remember(photo) {
            val options = BitmapFactory.Options().apply { inSampleSize = THUMB_SAMPLE }
            BitmapFactory.decodeByteArray(photo.bytes, 0, photo.bytes.size, options)?.asImageBitmap()
        }
    Box(modifier = Modifier.size(84.dp)) {
        picture?.let {
            Image(
                bitmap = it,
                contentDescription = "Photo $number",
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize().clip(RoundedCornerShape(Radii.lg)),
            )
        }
        Box(
            modifier =
                Modifier
                    .align(Alignment.TopEnd)
                    .size(44.dp)
                    .clickable(role = Role.Button, onClick = onRemove)
                    .semantics { contentDescription = "Remove photo $number" }
                    .testTag("catalogImport.photos.remove.$number"),
            contentAlignment = Alignment.TopEnd,
        ) {
            Box(
                modifier = Modifier.padding(4.dp).size(24.dp).clip(CircleShape).background(palette.surface),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(icon = PantopusIcon.X, contentDescription = null, size = 14.dp, strokeWidth = 2.4f, tint = palette.text)
            }
        }
    }
}

@Composable
private fun FilesLane(
    ui: CatalogImportUi,
    viewModel: CatalogImportViewModel,
) {
    val csv =
        rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            uri?.let { viewModel.readDocument(it, wantsPdf = false) }
        }
    CommerceButton(
        title = "Choose a CSV file",
        icon = PantopusIcon.FileSpreadsheet,
        // Phones name a .csv in several ways; the server reads what is in it.
        onClick = { csv.launch(arrayOf("text/*", "application/csv", "application/vnd.ms-excel", "application/octet-stream")) },
        modifier = Modifier.fillMaxWidth().testTag("catalogImport.csv"),
    )
    Quiet("Exports from Square, Shopify, Toast and Clover work as they are.")
    val templates = ui.templates
    CommerceLabel("Or start from a trade pack")
    when {
        templates != null -> {
            val first = templates.recommended.orEmpty()
            val rest = templates.all.orEmpty().filterNot { pack -> first.any { it.key == pack.key } }
            (first + rest).forEach { TemplateRow(it) { viewModel.useTemplate(it.key) } }
        }
        ui.templatesFailed ->
            CommerceButton("Try again", viewModel::retryTemplates, style = CommerceButtonStyle.Outline, modifier = Modifier.fillMaxWidth())
        else -> repeat(4) { Shimmer(width = 320.dp, height = 56.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth()) }
    }
}

@Composable
private fun TemplateRow(
    template: CatalogTemplateDto,
    onClick: () -> Unit,
) {
    val palette = commercePalette
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 56.dp)
                .clip(shape)
                .background(palette.surface)
                .border(1.dp, palette.border, shape)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s3, vertical = 10.dp)
                .testTag("catalogImport.template.${template.key}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                "${template.label} · ${template.itemCount} items",
                color = palette.text,
                fontSize = 14.5.sp,
                fontWeight = FontWeight.SemiBold,
            )
            template.sampleItems?.takeIf { it.isNotEmpty() }?.let {
                Text(it.joinToString(", "), color = palette.textSecondary, fontSize = 12.5.sp, lineHeight = 17.sp)
            }
        }
        PantopusIconImage(PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = palette.textSecondary)
    }
}

@Composable
private fun Quiet(text: String) {
    Text(text, color = commercePalette.textSecondary, fontSize = 12.5.sp, lineHeight = 17.sp)
}

private const val THUMB_SAMPLE = 8
