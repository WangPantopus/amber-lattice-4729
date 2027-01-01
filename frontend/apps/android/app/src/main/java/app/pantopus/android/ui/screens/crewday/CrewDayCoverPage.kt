package app.pantopus.android.ui.screens.crewday

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitTouchSlopOrCancellation
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.drag
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import kotlinx.coroutines.launch
import java.io.File
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Solid boxes over parts of one photo, drawn with a finger or set with buttons. Nothing is looked for or suggested. */
@Composable
internal fun CrewDayCoverPage(
    check: CrewDayPhotoCheck,
    photo: File,
    drawing: CrewDayCoverDrawing,
    onDone: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val color = PantopusColors.appText.toArgb()

    fun cover() {
        drawing.busy = true
        drawing.asking = false
        scope.launch {
            val covered = check.cover(context, photo, drawing.boxes, color)
            drawing.busy = false
            if (covered) onDone() else drawing.problem = NOT_COVERED
        }
    }
    CrewDayPhotoPage("Cover a part", photo.path, { drawing.back(onDone) }, bar = { CoverBar(drawing, ::cover, onDone) }) {
        CrewDayQuiet("Draw over a face, a license plate or a house number. What you cover is gone from the photo.")
        CoverArea(photo, drawing.boxes, drawing.chosen, enabled = !drawing.busy, { drawing.put(drawing.boxes + it, drawing.boxes.size) }) {
            drawing.chosen = it
        }
        Drawn(drawing)
    }
}

/** "Cover it", or the question before what was drawn is thrown away. */
@Composable
private fun CoverBar(
    drawing: CrewDayCoverDrawing,
    onCover: () -> Unit,
    onDrop: () -> Unit,
) {
    CrewDayProblem(drawing.problem)
    if (drawing.asking) {
        CrewDayPhotoQuestion("Cover what you drew?", "Without it the photo shows everything.")
        CrewDayPair(
            { CrewDayButton("Don't cover it", onDrop, it.testTag("crewDay.cover.drop"), CrewDayButtonStyle.Secondary) },
            { CrewDayButton("Cover it", onCover, it.testTag("crewDay.cover.use")) },
        )
    } else {
        CrewDayButton(
            "Cover it",
            onCover,
            Modifier.testTag("crewDay.cover.use"),
            busy = drawing.busy,
            enabled = drawing.boxes.isNotEmpty(),
        )
    }
}

/** Where the boxes are, said and changed with buttons. */
@Composable
private fun Drawn(drawing: CrewDayCoverDrawing) {
    val boxes = drawing.boxes
    val chosen = drawing.chosen
    val one = boxes.getOrNull(chosen)
    Text(
        listOfNotNull(
            if (boxes.size == 1) "1 part is covered." else "${boxes.size} parts are covered.",
            one?.let { "Part ${chosen + 1} starts ${it.x.part()} from the left and ${it.y.part()} from the top." },
            one?.let { "It is ${it.w.part()} wide and ${it.h.part()} high." },
        ).joinToString(" "),
        style = PantopusTextStyle.small,
        color = PantopusColors.appTextSecondary,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
    )
    if (one != null) {
        Moves(
            chosen + 1,
            enabled = !drawing.busy,
            onChange = { by -> drawing.put(boxes.mapIndexed { i, box -> if (i == chosen) by(box) else box }, chosen) },
            onOff = { drawing.put(boxes.filterIndexed { i, _ -> i != chosen }) },
        )
    }
    CrewDayButton(
        "Add a box",
        { drawing.put(boxes + MIDDLE, boxes.size) },
        Modifier.testTag("crewDay.cover.add"),
        CrewDayButtonStyle.Secondary,
        PantopusIcon.Plus,
        enabled = !drawing.busy,
    )
    if (drawing.canUndo) {
        CrewDayPair(
            { CrewDayButton("Undo", drawing::undo, it.testTag("crewDay.cover.undo"), CrewDayButtonStyle.Quiet, enabled = !drawing.busy) },
            {
                val some = boxes.isNotEmpty() && !drawing.busy
                CrewDayButton("Start again", { drawing.put(emptyList()) }, it, CrewDayButtonStyle.Quiet, enabled = some)
            },
        )
    }
}

