@file:Suppress("PackageNaming", "MagicNumber", "LongParameterList", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.mailbox.cards

import android.graphics.Bitmap
import android.graphics.Rect
import android.graphics.RectF
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.screens.mailbox.cards.table.CardFacePainter
import app.pantopus.android.ui.screens.mailbox.cards.table.CardFaceWords
import app.pantopus.android.ui.screens.mailbox.cards.table.CardPicture
import app.pantopus.android.ui.screens.mailbox.cards.table.PhotoFront
import app.pantopus.android.ui.screens.mailbox.cards.table.PhotoStyle
import app.pantopus.android.ui.screens.mailbox.cards.table.cardPaperColor
import app.pantopus.android.ui.screens.mailbox.cards.table.rememberCardFaceArt
import app.pantopus.android.ui.screens.mailbox.cards.table.rememberStyleLayers
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlin.math.max

/** One choice in the STYLE row: a frame (Photo only) or a decorated style, under its family's name. */
internal class StudioStyleOption(
    /** The frame's id, or the style's (Gilded Word's tile is its chosen word, else `joy`). */
    val id: String,
    val name: String,
    val family: String,
    val style: PhotoStyle?,
)

/**
 * The studio's choices in the order the row shows them (photo-styles round): Photo only's three frames, then the
 * styles by family, a group (Joy, Noel and Peace) as one tile under its group's name, showing the word chosen.
 */
internal fun studioOptions(
    frames: List<String>,
    styles: List<PhotoStyle>,
    chosen: String?,
): List<StudioStyleOption> {
    val photoOnly = frames.map { StudioStyleOption(it, FRAME_NAMES[it] ?: it, PHOTO_ONLY, null) }
    val shown = styles.groupBy { it.group }
    val decorated =
        styles.mapNotNull { style ->
            val group = style.group ?: return@mapNotNull StudioStyleOption(style.id, style.name, style.family, style)
            val members = shown[group].orEmpty()
            // The group's tile once, where its first member stands, as the member chosen (or its first).
            if (members.firstOrNull() !== style) return@mapNotNull null
            val pick = members.firstOrNull { it.id == chosen } ?: style
            StudioStyleOption(pick.id, pick.groupName ?: pick.name, pick.family, pick)
        }
    return photoOnly + decorated
}

/** "Heirloom Cream", "Midnight Velvet", "Winter Arch". */
internal val FRAME_NAMES =
    mapOf(PhotoFront.HEIRLOOM to "Heirloom Cream", PhotoFront.MIDNIGHT to "Midnight Velvet", PhotoFront.ARCH to "Winter Arch")

private const val PHOTO_ONLY = "Photo only"

/**
 * The STYLE row with the decorated styles (photo-styles round): small still previews of the sender's own card in one
 * row that scrolls sideways, each with its name under it and its family's name over the first of each family; the
 * chosen one sits on a cream plate, as the chips did.
 */
@Composable
internal fun StudioStyleRow(
    options: List<StudioStyleOption>,
    chosen: String,
    photo: Bitmap?,
    crop: Rect?,
    caption: String,
    year: Int,
    onChoose: (String) -> Unit,
) {
    // The photo small enough for a tile, made once per photo; its crop scaled with it.
    val small = remember(photo) { photo?.let(::tilePhoto) }
    val tileCrop =
        remember(small, crop) {
            val k = if (photo != null && small != null) small.width.toFloat() / photo.width else 1f
            crop?.let { Rect((it.left * k).toInt(), (it.top * k).toInt(), (it.right * k).toInt(), (it.bottom * k).toInt()) }
        }
    LazyRow(
        contentPadding = PaddingValues(horizontal = Spacing.s4),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        modifier = Modifier.fillMaxWidth().testTag("photoCardStyles"),
    ) {
        items(options, key = { it.family + it.id }) { option ->
            val first = options.first { it.family == option.family } === option
            StyleTile(
                option = option,
                familyLabel = option.family.takeIf { first },
                chosen = option.id == chosen,
                photo = small,
                crop = tileCrop,
                caption = caption,
                year = year,
                onClick = { onChoose(option.id) },
            )
        }
    }
}

@Composable
private fun StyleTile(
    option: StudioStyleOption,
    familyLabel: String?,
    chosen: Boolean,
    photo: Bitmap?,
    crop: Rect?,
    caption: String,
    year: Int,
    onClick: () -> Unit,
) {
    val plate = RoundedCornerShape(Radii.md)
    Column(
        modifier =
            Modifier
                .width(TILE_WIDTH)
                .clip(plate)
                .clickable(role = Role.RadioButton, onClick = onClick)
                .clearAndSetSemantics {
                    contentDescription = option.name
                    role = Role.RadioButton
                    selected = chosen
                }.testTag("photoCardFrame.${option.id}"),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(modifier = Modifier.fillMaxWidth().height(LABEL_HEIGHT)) {
            if (familyLabel != null) {
                Text(
                    familyLabel.uppercase(),
                    fontSize = 11.sp,
                    letterSpacing = 1.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.tableCreamSoft,
                    maxLines = 1,
                    softWrap = false,
                    modifier = Modifier.wrapContentWidth(Alignment.Start, unbounded = true).align(Alignment.CenterStart),
                )
            }
        }
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(plate)
                    .background(if (chosen) PantopusColors.tableCream else PantopusColors.tableGlass)
                    .border(1.dp, PantopusColors.tableGlassLine, plate)
                    .padding(Spacing.s1),
        ) {
            StyledFace(
                style = option.style,
                frame = option.style?.fallback ?: option.id,
                photo = photo,
                crop = crop,
                caption = caption,
                year = year,
                small = true,
                modifier = Modifier.fillMaxWidth(),
            )
        }
        Text(
            option.name,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.tableCream,
            textAlign = TextAlign.Center,
            maxLines = 2,
            lineHeight = 14.sp,
            modifier = Modifier.padding(top = Spacing.s1, bottom = Spacing.s1),
        )
    }
}

