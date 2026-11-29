@file:Suppress("MagicNumber")
@file:OptIn(ExperimentalFoundationApi::class)

package app.pantopus.android.ui.screens.moments.studio

import android.graphics.BitmapFactory
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.moments.MomentMediaFile
import app.pantopus.android.ui.screens.moments.components.centredAt
import app.pantopus.android.ui.screens.moments.compose.MomentsComposeUiState
import app.pantopus.android.ui.screens.moments.compose.marks.MomentCutout
import app.pantopus.android.ui.screens.moments.compose.marks.MomentCutoutStore
import app.pantopus.android.ui.screens.moments.compose.marks.MomentPlacement
import app.pantopus.android.ui.screens.moments.compose.marks.detectPlacementGestures
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.sin

/*
 * "Pulse, reinvented"'s Studio, phase 0 step 4: cutouts (iPhone #4985). A long press on the Studio's photo lifts the thing
 * under the finger ([MomentCutoutLift]) where it was; "Your cutouts" in the tray puts one kept on this phone in the middle.
 */

/**
 * Over the Studio's photo (filling the screen, cropped as it is drawn): a long press calls [onLift] with where the finger
 * was, as shares of the picture.
 */
@Composable
internal fun StudioCutoutPress(
    state: MomentsComposeUiState,
    onLift: (Float, Float) -> Unit,
) {
    val photo = (state.media as? MomentMediaFile.Photo)?.file ?: return
    val pictureSize by produceState<IntSize?>(null, photo) {
        value =
            withContext(Dispatchers.IO) {
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeFile(photo.path, bounds)
                IntSize(bounds.outWidth, bounds.outHeight).takeIf { it.width > 0 && it.height > 0 }
            }
    }
    val lift by rememberUpdatedState(onLift)
    val shown by rememberUpdatedState(pictureSize)
    Box(
        modifier =
            Modifier
                .fillMaxSize()
                .pointerInput(Unit) {
                    awaitEachGesture {
                        val down = awaitFirstDown(requireUnconsumed = false)
                        val ended =
                            withTimeoutOrNull(viewConfiguration.longPressTimeoutMillis) {
                                do {
                                    val changes = awaitPointerEvent().changes
                                    val finger = changes.singleOrNull() ?: break
                                    if (!finger.pressed || finger.isConsumed) break
                                } while ((finger.position - down.position).getDistance() <= viewConfiguration.touchSlop)
                                true
                            }
                        if (ended == null) {
                            val picture = shown ?: return@awaitEachGesture
                            val scale = max(size.width / picture.width.toFloat(), size.height / picture.height.toFloat())
                            val left = (size.width - picture.width * scale) / 2
                            val top = (size.height - picture.height * scale) / 2
                            lift((down.position.x - left) / (picture.width * scale), (down.position.y - top) / (picture.height * scale))
                            do {
                                val event = awaitPointerEvent()
                                event.changes.forEach { it.consume() }
                            } while (event.changes.any { it.pressed })
                        }
                    }
                }.testTag("moments.studio.cutoutPress")
                .semantics {
                    customActions =
                        listOf(
                            CustomAccessibilityAction("Lift the thing in the middle as a cutout") {
                                lift(0.5f, 0.5f)
                                true
                            },
                        )
                },
    )
}

/** Transforms shown live while the photo still holds the previous baked image. */
@Stable
internal class StudioCanvasPreview {
    val placement = mutableStateOf<MomentPlacement?>(null)
    var cutout by mutableStateOf<MomentCutout?>(null)
    var pendingCutout by mutableStateOf<Int?>(null)
}

@Composable
internal fun StudioCutoutItems(
    state: MomentsComposeUiState,
    whole: StudioWholeView?,
    preview: StudioCanvasPreview,
    onMove: (MomentCutout, IntSize) -> Unit,
) {
    LaunchedEffect(state.media, state.notice) {
        preview.pendingCutout = null
        if (state.notice != null) preview.cutout = null
    }
    if (whole == null || state.media !is MomentMediaFile.Photo || state.posting) return
    StudioCutoutHandles(
        cutouts = state.marks.cutouts,
        moving = preview.cutout,
        onMoving = { preview.cutout = it },
        onDone = {
            // The saved mark can already be in canvas coordinates before the JPEG is ready.
            preview.cutout = null
            preview.pendingCutout = it.id
            onMove(it, whole.size)
        },
        onCancel = { preview.cutout = null },
    )
}

/** The Studio already bakes cutouts into the photo. These touch surfaces move that same mark and export it once on release. */
@Composable
private fun StudioCutoutHandles(
    cutouts: List<MomentCutout>,
    moving: MomentCutout?,
    onMoving: (MomentCutout) -> Unit,
    onDone: (MomentCutout) -> Unit,
    onCancel: () -> Unit,
) {
    if (cutouts.isEmpty()) return
    val show by rememberUpdatedState(onMoving)
    val save by rememberUpdatedState(onDone)
    val discard by rememberUpdatedState(onCancel)
    val reach = LocalStudioReach.current ?: return
    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        val frame = Size(constraints.maxWidth.toFloat(), constraints.maxHeight.toFloat())
        if (frame.isEmpty()) return@BoxWithConstraints
        val density = LocalDensity.current
        cutouts.forEach { saved ->
            key(saved.id) {
                val item = moving?.takeIf { it.id == saved.id } ?: saved
                val latest by rememberUpdatedState(item)
                val (halfWidth, halfHeight) = item.rotatedHalfSize(frame.width)
                Box(
                    modifier =
                        Modifier
                            .centredAt(frame.width * item.x, frame.height * item.y)
                            .size(
                                maxOf(STUDIO_ITEM_TOUCH, with(density) { (2 * halfWidth).toDp() }),
                                maxOf(STUDIO_ITEM_TOUCH, with(density) { (2 * halfHeight).toDp() }),
                            ).studioItemDrag()
                            .pointerInput(saved.id, frame, reach) {
                                dragCutout(frame, reach, { latest }, { show(it) }, { save(it) }, { discard() })
                            }.testTag("moments.studio.cutout")
                            .semantics { contentDescription = "Cutout. Drag to move it, pinch to size it, twist to turn it." },
                )
            }
        }
    }
}