/** The photo with its boxes, in the photo's own shape, so that a box stands where it will be drawn. */
@Composable
private fun CoverArea(
    photo: File,
    boxes: List<CrewDayCover>,
    chosen: Int,
    enabled: Boolean,
    onDrawn: (CrewDayCover) -> Unit,
    onChoose: (Int) -> Unit,
) {
    val shape = remember(photo) { photo.shape() }
    // Around everything the finger went over, not only from where it began to where it is.
    var way by remember { mutableStateOf<Rect?>(null) }
    val draw by rememberUpdatedState(onDrawn)
    val now by rememberUpdatedState(boxes)
    Box(Modifier.fillMaxWidth().background(PantopusColors.appSurfaceSunken), contentAlignment = Alignment.Center) {
        BoxWithConstraints(
            Modifier
                .heightIn(max = PHOTO_MOST_HIGH)
                .aspectRatio(shape, matchHeightConstraintsFirst = shape < 1f)
                .testTag("crewDay.cover.area")
                .pointerInput(enabled) {
                    if (!enabled) return@pointerInput
                    way = null
                    awaitEachGesture {
                        val down = awaitFirstDown(requireUnconsumed = false)
                        val begun = awaitTouchSlopOrCancellation(down.id) { change, _ -> change.consume() }
                        if (begun != null) {
                            way = Rect(down.position, down.position).with(begun.position)
                            // A way that is cut off keeps its box: it was seen on the photo, and Undo takes it off.
                            drag(begun.id) { change ->
                                way = way?.with(change.position)
                                change.consume()
                            }
                            way?.let { draw(it.box(size.width, size.height, LEAST_BOX.toPx())) }
                            way = null
                        }
                    }
                }.pointerInput(enabled) {
                    detectTapGestures { at ->
                        onChoose(now.indexOfLast { it.holds(at.x / size.width, at.y / size.height) })
                    }
                },
        ) {
            AsyncImage(photo, contentDescription = "Your photo", contentScale = ContentScale.FillBounds, modifier = Modifier.fillMaxSize())
            val least = with(LocalDensity.current) { LEAST_BOX.toPx() }
            val drawn = way?.box(constraints.maxWidth, constraints.maxHeight, least)
            (boxes + listOfNotNull(drawn)).forEachIndexed { at, box ->
                val picked = at == chosen && at < boxes.size
                Box(
                    Modifier
                        .offset(maxWidth * box.x, maxHeight * box.y)
                        .size(maxWidth * box.w, maxHeight * box.h)
                        .background(PantopusColors.appText)
                        .then(if (picked) Modifier.border(PICKED_LINE, PantopusColors.primary500) else Modifier)
                        // A finger's way to a box; a screen reader gets each one, and the buttons below move it.
                        .semantics { contentDescription = "Covered part ${at + 1} of ${boxes.size}" },
                )
            }
        }
    }
}

/** For a finger, and for whoever uses a screen reader: they move the chosen box, change its size or take it off. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Moves(
    number: Int,
    enabled: Boolean,
    onChange: ((CrewDayCover) -> CrewDayCover) -> Unit,
    onOff: () -> Unit,
) = FlowRow(
    modifier = Modifier.fillMaxWidth().semantics { contentDescription = "Covered part $number" },
    horizontalArrangement = Arrangement.spacedBy(Spacing.s2, Alignment.CenterHorizontally),
    verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    // Moving, then size and taking it off: never one button left alone in a row.
    maxItemsInEachRow = MOVES,
) {
    CrewDayPhotoStep(PantopusIcon.ArrowLeft, "Move left", enabled) { onChange { it.changed(x = -STEP) } }
    CrewDayPhotoStep(PantopusIcon.ArrowRight, "Move right", enabled) { onChange { it.changed(x = STEP) } }
    CrewDayPhotoStep(PantopusIcon.ArrowUp, "Move up", enabled) { onChange { it.changed(y = -STEP) } }
    CrewDayPhotoStep(PantopusIcon.ArrowDown, "Move down", enabled) { onChange { it.changed(y = STEP) } }
    CrewDayPhotoStep(PantopusIcon.Plus, "Larger", enabled) { onChange { it.changed(-STEP / 2, -STEP / 2, STEP, STEP) } }
    CrewDayPhotoStep(PantopusIcon.Minus, "Smaller", enabled) { onChange { it.changed(STEP / 2, STEP / 2, -STEP, -STEP) } }
    CrewDayPhotoStep(PantopusIcon.Trash2, "Take this box off", enabled, onOff)
}

@Composable
internal fun CrewDayPhotoStep(
    icon: PantopusIcon,
    label: String,
    enabled: Boolean = true,
    onTap: () -> Unit,
) = IconButton(
    onClick = onTap,
    enabled = enabled,
    modifier = Modifier.size(Spacing.s12).border(1.dp, PantopusColors.appBorderStrong, RoundedCornerShape(Radii.lg)),
) { PantopusIconImage(icon, label, tint = PantopusColors.appText) }

private fun Rect.with(point: Offset) = Rect(min(left, point.x), min(top, point.y), max(right, point.x), max(bottom, point.y))

private fun Rect.box(
    width: Int,
    height: Int,
    least: Float,
) = CrewDayCover.around(left / width, top / height, right / width, bottom / height, least / width, least / height)

private fun Float.part(): String = "${(this * 100).roundToInt()}%"

private const val STEP = 0.02f
private const val MOVES = 4
private val MIDDLE = CrewDayCover(0.4f, 0.4f, 0.2f, 0.2f)
private val PICKED_LINE = 2.dp

/** A finger's way over a license plate is flat: a box is never thinner than this. */
private val LEAST_BOX = 24.dp
private const val NOT_COVERED = "This phone couldn't draw the covered photo. Your photo is as it was. Leave it out, or try again."