/**
 * A photo card's front drawn as the card is, from the sender's [photo] and the studio's [crop]: a decorated [style],
 * or Photo only's [frame]. Still; its layers small for the row's tiles, full size for the studio's preview.
 */
@Composable
internal fun StyledFace(
    style: PhotoStyle?,
    frame: String,
    photo: Bitmap?,
    crop: Rect?,
    caption: String,
    year: Int,
    small: Boolean,
    modifier: Modifier = Modifier,
) {
    val art = rememberCardFaceArt()
    val density = LocalDensity.current.density
    val painter = remember(art, density) { art?.let { CardFacePainter(it, density) } }
    val aspect = crop?.let { it.width().toFloat() / max(1, it.height()) }
    val layers = rememberStyleLayers(style, style?.shapeFor(aspect), small)
    val picture = remember(photo) { photo?.let { CardPicture(it) } }
    val words =
        remember(style, frame, caption, year, crop) {
            CardFaceWords(
                number = 0,
                caption = caption.trim(),
                paper = cardPaperColor(null),
                year = year,
                postmarkDay = "",
                note = "",
                from = "",
                frame = frame,
                style = style?.id,
                photoAspect = aspect,
            )
        }
    Box(
        modifier =
            modifier
                .aspectRatio(STUDIO_CARD_RATIO)
                .drawBehind {
                    val face = painter ?: return@drawBehind
                    drawIntoCanvas { face.drawFront(it.nativeCanvas, size.width, words, picture, layers = layers, crop = crop) }
                },
    )
}

/**
 * The studio's large preview of a decorated style (photo-styles round): the face painter's own drawing of the card,
 * still, with a clear box over the style's window that takes the pinch and drag of the crop, as the frames' box does.
 */
@Composable
internal fun StudioStylePreview(
    style: PhotoStyle,
    photo: Bitmap?,
    ratio: Float,
    scale: Float,
    offset: Offset,
    caption: String,
    year: Int,
    onBox: (IntSize) -> Unit,
    onGesture: (pan: Offset, zoom: Float) -> Unit,
) {
    var box by remember { mutableStateOf(IntSize.Zero) }
    val gesture by rememberUpdatedState(onGesture)
    val crop = remember(photo, ratio, scale, offset, box) { photo?.let { cropRect(it, ratio, scale, offset, box) } }
    BoxWithConstraints(
        modifier =
            Modifier
                .padding(horizontal = Spacing.s8, vertical = Spacing.s4)
                .fillMaxWidth()
                .aspectRatio(STUDIO_CARD_RATIO),
    ) {
        val density = LocalDensity.current
        val u = with(density) { maxWidth.toPx() } / 100f
        val window = remember(style, ratio, u) { RectF().also { style.photoBox(style.shapeFor(ratio), u, it) } }
        StyledFace(style, style.fallback, photo, crop, caption, year, small = false, modifier = Modifier.fillMaxWidth())
        with(density) {
            Box(
                modifier =
                    Modifier
                        .offset { IntOffset(window.left.toInt(), window.top.toInt()) }
                        .size(window.width().toDp(), window.height().toDp())
                        .onSizeChanged {
                            box = it
                            onBox(it)
                        }.pointerInput(photo) { detectTransformGestures { _, pan, zoom, _ -> gesture(pan, zoom) } }
                        .semantics { contentDescription = "Your photo" }
                        .testTag("photoCardCrop"),
            )
        }
    }
}

/** A group's words under the preview (Gilded Word: Joy · Noel · Peace), each its own style. */
@Composable
internal fun StudioWordChoice(
    words: List<PhotoStyle>,
    chosen: String,
    onChoose: (String) -> Unit,
    chip: @Composable (words: String, chosen: Boolean, tag: String, onClick: () -> Unit) -> Unit,
) {
    Row(modifier = Modifier.padding(horizontal = Spacing.s4), horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        words.forEach { style ->
            chip(style.word ?: style.name, style.id == chosen, "photoCardWord.${style.id}") { onChoose(style.id) }
        }
    }
}

/** At most 360 px on its long side: enough for a tile. */
private fun tilePhoto(photo: Bitmap): Bitmap {
    val long = max(photo.width, photo.height)
    if (long <= TILE_PHOTO) return photo
    val k = TILE_PHOTO.toFloat() / long
    return Bitmap.createScaledBitmap(photo, max(1, (photo.width * k).toInt()), max(1, (photo.height * k).toInt()), true)
}

private const val TILE_PHOTO = 360
private val TILE_WIDTH = 84.dp
private val LABEL_HEIGHT = 18.dp

/** The card's shape: 100 wide, 120 high. */
internal const val STUDIO_CARD_RATIO = 100f / 120f
