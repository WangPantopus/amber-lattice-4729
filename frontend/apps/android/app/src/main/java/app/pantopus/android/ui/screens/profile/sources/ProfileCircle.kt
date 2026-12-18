@file:Suppress("LongMethod", "TooManyFunctions", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.profile.sources

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.screens.profile.ProfileIconButton
import app.pantopus.android.ui.screens.profile.profileLargeText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import coil.compose.SubcomposeAsyncImage
import kotlin.math.sqrt

// The work circle (board 9; CONTRACT P2.6, p2.8): its card on Work, and the circle opened. The person in the middle,
// those they taught or led above, those they work beside on either side, those they learned from below. A solid line
// is a tie both sides confirmed, a dotted one a name typed and not confirmed. Under (or over) every face its name,
// what they did and the ink in a word. At the largest text each group is a list instead.

/** The circle opened over the page: loading, read (with whoever is chosen and the pieces the two share), or failed. */
sealed interface ProfileCircleState {
    data object Loading : ProfileCircleState

    data class Ready(
        val circle: ProfileCircle,
        val chosen: CirclePerson? = null,
        /** The pieces the person and [chosen] share; null while they are read. */
        val shared: List<WorkPiece>? = null,
    ) : ProfileCircleState

    data object Failed : ProfileCircleState
}

/** How far each face on the card starts after the one before (38 dp wide): they overlap by 10 dp, initials whole. */
private const val FACE_STEP = 28

private val GROUP_ORDER = listOf("taught_or_led", "works_beside", "learned_from")

// MARK: - The card on Work (board 7)

/** Faces, the server's sentence and the three groups counted, with "Open the circle". */
@Composable
internal fun CircleCard(
    block: ProfileBlock.Circle,
    onOpen: (() -> Unit)?,
) {
    val large = profileLargeText()
    val faces = block.circle.groups.flatMap { it.people }.take(5)
    Column(
        Modifier.sourcesCard().padding(start = 20.dp, end = 20.dp, top = 16.dp, bottom = 18.dp).testTag("profileSources.circle"),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        BlockTitle(
            title = block.title ?: "Work circle",
            more = if (block.opens) ProfileMore("Open the circle", ProfilePageLink.Circle) else null,
            onMore = onOpen.takeIf { block.opens },
        )
        val sentence: @Composable () -> Unit = {
            block.text?.let { Text(it, style = SourcesType.secondary.copy(color = PantopusColors.appText)) }
        }
        val faceRow: @Composable () -> Unit = {
            Box(Modifier.clearAndSetSemantics { }) {
                // Overlapping faces, each on a ring of the card's colour so its edge shows over the one before.
                faces.forEachIndexed { index, person ->
                    Box(
                        Modifier
                            .offset(x = (FACE_STEP * index).dp)
                            .size(38.dp)
                            .clip(if (person.kind == "business") RoundedCornerShape(10.dp) else CircleShape)
                            .background(PantopusColors.appSurface),
                        contentAlignment = Alignment.Center,
                    ) { CircleFace(person, size = 34.dp) }
                }
                Spacer(Modifier.width((FACE_STEP * (faces.size - 1) + 38).dp).height(38.dp))
            }
        }
        if (large) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                faceRow()
                sentence()
            }
        } else {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                faceRow()
                Box(Modifier.weight(1f)) { sentence() }
            }
        }
        val tiles = GROUP_ORDER.reversed().mapNotNull { block.circle.group(it) }
        if (large) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                tiles.forEach { GroupTile(it, large = true, Modifier.fillMaxWidth()) }
            }
        } else {
            Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                tiles.forEach { GroupTile(it, large = false, Modifier.weight(1f).fillMaxHeight()) }
            }
        }
    }
}

@Composable
private fun GroupTile(
    group: CircleGroup,
    large: Boolean,
    modifier: Modifier,
) {
    val count = maxOf(group.count, group.people.size)
    val content: @Composable () -> Unit = {
        Text("$count", style = SourcesType.h3.copy(fontSize = 20.sp, fontWeight = FontWeight.Bold))
        Text(group.title, style = SourcesType.caption)
    }
    Box(
        modifier
            .clip(RoundedCornerShape(14.dp))
            .background(PantopusColors.appSurfaceSunken)
            .padding(12.dp)
            .semantics(mergeDescendants = true) { },
    ) {
        if (large) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) { content() }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) { content() }
        }
    }
}

