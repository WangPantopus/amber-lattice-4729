package app.pantopus.android.ui.screens.crewday

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import kotlinx.coroutines.launch
import java.io.File
import kotlin.math.roundToInt

/** The way back to photos that still wait to be looked at, and the page to do it. [onUse]: all of them, as they are now. */
@Composable
internal fun CrewDayPhotoCheckHost(
    check: CrewDayPhotoCheck,
    onUse: () -> Unit,
) {
    val photos by check.photos.collectAsStateWithLifecycle()
    val open by check.open.collectAsStateWithLifecycle()
    if (photos.isEmpty()) return
    if (!open) {
        CrewDayButton(
            if (photos.size == 1) "Check your photo" else "Check ${photos.size} photos",
            check::look,
            Modifier.testTag("crewDay.photos.check"),
            icon = PantopusIcon.Image,
        )
        return
    }
    Dialog(onDismissRequest = check::later, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        var covering by rememberSaveable { mutableStateOf<String?>(null) }
        var shown by rememberSaveable { mutableIntStateOf(0) }
        val at = shown.coerceIn(0, photos.lastIndex)
        val photo = photos[at]
        if (covering == photo.path) {
            CoverPage(check, photo) { covering = null }
        } else {
            CheckPage(photos, at, { shown = it }, { covering = photo.path }, { check.leaveOut(photo) }, onUse, check::later)
        }
    }
}

@Composable
private fun PhotoPage(
    title: String,
    onBack: () -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) = Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).systemBarsPadding()) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().padding(Spacing.s2)) {
        IconButton(onClick = onBack) { PantopusIconImage(PantopusIcon.ChevronLeft, "Back", tint = PantopusColors.appText) }
        Text(
            title,
            style = PantopusTextStyle.h3,
            color = PantopusColors.appText,
            modifier = Modifier.weight(1f).semantics { heading() },
        )
    }
    Column(
        modifier = Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        content = content,
    )
}

@Composable
@Suppress("LongParameterList")
private fun CheckPage(
    photos: List<File>,
    at: Int,
    onTurn: (Int) -> Unit,
    onCover: () -> Unit,
    onLeaveOut: () -> Unit,
    onUse: () -> Unit,
    onLater: () -> Unit,
) = PhotoPage(if (photos.size == 1) "Check this photo" else "Check these photos", onLater) {
    val which = "Photo ${at + 1} of ${photos.size}"
    AsyncImage(
        model = photos[at],
        contentDescription = "$which, in full",
        contentScale = ContentScale.Fit,
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(max = MOST_HIGH)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurfaceSunken),
    )
    if (photos.size > 1) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
            Step(PantopusIcon.ChevronLeft, "Photo before") { onTurn((at + photos.size - 1) % photos.size) }
            Text(
                which,
                style = smallBold,
                color = PantopusColors.appText,
                textAlign = TextAlign.Center,
                modifier = Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite },
            )
            Step(PantopusIcon.ChevronRight, "Next photo") { onTurn((at + 1) % photos.size) }
        }
    }
    CrewDayPair(
        { CrewDayButton("Cover a part", onCover, it.testTag("crewDay.photos.cover"), CrewDayButtonStyle.Secondary) },
        { CrewDayButton("Leave it out", onLeaveOut, it.testTag("crewDay.photos.leaveOut"), CrewDayButtonStyle.Secondary) },
    )
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        CrewDayHeading("Make sure it shows", style = smallBold)
        CrewDayChecks(listOf("No faces", "No license plates", "No house numbers or mail"))
        CrewDayQuiet("We remove the saved location. Nothing is sent before you use it.")
    }
    CrewDayButton(
        if (photos.size == 1) "Use this photo" else "Use these ${photos.size} photos",
        onUse,
        Modifier.testTag("crewDay.photos.use"),
    )
}

private val BOXES =
    listSaver<List<CrewDayCover>, Float>(
        save = { boxes -> boxes.flatMap { listOf(it.x, it.y, it.w, it.h) } },
        restore = { all -> all.chunked(4) { CrewDayCover(it[0], it[1], it[2], it[3]) } },
    )