private suspend fun PointerInputScope.dragCutout(
    frame: Size,
    reach: StudioReach,
    latest: () -> MomentCutout,
    show: (MomentCutout) -> Unit,
    save: (MomentCutout) -> Unit,
    discard: () -> Unit,
) {
    var moving: MomentCutout? = null

    fun cancel() {
        if (moving != null) discard()
        moving = null
    }
    try {
        detectPlacementGestures(
            onStart = {},
            onGesture = { _, pan, zoom, turn ->
                val next = (moving ?: latest()).transformed(frame, reach, pan, zoom, turn)
                moving = next
                show(next)
            },
            onEnd = {
                moving?.let(save)
                moving = null
            },
            onCancel = ::cancel,
        )
    } finally {
        cancel()
    }
}

private fun MomentCutout.transformed(
    frame: Size,
    reach: StudioReach,
    pan: Offset,
    zoom: Float,
    rotation: Float,
): MomentCutout {
    val grown = (width * zoom).coerceIn(0.05f, 1.5f)
    val degrees = (turn + rotation) % 360f
    val (halfX, halfY) = rotatedHalfSize(frame.width, grown, degrees)
    val nextX = reach.x((x + pan.x / frame.width).toDouble(), (halfX / frame.width).toDouble())
    val nextY = reach.y((y + pan.y / frame.height).toDouble(), (halfY / frame.height).toDouble())
    return MomentCutout(id, image, nextX.toFloat(), nextY.toFloat(), grown, degrees)
}

/** Half of the cutout's rotated extent on the photo, in screen pixels. */
internal fun MomentCutout.rotatedHalfSize(
    frameWidth: Float,
    share: Float = width,
    degrees: Float = turn,
): Pair<Float, Float> {
    val w = frameWidth * share / 2
    val h = w * image.height / image.width.coerceAtLeast(1)
    val radians = Math.toRadians(degrees.toDouble())
    val across = abs(cos(radians)).toFloat()
    val down = abs(sin(radians)).toFloat()
    return (w * across + h * down) to (w * down + h * across)
}

/** "Your cutouts" in the tray: the ones [account] kept on this phone, newest first. A tap places one; a long press offers Remove. */
@Composable
internal fun StudioYourCutoutsRow(
    account: String?,
    onPlace: (File) -> Unit,
) {
    val context = LocalContext.current
    var changed by remember { mutableIntStateOf(0) }
    val kept by produceState<List<Pair<File, ImageBitmap>>>(emptyList(), changed, account) {
        value =
            withContext(Dispatchers.IO) {
                MomentCutoutStore.list(context, account).mapNotNull { file ->
                    MomentCutoutStore.read(file)?.let { file to it.asImageBitmap() }
                }
            }
    }
    if (kept.isEmpty()) return
    var removing by remember { mutableStateOf<File?>(null) }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Text(
            text = "Your cutouts",
            color = Color.White,
            fontSize = 15.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.semantics { heading() },
        )
        LazyRow(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            items(kept, key = { it.first.name }) { (file, image) ->
                val shape = RoundedCornerShape(12.dp)
                Box(
                    contentAlignment = Alignment.Center,
                    modifier =
                        Modifier
                            .size(64.dp)
                            .clip(shape)
                            .background(PantopusColors.studioPillFill)
                            .border(1.dp, PantopusColors.studioPillOutline, shape)
                            .combinedClickable(
                                onClick = { if (removing == file) removing = null else onPlace(file) },
                                onLongClick = { removing = file },
                            ).testTag("moments.studio.yourCutout")
                            .clearAndSetSemantics {
                                contentDescription = "A cutout you kept. Puts it in the middle of the photo."
                                customActions =
                                    listOf(
                                        CustomAccessibilityAction("Remove from your cutouts") {
                                            MomentCutoutStore.remove(file)
                                            changed++
                                            true
                                        },
                                    )
                            },
                ) {
                    Image(bitmap = image, contentDescription = null, contentScale = ContentScale.Fit, modifier = Modifier.size(56.dp))
                    if (removing == file) {
                        Text(
                            text = "Remove",
                            color = Color.White,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier =
                                Modifier
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(PantopusColors.momentDim)
                                    .combinedClickable(onClick = {
                                        MomentCutoutStore.remove(file)
                                        removing = null
                                        changed++
                                    })
                                    .testTag("moments.studio.yourCutout.remove"),
                        )
                    }
                }
            }
        }
    }
}