// MARK: - A face

/** A person's round face (or initials), a business's square badge, or a typed name or place's dotted ring. */
@Composable
internal fun CircleFace(
    person: CirclePerson,
    size: Dp,
    modifier: Modifier = Modifier,
    chosen: Boolean = false,
) {
    val business = person.kind == "business"
    val shape: Shape = if (business) RoundedCornerShape(size * 0.24f) else CircleShape
    val initials =
        person.name
            .orEmpty()
            .split(' ')
            .filter { it.isNotBlank() }
            .take(2)
            .joinToString("") { it.first().uppercase() }
    Box(
        modifier
            .size(size)
            .clip(shape)
            .background(if (business) PantopusColors.businessBg else PantopusColors.appSurfaceSunken)
            .drawWithContent {
                drawContent()
                val outline = shape.createOutline(this.size, layoutDirection, this)
                if (!person.signed) {
                    val w = 1.2.dp.toPx()
                    drawOutline(
                        outline,
                        PantopusColors.appTextSecondary,
                        style = Stroke(width = w * 2, pathEffect = PathEffect.dashPathEffect(floatArrayOf(2.dp.toPx(), 2.5.dp.toPx()))),
                    )
                } else {
                    val w = (if (chosen) 3.dp else 2.dp).toPx()
                    drawOutline(outline, if (chosen) PantopusColors.primary600 else PantopusColors.appText, style = Stroke(width = w * 2))
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        val letters: @Composable () -> Unit = {
            Text(
                initials.ifEmpty { "·" },
                style =
                    SourcesType.rowTitle.copy(
                        fontSize = with(LocalDensity.current) { (size.value * 0.32f).dp.toSp() },
                        lineHeight = with(LocalDensity.current) { (size.value * 0.4f).dp.toSp() },
                        fontWeight = FontWeight.SemiBold,
                        color = if (business) PantopusColors.business else PantopusColors.appText,
                    ),
            )
        }
        val url = person.portraitUrl
        if (url == null) {
            letters()
        } else {
            SubcomposeAsyncImage(
                model = url,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
                loading = { Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { letters() } },
                error = { Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { letters() } },
            )
        }
    }
}

// MARK: - The circle opened (board 9)

/** The whole circle over the page: the drawing (or lists at the largest text), the pieces shared, "Hired by". */
@Composable
internal fun ProfileCircleScreen(
    state: ProfileCircleState,
    header: ProfilePageHeader,
    onClose: () -> Unit,
    onChoose: (CirclePerson) -> Unit,
    onOpenPiece: (WorkPiece) -> Unit,
) {
    val firstName = header.firstName
    Column(Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("profileSources.circleScreen")) {
        Row(
            modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface).padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ProfileIconButton(icon = PantopusIcon.ChevronLeft, label = "Back", onClick = onClose, iconSize = 24.dp)
            Text(
                "Work circle",
                style = SourcesType.title,
                textAlign = TextAlign.Center,
                modifier = Modifier.weight(1f).semantics { heading() },
            )
            Spacer(Modifier.size(48.dp))
        }
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Who $firstName works with", style = SourcesType.h3, modifier = Modifier.semantics { heading() })
                Text(
                    "Drawn from the people named on $firstName's pieces. A solid line is a tie both sides confirmed. " +
                        "A dotted line is one $firstName said, not yet confirmed.",
                    style = SourcesType.secondary.copy(color = PantopusColors.appText),
                )
            }
            when (state) {
                ProfileCircleState.Loading ->
                    Box(Modifier.fillMaxWidth().height(320.dp).clip(RoundedCornerShape(20.dp)).background(PantopusColors.appSurfaceSunken))
                ProfileCircleState.Failed ->
                    Text("Couldn't open the circle. Try again in a moment.", style = SourcesType.secondary)
                is ProfileCircleState.Ready -> {
                    if (profileLargeText()) {
                        CircleLists(state.circle, state.chosen, onChoose)
                    } else {
                        CircleDiagram(
                            circle = state.circle,
                            centreName = header.name,
                            centrePortrait = header.portraitUrl,
                            centreSeed = header.userId,
                            chosen = state.chosen,
                            onChoose = onChoose,
                        )
                    }
                    state.chosen?.let { SharedPieces(it, state.shared, onOpenPiece) }
                    state.circle.hiredBy?.let { hired ->
                        Column(Modifier.sourcesCard().padding(16.dp)) { InkLineRow(line = hired) }
                    }
                    Text(
                        "People are here only for pieces they confirmed, or for names $firstName typed.",
                        style = SourcesType.secondary,
                        modifier =
                            Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(14.dp))
                                .background(PantopusColors.infoBg)
                                .padding(12.dp),
                    )
                }
            }
        }
    }
}