/** Solid boxes over parts of one photo, drawn with a finger or set with buttons. Nothing is looked for or suggested. */
@Composable
private fun CoverPage(
    check: CrewDayPhotoCheck,
    photo: File,
    onDone: () -> Unit,
) = PhotoPage("Cover a part", onDone) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var boxes by rememberSaveable(stateSaver = BOXES) { mutableStateOf(emptyList()) }
    var chosen by rememberSaveable { mutableIntStateOf(-1) }
    var busy by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    val color = PantopusColors.appText.toArgb()

    fun put(
        now: List<CrewDayCover>,
        pick: Int = -1,
    ) {
        boxes = now
        chosen = pick
        problem = null
    }
    CrewDayQuiet("Draw over a face, a license plate or a house number. What you cover is gone from the photo.")
    CoverArea(photo, boxes, chosen, enabled = !busy, { put(boxes + it, boxes.size) }) { chosen = it }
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
            enabled = !busy,
            onChange = { by -> boxes = boxes.mapIndexed { i, box -> if (i == chosen) by(box) else box } },
            onOff = { put(boxes.filterIndexed { i, _ -> i != chosen }) },
        )
    }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CrewDayButton(
            "Add a box",
            { put(boxes + MIDDLE, boxes.size) },
            Modifier.testTag("crewDay.cover.add"),
            CrewDayButtonStyle.Secondary,
            PantopusIcon.Plus,
            enabled = !busy,
        )
        if (boxes.isNotEmpty()) {
            CrewDayPair(
                { CrewDayButton("Undo", { put(boxes.dropLast(1)) }, it, CrewDayButtonStyle.Quiet, enabled = !busy) },
                { CrewDayButton("Start again", { put(emptyList()) }, it, CrewDayButtonStyle.Quiet, enabled = !busy) },
            )
        }
    }
    CrewDayProblem(problem)
    CrewDayButton(
        "Cover it",
        {
            busy = true
            scope.launch {
                if (check.cover(context, photo, boxes, color)) onDone() else problem = NOT_COVERED
                busy = false
            }
        },
        Modifier.testTag("crewDay.cover.use"),
        busy = busy,
        enabled = boxes.isNotEmpty(),
    )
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
    var from by remember { mutableStateOf<Offset?>(null) }
    var to by remember { mutableStateOf(Offset.Zero) }
    val now by rememberUpdatedState(boxes)
    Box(Modifier.fillMaxWidth().background(PantopusColors.appSurfaceSunken), contentAlignment = Alignment.Center) {
        BoxWithConstraints(
            Modifier
                .heightIn(max = MOST_HIGH)
                .aspectRatio(shape, matchHeightConstraintsFirst = shape < 1f)
                .testTag("crewDay.cover.area")
                .pointerInput(enabled) {
                    if (!enabled) return@pointerInput
                    detectDragGestures(
                        onDragStart = {
                            from = it
                            to = it
                        },
                        onDragCancel = { from = null },
                        onDragEnd = {
                            from?.let { a -> between(a, to, size.width, size.height) }?.let(onDrawn)
                            from = null
                        },
                    ) { change, _ ->
                        change.consume()
                        to = change.position
                    }
                }.pointerInput(enabled) {
                    detectTapGestures { at ->
                        onChoose(now.indexOfLast { it.holds(at.x / size.width, at.y / size.height) })
                    }
                },
        ) {
            AsyncImage(photo, contentDescription = "Your photo", contentScale = ContentScale.FillBounds, modifier = Modifier.fillMaxSize())
            val drawn = from?.let { between(it, to, constraints.maxWidth, constraints.maxHeight) }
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
) {
    Step(PantopusIcon.ArrowLeft, "Move left", enabled) { onChange { it.changed(x = -STEP) } }
    Step(PantopusIcon.ArrowRight, "Move right", enabled) { onChange { it.changed(x = STEP) } }
    Step(PantopusIcon.ArrowUp, "Move up", enabled) { onChange { it.changed(y = -STEP) } }
    Step(PantopusIcon.ArrowDown, "Move down", enabled) { onChange { it.changed(y = STEP) } }
    Step(PantopusIcon.Plus, "Larger", enabled) { onChange { it.changed(-STEP / 2, -STEP / 2, STEP, STEP) } }
    Step(PantopusIcon.Minus, "Smaller", enabled) { onChange { it.changed(STEP / 2, STEP / 2, -STEP, -STEP) } }
    Step(PantopusIcon.Trash2, "Take this box off", enabled, onOff)
}

@Composable
private fun Step(
    icon: PantopusIcon,
    label: String,
    enabled: Boolean = true,
    onTap: () -> Unit,
) = IconButton(
    onClick = onTap,
    enabled = enabled,
    modifier = Modifier.size(Spacing.s12).border(1.dp, PantopusColors.appBorderStrong, RoundedCornerShape(Radii.lg)),
) { PantopusIconImage(icon, label, tint = PantopusColors.appText) }

private fun between(
    a: Offset,
    b: Offset,
    width: Int,
    height: Int,
): CrewDayCover? = CrewDayCover.between(a.x / width, a.y / height, b.x / width, b.y / height)

private fun Float.part(): String = "${(this * 100).roundToInt()}%"

private const val STEP = 0.02f
private val MIDDLE = CrewDayCover(0.4f, 0.4f, 0.2f, 0.2f)
private val MOST_HIGH = 420.dp
private val PICKED_LINE = 2.dp
private const val NOT_COVERED = "This phone couldn't draw the covered photo. Your photo is as it was. Leave it out, or try again."
