@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "CyclomaticComplexMethod")

package app.pantopus.android.ui.screens.mailbox.cards

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.graphics.RectF
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.GenericShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.asComposePath
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import app.pantopus.android.data.api.models.mailbox.CardFrontBody
import app.pantopus.android.data.api.models.mailbox.PhotoCardRules
import app.pantopus.android.data.api.models.mailbox.PhotoCardShape
import app.pantopus.android.ui.screens.mailbox.cards.table.PhotoFront
import app.pantopus.android.ui.screens.mailbox.cards.table.PhotoStyles
import app.pantopus.android.ui.screens.mailbox.cards.table.cardPen
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.math.max
import kotlin.math.min

/** "Make a photo card" (cards-next Wave 4.2): one quiet cream-paper pill under the "Pick a card" heading. */
@Composable
internal fun PhotoCardPill(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    /** What the card is called (`photo_card_everyday.name`, the year-round photo card); "photo card" without one. */
    name: String? = null,
) {
    val shape = RoundedCornerShape(Radii.pill)
    Row(
        modifier =
            modifier
                .clip(shape)
                .background(PantopusColors.cardNotePaper)
                .border(1.dp, PantopusColors.cardListEdge, shape)
                .clickable(role = Role.Button, onClick = onClick)
                .heightIn(min = 44.dp)
                .padding(horizontal = Spacing.s4)
                .testTag("sendCardPhotoCardPill"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(icon = PantopusIcon.Image, contentDescription = null, size = 18.dp, tint = PantopusColors.cardWax)
        Text(
            "Make a ${name?.takeIf { it.isNotBlank() } ?: "photo card"}",
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.cardTextStrong,
        )
    }
}

/**
 * The photo card's studio (cards-next Wave 4.2) on the dark cloth: the card front with the photo in its frame, pinch or
 * drag to crop within the shape (taken from the photo, one tap to change), "Change photo", the three styles, the front
 * caption, and "Use this photo card". The crop is made on the phone; the cropped photo goes through the card's own
 * photo upload. With the decorated styles (photo-styles round, `photo_card.styles`) the STYLE row scrolls sideways
 * through small previews; a style draws the card as the table does, may ask for its own crop shape, and prints the
 * caption as the family line.
 */
@Composable
internal fun PhotoCardStudio(
    rules: PhotoCardRules,
    year: Int,
    onClose: () -> Unit,
    onUse: (cropped: Uri, front: CardFrontBody) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var source by rememberSaveable { mutableStateOf<String?>(null) }
    var bitmap by remember { mutableStateOf<Bitmap?>(null) }
    var shapeId by rememberSaveable { mutableStateOf<String?>(null) }
    var frame by rememberSaveable { mutableStateOf(rules.defaultFrame) }
    // A decorated style chosen over the frame (photo-styles round); null: Photo only's [frame].
    var styleId by rememberSaveable { mutableStateOf<String?>(null) }
    var caption by rememberSaveable { mutableStateOf("") }
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    var boxSize by remember { mutableStateOf(IntSize.Zero) }
    var working by remember { mutableStateOf(false) }
    val picker =
        rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
            if (uri != null) {
                source = uri.toString()
            } else if (source == null) {
                onClose()
            }
        }
    LaunchedEffect(Unit) { if (source == null) picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
    LaunchedEffect(source) {
        val uri = source?.let(Uri::parse) ?: return@LaunchedEffect
        bitmap = withContext(Dispatchers.IO) { readUpright(context, uri) }
        bitmap?.let { shapeId = shapeFor(rules.shapes, it.width, it.height)?.id }
        scale = 1f
        offset = Offset.Zero
    }
    val styles = remember(rules.styles) { PhotoStyles.offered(context, rules.styles) }
    val style = styles.firstOrNull { it.id == styleId }
    // A style with its own shape re-fits the crop to it (portrait 4:5, square 1:1).
    val forced = style?.shape?.takeIf { it != "any" }
    val shape =
        rules.shapes.firstOrNull { it.id == (forced ?: shapeId) } ?: rules.shapes.firstOrNull() ?: PhotoCardShape("portrait", 4, 5)
    val ratio = shape.w.toFloat() / shape.h
    LaunchedEffect(shape.id) {
        scale = 1f
        offset = Offset.Zero
    }
    // A frame's box and a style's window differ in size: the crop keeps the same part of the photo between them.
    val onBox: (IntSize) -> Unit = { box ->
        if (boxSize.width > 0 && box.width > 0 && box.width != boxSize.width) offset *= box.width.toFloat() / boxSize.width
        boxSize = box
    }
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Column(
            modifier =
                Modifier
                    .fillMaxSize()
                    .background(PantopusColors.cardFrontMidnight)
                    .statusBarsPadding()
                    .navigationBarsPadding()
                    .verticalScroll(rememberScrollState())
                    .testTag("photoCardStudio"),
        ) {
            Row(modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s1), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onClose) {
                    PantopusIconImage(
                        icon = PantopusIcon.ChevronLeft,
                        contentDescription = "Back",
                        size = 24.dp,
                        tint = PantopusColors.tableCream,
                    )
                }
                Text(
                    "Your photo card",
                    fontSize = 18.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.tableCream,
                    modifier = Modifier.weight(1f).semantics { heading() },
                )
                Text(
                    "Change photo",
                    fontSize = 15.sp,
                    color = PantopusColors.tableCream,
                    modifier =
                        Modifier
                            .clickable(
                                role = Role.Button,
                            ) { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
                            .padding(Spacing.s3)
                            .testTag("photoCardChangePhoto"),
                )
            }
            // The card front, drawn as the card is (a 100 × 120 card, the photo's box per frame as `PhotoFront.photoBox`):
            // the frame's paper, the photo in its shape (pinch and drag to crop), the caption and year. A decorated
            // style is the face painter's own drawing, with the crop's box over its window.
            if (style != null) {
                StudioStylePreview(style, bitmap, ratio, scale, offset, caption, year, onBox) { pan, zoom ->
                    scale = (scale * zoom).coerceIn(1f, 4f)
                    offset = clampOffset(offset + pan, scale, boxSize, bitmap)
                }
            } else {
                BoxWithConstraints(
                    modifier =
                        Modifier
                            .padding(horizontal = Spacing.s8, vertical = Spacing.s4)
                            .fillMaxWidth()
                            .aspectRatio(CARD_RATIO)
                            .background(paperOf(frame)),
                ) {
                    val density = LocalDensity.current
                    val u = with(density) { maxWidth.toPx() } / 100f
                    val photoRect = remember(frame, ratio, u) { RectF().also { PhotoFront.photoBox(frame, ratio, u, it) } }
                    val boxShape =
                        remember(frame, photoRect, u) {
                            if (frame == PhotoFront.ARCH) {
                                GenericShape { size, _ ->
                                    addPath(PhotoFront.arch(RectF(0f, 0f, size.width, size.height), u).asComposePath())
                                }
                            } else {
                                RectangleShape
                            }
                        }
                    with(density) {
                        if (frame == PhotoFront.MIDNIGHT) {
                            // The gold hairline 1.6 out from the photo.
                            Box(
                                modifier =
                                    Modifier
                                        .offset { IntOffset((photoRect.left - u * 1.6f).toInt(), (photoRect.top - u * 1.6f).toInt()) }
                                        .size((photoRect.width() + u * 3.2f).toDp(), (photoRect.height() + u * 3.2f).toDp())
                                        .border((u * 0.28f).toDp(), PantopusColors.tableGold),
                            )
                        }
                        Box(
                            modifier =
                                Modifier
                                    .offset { IntOffset(photoRect.left.toInt(), photoRect.top.toInt()) }
                                    .size(photoRect.width().toDp(), photoRect.height().toDp())
                                    .clip(boxShape)
                                    .background(
                                        if (frame == PhotoFront.MIDNIGHT) {
                                            PantopusColors.cardFrontBoxMidnight
                                        } else {
                                            PantopusColors.cardFrontBox
                                        },
                                    )
                                    .onSizeChanged(onBox)
                                    .pointerInput(bitmap) {
                                        detectTransformGestures { _, pan, zoom, _ ->
                                            scale = (scale * zoom).coerceIn(1f, 4f)
                                            offset = clampOffset(offset + pan, scale, boxSize, bitmap)
                                        }
                                    }.testTag("photoCardCrop"),
                        ) {
                            bitmap?.let { b ->
                                val image = remember(b) { b.asImageBitmap() }
                                // The photo at its covered size, moved and zoomed under the finger; the box crops it.
                                Canvas(modifier = Modifier.fillMaxSize().semantics { contentDescription = "Your photo" }) {
                                    val cover = max(size.width / b.width, size.height / b.height) * scale
                                    val w = b.width * cover
                                    val h = b.height * cover
                                    drawImage(
                                        image,
                                        dstOffset =
                                            IntOffset(
                                                (size.width / 2f - w / 2f + offset.x).toInt(),
                                                (size.height / 2f - h / 2f + offset.y).toInt(),
                                            ),
                                        dstSize = IntSize(w.toInt(), h.toInt()),
                                    )
                                }
                            }
                        }
                        StudioPrinting(frame, caption, rules.strip?.takeIf { it.isNotBlank() } ?: "CHRISTMAS, $year", u)
                    }
                }
            }
            if (rules.shapes.size > 1 && forced == null) {
                Row(modifier = Modifier.padding(horizontal = Spacing.s4), horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    rules.shapes.forEach { option ->
                        StudioChip(option.id.replaceFirstChar { it.uppercase() }, option.id == shape.id, "photoCardShape.${option.id}") {
                            shapeId = option.id
                            scale = 1f
                            offset = Offset.Zero
                        }
                    }
                }
            }
            style?.group?.let { group ->
                val members = styles.filter { it.group == group }
                StudioWordChoice(members, styleId.orEmpty(), onChoose = { styleId = it }) { words, chosen, tag, onClick ->
                    StudioChip(words, chosen, tag, onClick)
                }
            }
            StudioLabel("STYLE")
            if (styles.isEmpty()) {
                Row(modifier = Modifier.padding(horizontal = Spacing.s4), horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    rules.frames.forEach { option ->
                        StudioChip(FRAME_NAMES[option] ?: option, option == frame, "photoCardFrame.$option") { frame = option }
                    }
                }
            } else {
                val crop = remember(bitmap, ratio, scale, offset, boxSize) { bitmap?.let { cropRect(it, ratio, scale, offset, boxSize) } }
                StudioStyleRow(
                    options = remember(rules.frames, styles, styleId) { studioOptions(rules.frames, styles, styleId) },
                    chosen = styleId ?: frame,
                    photo = bitmap,
                    crop = crop,
                    caption = caption,
                    year = year,
                ) { chosen ->
                    if (chosen in rules.frames) {
                        frame = chosen
                        styleId = null
                    } else {
                        styleId = chosen
                    }
                }
            }
            // A style prints the caption as the family line (photo-styles round).
            StudioLabel(
                if (style != null) "FAMILY LINE (OPTIONAL)" else "FRONT CAPTION (OPTIONAL)",
                count = "${caption.letterCount()} / ${rules.captionLimit}",
            )
            DeskField(
                value = caption,
                onValueChange = { caption = it.replace('\n', ' ').takeLetters(rules.captionLimit) },
                placeholder =
                    when {
                        style != null -> "The Huber Family"
                        // The year-round photo card names no season.
                        rules.name != null -> "The two of us"
                        else -> "Merry Christmas from the Riveras"
                    },
                label = if (style != null) "Family line" else "Front caption",
                tag = "photoCardCaption",
                autoFocus = false,
                modifier = Modifier.padding(horizontal = Spacing.s4),
            )
            CardButton(
                "Use this photo card",
                onClick = {
                    val photo = bitmap ?: return@CardButton
                    working = true
                    scope.launch {
                        val cropped = withContext(Dispatchers.IO) { cropToFile(context, photo, ratio, scale, offset, boxSize) }
                        working = false
                        val line = caption.trim().replace(Regex("\\s+"), " ").takeIf { it.isNotEmpty() }
                        // A style goes with its own fallback frame, for builds that don't know it.
                        val front = CardFrontBody(style?.fallback ?: frame, line, style?.id)
                        if (cropped != null) onUse(Uri.fromFile(cropped), front)
                    }
                },
                enabled = bitmap != null && !working,
                busy = working,
                modifier = Modifier.padding(Spacing.s4).testTag("photoCardUse"),
            )
        }
    }
}