/** The pieces the person and the one chosen share, each opening the piece. */
@Composable
private fun SharedPieces(
    person: CirclePerson,
    pieces: List<WorkPiece>?,
    onOpenPiece: (WorkPiece) -> Unit,
) {
    Column(Modifier.sourcesCard().testTag("profileSources.circle.shared")) {
        Row(
            Modifier.fillMaxWidth().padding(16.dp).semantics(mergeDescendants = true) { },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            CircleFace(person, size = 40.dp)
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("With ${person.shownName}", style = SourcesType.title)
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    InkGlyph(if (person.signed) ProfileInk.Signed else ProfileInk.Said)
                    val together = if (person.sharedPieces == 1) "1 piece together" else "${person.sharedPieces} pieces together"
                    Text(listOf(circleWords(person), together).joinToString(" · "), style = SourcesType.caption)
                }
            }
        }
        if (pieces == null) {
            Box(Modifier.fillMaxWidth().height(56.dp))
        } else {
            pieces.forEach { piece ->
                SourcesDivider(Modifier.padding(horizontal = 16.dp))
                Row(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .clickable(role = Role.Button) { onOpenPiece(piece) }
                            .padding(horizontal = 16.dp, vertical = 12.dp)
                            .semantics(mergeDescendants = true) { },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Box(Modifier.size(44.dp).clip(RoundedCornerShape(9.dp)).background(PantopusColors.businessBg)) {
                        PieceImage(piece.coverUrl, iconSize = 20.dp)
                    }
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(piece.title, style = SourcesType.rowTitle)
                        Text(listOfNotNull(piece.whenText, piece.line.how).joinToString(" · "), style = SourcesType.caption)
                    }
                    PantopusIconImage(
                        icon = PantopusIcon.ChevronRight,
                        contentDescription = null,
                        size = 18.dp,
                        tint = PantopusColors.appTextMuted,
                    )
                }
            }
        }
    }
}

/** What they did and the ink in a word, under their name: "Carpenter · Signed", "First boss · Said". */
private fun circleWords(person: CirclePerson): String =
    listOfNotNull(person.did.takeIf { person.name != null }, person.inkWord).joinToString(" · ")

// MARK: - The circle as lists (the largest text)

@Composable
private fun CircleLists(
    circle: ProfileCircle,
    chosen: CirclePerson?,
    onChoose: (CirclePerson) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.testTag("profileSources.circle.lists")) {
        GROUP_ORDER.forEach { key ->
            val group = circle.group(key) ?: return@forEach
            if (group.people.isEmpty()) return@forEach
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SourcesOverline(group.title, modifier = Modifier.semantics { heading() })
                group.people.forEach { person ->
                    Row(
                        modifier =
                            Modifier
                                .fillMaxWidth()
                                .heightIn(min = 48.dp)
                                .clickable(onClickLabel = "Show the pieces you share", role = Role.Button) { onChoose(person) }
                                .padding(vertical = 6.dp)
                                .clearAndSetSemantics {
                                    contentDescription = person.spoken
                                    selected = person == chosen
                                },
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        CircleFace(person, size = 44.dp, chosen = person == chosen)
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(person.shownName, style = SourcesType.title)
                            person.did?.takeIf { person.name != null }?.let { Text(it, style = SourcesType.caption) }
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                InkGlyph(if (person.signed) ProfileInk.Signed else ProfileInk.Said)
                                Text(person.inkWord, style = SourcesType.caption)
                            }
                        }
                    }
                }
                val more = group.count - group.people.size
                if (more > 0) Text("$more more", style = SourcesType.caption)
            }
        }
    }
}