@Composable
private fun StudioLabel(
    words: String,
    count: String? = null,
) {
    Row(modifier = Modifier.fillMaxWidth().padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s4, bottom = Spacing.s2)) {
        Text(words, fontSize = 12.sp, letterSpacing = 1.sp, color = PantopusColors.tableCreamSoft, modifier = Modifier.weight(1f))
        if (count != null) Text(count, fontSize = 12.sp, color = PantopusColors.tableCreamSoft)
    }
}

@Composable
private fun StudioChip(
    words: String,
    chosen: Boolean,
    tag: String,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(Radii.lg)
    Box(
        modifier =
            Modifier
                .widthIn(min = 64.dp)
                .clip(shape)
                .background(if (chosen) PantopusColors.tableCream else PantopusColors.tableGlass)
                .border(1.dp, PantopusColors.tableGlassLine, shape)
                .clickable(role = Role.RadioButton, onClick = onClick)
                .semantics { selected = chosen }
                .heightIn(min = 44.dp)
                .padding(horizontal = Spacing.s3)
                .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            words,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (chosen) PantopusColors.cardFrontMidnight else PantopusColors.tableCream,
        )
    }
}

/** The caption and the strip where the card prints them for each frame (as the face painter and the web set them). */
@Composable
private fun BoxScope.StudioPrinting(
    frame: String,
    caption: String,
    /** The line under the caption as the card will print it: the server's strip, or CHRISTMAS and the year. */
    strip: String,
    u: Float,
) {
    val density = LocalDensity.current
    val arch = frame == PhotoFront.ARCH
    val midnight = frame == PhotoFront.MIDNIGHT
    val (captionAt, yearAt) =
        when (frame) {
            PhotoFront.MIDNIGHT -> 105.6f to 113.6f
            PhotoFront.ARCH -> 103.4f to 112.6f
            else -> 107.4f to 114.2f
        }
    val left = if (midnight) 5f else 4.2f
    val text = caption.trim()
    val length = max(1f, text.length.toFloat())
    val size = if (frame == PhotoFront.HEIRLOOM) minOf(4.8f, 70f / (length * 0.53f)) else minOf(4.2f, 82f / (length * 0.55f))
    with(density) {
        val placed = {
                at: Float ->
            if (arch) {
                Modifier.fillMaxWidth().offset {
                    IntOffset(0, (at * u).toInt())
                }
            } else {
                Modifier.offset { IntOffset((left * u).toInt(), (at * u).toInt()) }
            }
        }
        if (text.isNotEmpty()) {
            Text(
                text,
                fontFamily = if (frame == PhotoFront.HEIRLOOM) cardPen else FontFamily.Serif,
                fontStyle = if (frame == PhotoFront.HEIRLOOM) FontStyle.Normal else FontStyle.Italic,
                fontSize = (size * u).toSp(),
                lineHeight = (size * u).toSp(),
                maxLines = 1,
                textAlign = if (arch) TextAlign.Center else TextAlign.Start,
                color =
                    when (frame) {
                        PhotoFront.MIDNIGHT -> PantopusColors.tableCream
                        PhotoFront.ARCH -> PantopusColors.cardFrontArchCaption
                        else -> PantopusColors.cardCaptionInk
                    },
                modifier = placed(captionAt),
            )
        }
        Text(
            strip,
            fontFamily = FontFamily.Serif,
            fontSize = (2.2f * u).toSp(),
            lineHeight = (2.2f * u).toSp(),
            letterSpacing = (if (arch) 0.5f else 0.42f).em,
            textAlign = if (arch) TextAlign.Center else TextAlign.Start,
            color =
                when (frame) {
                    PhotoFront.MIDNIGHT -> PantopusColors.cardFrontMidnightYear
                    PhotoFront.ARCH -> PantopusColors.cardFrontArchYear
                    else -> PantopusColors.cardYearInk
                },
            modifier = placed(yearAt),
        )
    }
}