// MARK: - The drawing

/**
 * The drawing's fixed geometry in dp of a 360 dp wide canvas (as the iPhone's, checked so no line meets a word, a title
 * or another face for every number of people in each group).
 */
private object Geo {
    const val WIDTH = 360f
    const val HEIGHT = 596f
    val CENTRE = Offset(180f, 282f)
    const val CENTRE_RADIUS = 34f
    const val RADIUS = 24f

    /** Room for a two-line name, what they did and the ink's word at the largest size the drawing is used at. */
    const val LABEL_HEIGHT = 80f
    const val TOP_Y = 136f
    const val BOTTOM_Y = 480f

    /** Where a line to the row below bends: under the words of the people beside the person. */
    const val TURN_Y = 396f

    /** Beside: the nearer place on the left, the nearer on the right, then the farther ones. */
    val BESIDE_XS = listOf(110f, 250f, 36f, 324f)
    val TITLE_YS = mapOf("taught_or_led" to 6f, "works_beside" to 202f, "learned_from" to 398f)

    /** The text scale the drawing is drawn at, at most: above it the screen shows lists. */
    const val MOST_FONT_SCALE = 1.3f

    fun rowXs(count: Int): List<Float> =
        when (count) {
            1 -> listOf(180f)
            2 -> listOf(105f, 255f)
            else -> listOf(55f, 180f, 305f)
        }
}

private data class CircleSlot(
    val key: String,
    val person: CirclePerson?,
    /** "+3": how many more there are, in the last place of a full row. */
    val more: Int,
    val point: Offset,
    val group: String,
)

private fun slots(circle: ProfileCircle): List<CircleSlot> {
    fun fill(
        key: String,
        places: Int,
    ): List<Pair<CirclePerson?, Int>> {
        val group = circle.group(key) ?: return emptyList()
        val count = maxOf(group.count, group.people.size)
        if (count <= places) return group.people.take(places).map { it to 0 }
        return group.people.take(places - 1).map { it to 0 } + listOf(null to count - (places - 1))
    }
    val out = mutableListOf<CircleSlot>()
    val top = fill("taught_or_led", 3)
    top.forEachIndexed { i, (p, more) -> out += CircleSlot("top$i", p, more, Offset(Geo.rowXs(top.size)[i], Geo.TOP_Y), "taught_or_led") }
    fill("works_beside", 4).forEachIndexed { i, (p, more) ->
        out += CircleSlot("beside$i", p, more, Offset(Geo.BESIDE_XS[i], Geo.CENTRE.y), "works_beside")
    }
    val bottom = fill("learned_from", 3)
    bottom.forEachIndexed { i, (p, more) ->
        out += CircleSlot("bottom$i", p, more, Offset(Geo.rowXs(bottom.size)[i], Geo.BOTTOM_Y), "learned_from")
    }
    return out
}

@Composable
private fun CircleDiagram(
    circle: ProfileCircle,
    centreName: String,
    centrePortrait: String?,
    centreSeed: String?,
    chosen: CirclePerson?,
    onChoose: (CirclePerson) -> Unit,
) {
    val slots = slots(circle)
    BoxWithConstraints(Modifier.fillMaxWidth().testTag("profileSources.circle.diagram")) {
        // A narrower screen gets the whole drawing smaller, geometry and words alike.
        val scale = minOf(1f, maxWidth.value / Geo.WIDTH)
        val density = LocalDensity.current
        Box(Modifier.size((Geo.WIDTH * scale).dp, (Geo.HEIGHT * scale).dp)) {
            // The words' boxes hold up to this text size; above it the screen shows lists instead.
            CompositionLocalProvider(LocalDensity provides Density(density.density, minOf(density.fontScale, Geo.MOST_FONT_SCALE))) {
                Box(
                    Modifier
                        .wrapContentSize(Alignment.TopStart, unbounded = true)
                        .requiredSize(Geo.WIDTH.dp, Geo.HEIGHT.dp)
                        .graphicsLayer {
                            scaleX = scale
                            scaleY = scale
                            transformOrigin = TransformOrigin(0f, 0f)
                        },
                ) {
                    CircleLines(slots)
                    GROUP_ORDER.forEach { key ->
                        val group = circle.group(key) ?: return@forEach
                        val y = Geo.TITLE_YS[key] ?: return@forEach
                        SourcesOverline(
                            group.title,
                            modifier =
                                Modifier
                                    .offset(y = y.dp)
                                    .background(PantopusColors.appBg)
                                    .padding(end = 8.dp)
                                    .semantics { heading() },
                        )
                    }
                    CentreFace(centreName, centrePortrait, centreSeed)
                    slots.forEach { slot ->
                        SlotFace(slot, chosen, onChoose)
                        SlotWords(slot, onChoose)
                    }
                }
            }
        }
    }
}