/** The card's shape: 100 wide, 120 high. */
private const val CARD_RATIO = 100f / 120f

private fun paperOf(frame: String) =
    when (frame) {
        PhotoFront.MIDNIGHT -> PantopusColors.cardFrontMidnight
        PhotoFront.ARCH -> PantopusColors.cardFrontArch
        else -> PantopusColors.cardPaper
    }

/** The shape closest to the photo's own (portrait, square or landscape). */
private fun shapeFor(
    shapes: List<PhotoCardShape>,
    width: Int,
    height: Int,
): PhotoCardShape? {
    val ratio = width.toFloat() / height
    return shapes.minByOrNull { kotlin.math.abs(it.w.toFloat() / it.h - ratio) }
}

/** The photo upright (its orientation applied), at most twice 2400 px on its long side (a profile's top uses it too). */
internal fun readUpright(
    context: Context,
    uri: Uri,
): Bitmap? =
    runCatching {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        var sample = 1
        while (max(bounds.outWidth, bounds.outHeight) / sample > LONG_SIDE * 2) sample *= 2
        val decoded =
            context.contentResolver.openInputStream(uri)?.use {
                BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
            } ?: return@runCatching null
        val degrees =
            context.contentResolver.openInputStream(uri)?.use {
                androidx.exifinterface.media.ExifInterface(it).rotationDegrees
            } ?: 0
        if (degrees == 0) {
            decoded
        } else {
            Bitmap.createBitmap(
                decoded,
                0,
                0,
                decoded.width,
                decoded.height,
                Matrix().apply {
                    postRotate(degrees.toFloat())
                },
                true,
            )
        }
    }.getOrNull()