@Composable
private fun CentreFace(
    name: String,
    portrait: String?,
    seed: String?,
) {
    val size = (Geo.CENTRE_RADIUS * 2).dp
    Box(
        Modifier
            .offset((Geo.CENTRE.x - Geo.CENTRE_RADIUS).dp, (Geo.CENTRE.y - Geo.CENTRE_RADIUS).dp)
            .size(size)
            .clip(CircleShape)
            .background(PantopusColors.appBg)
            .border(3.dp, PantopusColors.appText, CircleShape)
            .padding(3.dp)
            .clip(CircleShape)
            .semantics { contentDescription = name },
    ) {
        app.pantopus.android.ui.screens.profile.ProfileAvatar(
            name = name,
            photoUrl = portrait,
            seed = seed,
            size = size - 6.dp,
        )
    }
}

@Composable
private fun SlotFace(
    slot: CircleSlot,
    chosen: CirclePerson?,
    onChoose: (CirclePerson) -> Unit,
) {
    val size = (Geo.RADIUS * 2).dp
    val at = Modifier.offset((slot.point.x - Geo.RADIUS).dp, (slot.point.y - Geo.RADIUS).dp)
    val person = slot.person
    if (person != null) {
        CircleFace(
            person = person,
            size = size,
            chosen = person == chosen,
            modifier =
                at
                    .clickable(onClickLabel = "Show the pieces you share", role = Role.Button) { onChoose(person) }
                    .semantics {
                        contentDescription = person.spoken
                        selected = person == chosen
                    },
        )
    } else {
        Box(
            at
                .size(size)
                .clip(CircleShape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, CircleShape)
                .semantics { contentDescription = "${slot.more} more" },
            contentAlignment = Alignment.Center,
        ) {
            Text("+${slot.more}", style = SourcesType.rowTitle.copy(fontSize = 14.sp, lineHeight = 18.sp, fontWeight = FontWeight.SemiBold))
        }
    }
}

/** The name, then what they did and the ink's word: above the face in the row above the person, below elsewhere. */
@Composable
private fun SlotWords(
    slot: CircleSlot,
    onChoose: (CirclePerson) -> Unit,
) {
    val above = slot.group == "taught_or_led"
    val width = if (slot.group == "works_beside") 72f else 90f
    val top =
        if (above) {
            slot.point.y - Geo.RADIUS - 4f - Geo.LABEL_HEIGHT
        } else {
            slot.point.y + Geo.RADIUS + 4f
        }
    val nameStyle =
        SourcesType.caption.copy(fontSize = 12.sp, lineHeight = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
    val wordsStyle = SourcesType.caption.copy(fontSize = 11.sp, lineHeight = 14.sp)
    val person = slot.person
    Column(
        modifier =
            Modifier
                .offset((slot.point.x - width / 2).dp, top.dp)
                .size(width.dp, Geo.LABEL_HEIGHT.dp)
                .then(if (person != null) Modifier.clickable(role = Role.Button) { onChoose(person) } else Modifier)
                .clearAndSetSemantics { },
        verticalArrangement = if (above) Arrangement.Bottom else Arrangement.Top,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (person != null) {
            Text(person.shownName, style = nameStyle, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
            // The ink's word is never cut: what they did gets its own (shortened) line, the word under it.
            if (person.name != null && person.did != null) {
                Text(person.did, style = wordsStyle, textAlign = TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Text(person.inkWord, style = wordsStyle, textAlign = TextAlign.Center, maxLines = 1)
        } else {
            Text("${slot.more} more", style = wordsStyle, textAlign = TextAlign.Center, maxLines = 1)
        }
    }
}

/**
 * From the edge of the person's face to the edge of each other face: solid when both sides confirmed, dotted for one
 * in the person's words. Every line touches only the two faces it joins: a farther face beside the person is reached by
 * an arc over the nearer one, never through it (a line from face to face would read as a tie between those two).
 */
@Composable
private fun CircleLines(slots: List<CircleSlot>) {
    val colour = PantopusColors.appTextMuted
    Canvas(Modifier.size(Geo.WIDTH.dp, Geo.HEIGHT.dp).clearAndSetSemantics { }) {
        val u = 1.dp.toPx()
        val previous = mutableMapOf<Boolean, Offset>()
        slots.forEach { slot ->
            val left = slot.point.x < Geo.CENTRE.x
            val path = linePath(slot, if (slot.group == "works_beside") previous[left] else null, u)
            if (slot.group == "works_beside") previous[left] = slot.point
            val said = slot.person?.let { !it.signed } ?: false
            drawPath(
                path,
                colour,
                style =
                    Stroke(
                        width = 1.5f * u,
                        cap = StrokeCap.Round,
                        pathEffect = if (said) PathEffect.dashPathEffect(floatArrayOf(2f * u, 4f * u)) else null,
                    ),
            )
        }
    }
}

private fun linePath(
    slot: CircleSlot,
    previous: Offset?,
    u: Float,
): Path =
    when (slot.group) {
        "works_beside" -> besidePath(slot.point, previous, u)
        "taught_or_led" -> abovePath(slot.point, u)
        else -> belowPath(slot.point, u)
    }

/**
 * Beside the person: the nearer face by a straight line along the row; a farther one ([previous] is the nearer face on
 * that side) from the person, bent over the nearer face (as on the web and iPhone).
 */
private fun besidePath(
    p: Offset,
    previous: Offset?,
    u: Float,
): Path {
    val c = Geo.CENTRE
    val side = if (p.x < c.x) -1f else 1f
    if (previous == null) {
        return Path().apply {
            moveTo((c.x + side * Geo.CENTRE_RADIUS) * u, c.y * u)
            lineTo((p.x - side * Geo.RADIUS) * u, c.y * u)
        }
    }
    val diagonal = sqrt(0.5f)
    val fromX = c.x + side * Geo.CENTRE_RADIUS * diagonal
    val fromY = c.y - Geo.CENTRE_RADIUS * diagonal
    val toX = p.x - side * Geo.RADIUS * diagonal
    val toY = c.y - Geo.RADIUS * diagonal
    val over = c.y - Geo.RADIUS - ARC_RISE
    return Path().apply {
        moveTo(fromX * u, fromY * u)
        cubicTo((fromX + side * ARC_PULL) * u, over * u, (toX - side * ARC_PULL) * u, over * u, toX * u, toY * u)
    }
}

/** How far the arc to a farther face rises above the faces, and how far its ends lean along the row. */
private const val ARC_RISE = 20f
private const val ARC_PULL = 24f

/** Up to the row above: a curve from the top of the person's face to the bottom of the other's. */
private fun abovePath(
    p: Offset,
    u: Float,
): Path {
    val c = Geo.CENTRE
    val start = Offset(c.x, c.y - Geo.CENTRE_RADIUS)
    val end = Offset(p.x, p.y + Geo.RADIUS)
    val bend = (start.y + end.y) / 2
    return Path().apply {
        moveTo(start.x * u, start.y * u)
        cubicTo(start.x * u, bend * u, end.x * u, bend * u, end.x * u, end.y * u)
    }
}

/** Down to the row below: straight down past the words beside the person, then on to the face below. */
private fun belowPath(
    p: Offset,
    u: Float,
): Path {
    val c = Geo.CENTRE
    val start = Offset(c.x, c.y + Geo.CENTRE_RADIUS)
    val turn = Offset(c.x, Geo.TURN_Y)
    val end = Offset(p.x, p.y - Geo.RADIUS)
    val bend = (turn.y + end.y) / 2
    return Path().apply {
        moveTo(start.x * u, start.y * u)
        lineTo(turn.x * u, turn.y * u)
        cubicTo(turn.x * u, bend * u, end.x * u, bend * u, end.x * u, end.y * u)
    }
}