/** Keeps the photo covering the crop box while it's dragged. */
private fun clampOffset(
    wanted: Offset,
    scale: Float,
    box: IntSize,
    bitmap: Bitmap?,
): Offset {
    if (bitmap == null || box.width == 0) return Offset.Zero
    val cover = max(box.width.toFloat() / bitmap.width, box.height.toFloat() / bitmap.height)
    val drawnW = bitmap.width * cover * scale
    val drawnH = bitmap.height * cover * scale
    val maxX = (drawnW - box.width) / 2f
    val maxY = (drawnH - box.height) / 2f
    return Offset(wanted.x.coerceIn(-maxX, maxX), wanted.y.coerceIn(-maxY, maxY))
}

/** The part of [photo] the crop box holds, in its pixels, at the chosen shape ([ratio]). */
internal fun cropRect(
    photo: Bitmap,
    ratio: Float,
    scale: Float,
    offset: Offset,
    box: IntSize,
): android.graphics.Rect {
    val boxW = box.width.toFloat().takeIf { it > 0 } ?: photo.width.toFloat()
    val boxH = boxW / ratio
    val cover = max(boxW / photo.width, boxH / photo.height) * scale
    // Never past the photo's edge, rounding included: the preview draws from this on every frame of a pinch.
    val cropW = min(boxW / cover, photo.width.toFloat())
    val cropH = min(cropW / ratio, photo.height.toFloat())
    val centerX = photo.width / 2f - offset.x / cover
    val centerY = photo.height / 2f - offset.y / cover
    val left = (centerX - cropW / 2f).coerceIn(0f, max(0f, photo.width - cropW))
    val top = (centerY - cropH / 2f).coerceIn(0f, max(0f, photo.height - cropH))
    return android.graphics.Rect(left.toInt(), top.toInt(), (left + cropW).toInt(), (top + cropH).toInt())
}

/** The part of [photo] inside the crop box, as a JPEG in the app's cache, exactly the chosen shape. */
private fun cropToFile(
    context: Context,
    photo: Bitmap,
    ratio: Float,
    scale: Float,
    offset: Offset,
    box: IntSize,
): File? =
    runCatching {
        val area = cropRect(photo, ratio, scale, offset, box)
        val cropped = Bitmap.createBitmap(photo, area.left, area.top, area.width(), area.height())
        val longSide = max(cropped.width, cropped.height)
        val out =
            if (longSide > LONG_SIDE) {
                val k = LONG_SIDE.toFloat() / longSide
                Bitmap.createScaledBitmap(cropped, (cropped.width * k).toInt(), (cropped.height * k).toInt(), true)
            } else {
                cropped
            }
        val file = File(context.cacheDir, "photo-card-${System.currentTimeMillis()}.jpg")
        file.outputStream().use { out.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, it) }
        file
    }.getOrNull()

private const val LONG_SIDE = 2400
private const val JPEG_QUALITY = 90
