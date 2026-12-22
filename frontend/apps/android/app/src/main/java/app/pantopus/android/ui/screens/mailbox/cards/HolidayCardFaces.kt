@file:Suppress("PackageNaming", "MagicNumber", "LongParameterList")

package app.pantopus.android.ui.screens.mailbox.cards

import androidx.compose.animation.core.EaseOut
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.em
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.models.mailbox.CardSignature
import app.pantopus.android.data.api.models.mailbox.v2.MailCardFront
import app.pantopus.android.ui.screens.mailbox.cards.HolidayCardArt.agedEdges
import app.pantopus.android.ui.screens.mailbox.cards.HolidayCardArt.paperGrain
import app.pantopus.android.ui.screens.mailbox.cards.table.CardPrintPhoto
import app.pantopus.android.ui.screens.mailbox.cards.table.CardTableBack
import app.pantopus.android.ui.screens.mailbox.cards.table.CardTableFront
import app.pantopus.android.ui.screens.mailbox.cards.table.READ_ON
import app.pantopus.android.ui.screens.mailbox.cards.table.READ_ON_SPOKEN
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.rememberReduceMotion
import coil.compose.AsyncImage

/**
 * Sizes on a card as parts of its width, as the printed card has them; the lettering is printed, so it keeps its size
 * whatever the phone's text size (the note is read out in full to a screen reader).
 */
private class CardScale(
    private val widthPx: Float,
    private val density: Density,
) {
    fun dp(part: Float): Dp = with(density) { (widthPx * part).toDp() }

    fun sp(part: Float): TextUnit = with(density) { (widthPx * part).toSp() }

    fun px(part: Float): Float = widthPx * part
}

/**
 * A thank-you card's line under its picture ("THANK YOU, 2026"; cards-next Wave 5), for every face and back drawn inside:
 * the send flow with a thank-you design, and a thank-you card's pages. Null: CHRISTMAS and the year, as today. As the
 * web's `CardStripContext`.
 */
val LocalCardStrip = compositionLocalOf<String?> { null }

/** The back's last line: "PANTOPUS POST · THANK YOU 2026" for a [strip], as "CHRISTMAS 2026" is printed today. */
fun backFoot(
    strip: String?,
    year: Int,
): String = "PANTOPUS POST · " + (strip?.replaceFirst(Regex(",\\s*"), " ") ?: "CHRISTMAS $year")

/**
 * The picture side of a Christmas card: the founder's photo (with its own cream border) and, under it, the strip the
 * app prints as the original card had it: the picture's caption by hand, CHRISTMAS, 2026, and a red postmark with the
 * day it was mailed ([mailedOn]; none while it's being written). [pictureHeight] is the server's height for a picture
 * the app doesn't carry, so the card has its shape (plain paper) while the picture loads.
 */
@Composable
fun HolidayCardFront(
    design: String,
    caption: String?,
    paper: String?,
    year: Int,
    modifier: Modifier = Modifier,
    mailedOn: String? = null,
    thumb: Boolean = false,
    pictureHeight: Int? = null,
    /** A photo card's front (cards-next 4.2): its own photo in its frame; drawn only with the table on. */
    front: MailCardFront? = null,
    frontPhoto: CardPrintPhoto? = null,
    from: String = "",
) {
    if (LaunchFeatures.cardTable && !thumb) return CardTableFront(design, caption, paper, year, mailedOn, modifier, front, frontPhoto, from)
    val paperColor = remember(paper) { HolidayCardArt.paper(paper) }
    BoxWithConstraints(
        modifier =
            modifier
                .fillMaxWidth()
                .aspectRatio(HolidayCardArt.cardAspect(design, pictureHeight))
                .background(paperColor),
    ) {
        val scale = CardScale(constraints.maxWidth.toFloat(), LocalDensity.current)
        Column(modifier = Modifier.fillMaxSize()) {
            AsyncImage(
                model = HolidayCardArt.picture(design, thumb),
                contentDescription = null,
                contentScale = ContentScale.FillBounds,
                modifier = Modifier.fillMaxWidth().aspectRatio(HolidayCardArt.pictureAspect(design, pictureHeight)),
            )
            PrintedStrip(caption.orEmpty(), year, mailedOn, scale, verse = HolidayCardArt.captionIsVerse(design, caption.orEmpty()))
        }
        Box(Modifier.matchParentSize().drawBehind { agedEdges(scale.px(0.03f)) })
    }
}

/** The strip under the picture: the caption, CHRISTMAS, 2026 and the postmark, on the card's grained paper. */
@Composable
private fun PrintedStrip(
    caption: String,
    year: Int,
    mailedOn: String?,
    scale: CardScale,
    /** A verse's reference: set in the serif italic, not the pen. */
    verse: Boolean = false,
) {
    // About the size the original cards printed it; a long caption gets smaller so it stays on one line beside the
    // postmark (the hand runs up to 0.53 em a letter).
    val captionSize = minOf(0.048f, 0.70f / maxOf(1f, caption.length * 0.53f))
    val grainStep = scale.px(0.0176f)
    Box(
        modifier =
            Modifier
                .fillMaxSize()
                .drawBehind { paperGrain(PantopusColors.cardGrain, step = grainStep, dot = grainStep / 3f) },
    ) {
        Text(
            caption,
            fontFamily = if (verse) FontFamily.Serif else HolidayCardArt.captionHand,
            fontStyle = if (verse) FontStyle.Italic else FontStyle.Normal,
            fontSize = scale.sp(captionSize),
            lineHeight = scale.sp(captionSize),
            color = PantopusColors.cardCaptionInk,
            textAlign = TextAlign.Center,
            maxLines = 1,
            softWrap = false,
            overflow = TextOverflow.Visible,
            modifier = Modifier.offset(x = scale.dp(0.04f), y = scale.dp(0.034f)).width(scale.dp(0.74f)),
        )
        Text(
            LocalCardStrip.current ?: "CHRISTMAS, $year",
            fontFamily = FontFamily.Serif,
            fontSize = scale.sp(0.022f),
            // Its own height, as the caption's: the app's text height would push it off the paper of a small card.
            lineHeight = scale.sp(0.022f),
            letterSpacing = 0.42.em,
            color = PantopusColors.cardYearInk,
            textAlign = TextAlign.Center,
            maxLines = 1,
            softWrap = false,
            modifier = Modifier.offset(x = scale.dp(0.04f), y = scale.dp(0.102f)).width(scale.dp(0.74f)),
        )
        CardPostmark(
            day = HolidayCardTimes.postmarkDay(mailedOn, HolidayCardTimes.zone(null)),
            year = year,
            modifier =
                Modifier
                    .align(Alignment.TopEnd)
                    .offset(x = -scale.dp(0.02f), y = scale.dp(0.018f))
                    .size(width = scale.dp(0.2f), height = scale.dp(0.12f)),
        )
    }
}

/** Two red rings with the day it was mailed over the year, and three wavy cancel lines (the web's 100 × 60 drawing). */
@Composable
private fun CardPostmark(
    day: String,
    year: Int,
    modifier: Modifier = Modifier,
) {
    val measurer = rememberTextMeasurer()
    Canvas(modifier = modifier.clearAndSetSemantics {}) {
        val unit = size.width / 100f
        val ink = PantopusColors.cardPostmark
        val lines = ink.copy(alpha = 0.82f)
        val center = Offset(36f * unit, 30f * unit)
        drawCircle(lines, radius = 22f * unit, center = center, style = Stroke(width = 1.6f * unit))
        drawCircle(lines, radius = 18.5f * unit, center = center, style = Stroke(width = 0.8f * unit))
        listOf(21f, 30f, 39f).forEach { y ->
            val wave =
                Path().apply {
                    moveTo(58f * unit, y * unit)
                    quadraticBezierTo(64f * unit, (y - 4f) * unit, 70f * unit, y * unit)
                    quadraticBezierTo(76f * unit, (y + 4f) * unit, 82f * unit, y * unit)
                    quadraticBezierTo(88f * unit, (y - 4f) * unit, 94f * unit, y * unit)
                }
            drawPath(wave, lines, style = Stroke(width = 1.6f * unit))
        }
        val words = ink.copy(alpha = 0.86f)

        fun word(
            text: String,
            baseline: Float,
            fontSize: Float,
        ) {
            val layout =
                measurer.measure(
                    text,
                    TextStyle(fontFamily = FontFamily.Serif, fontWeight = FontWeight.Bold, fontSize = (fontSize * unit).toSp()),
                )
            drawText(
                layout,
                color = words,
                topLeft = Offset(36f * unit - layout.size.width / 2f, baseline * unit - layout.firstBaseline),
            )
        }
        if (day.isNotEmpty()) {
            word(day, baseline = 28f, fontSize = 7.6f)
            word(year.toString(), baseline = 40f, fontSize = 8.5f)
        } else {
            word("DEC", baseline = 33f, fontSize = 10f)
            word(year.toString(), baseline = 45f, fontSize = 8.5f)
        }
    }
}

/**
 * The back of a Christmas card: the same card stock, faint lines, the note in fountain-pen blue, and who it's from
 * printed at the bottom. It fills the box it's given (the flip lays it over the picture side, the same size). Pass
 * [writing] for the writing box while it's being written; it gets the note's style.
 */
@Composable
fun HolidayCardBack(
    paper: String?,
    fromName: String,
    year: Int,
    modifier: Modifier = Modifier,
    message: String? = null,
    writing: (@Composable (TextStyle) -> Unit)? = null,
    /** The picture on its other side: with the table, how the pen falls goes with it. */
    design: String? = null,
    /** Signed beside FROM (plan 8.2, with the table only); null: the first name typed in the pen. */
    signature: CardSignature? = null,
    /** A card that can be turned (with the table only): a long note goes over two leaves (plan Part 9). */
    leaves: CardLeaves? = null,
) {
    if (LaunchFeatures.cardTable) return CardTableBack(design, paper, fromName, year, message, writing, modifier, signature, leaves)
    val paperColor = remember(paper) { HolidayCardArt.paper(paper) }
    BoxWithConstraints(modifier = modifier.fillMaxSize().background(paperColor)) {
        val scale = CardScale(constraints.maxWidth.toFloat(), LocalDensity.current)
        val grainStep = scale.px(0.0176f)
        val lineHeight = scale.px(0.076f)
        val noteStyle =
            TextStyle(
                fontFamily = FontFamily.Serif,
                fontStyle = FontStyle.Italic,
                fontSize = scale.sp(0.047f),
                lineHeight = scale.sp(0.076f),
                // Every line exactly one rule tall, so the writing sits on the lines.
                lineHeightStyle = LineHeightStyle(alignment = LineHeightStyle.Alignment.Center, trim = LineHeightStyle.Trim.None),
                color = PantopusColors.cardNoteInk,
            )
        Box(Modifier.matchParentSize().drawBehind { paperGrain(PantopusColors.cardGrain, step = grainStep, dot = grainStep / 3f) })
        Box(
            modifier =
                Modifier
                    .padding(start = scale.dp(0.08f), end = scale.dp(0.08f), top = scale.dp(0.08f), bottom = scale.dp(0.15f))
                    .fillMaxSize()
                    .drawWithContent {
                        // Faint ruled lines under the writing, one per line of text.
                        var y = lineHeight
                        while (y <= size.height) {
                            drawLine(PantopusColors.cardRule, Offset(0f, y - 0.5f), Offset(size.width, y - 0.5f), strokeWidth = 1f)
                            y += lineHeight
                        }
                        drawContent()
                    },
        ) {
            if (writing != null) {
                writing(noteStyle)
            } else {
                Text(message.orEmpty(), style = noteStyle, overflow = TextOverflow.Clip)
            }
        }
        Text(
            "FROM ${fromName.uppercase()}",
            fontFamily = FontFamily.Serif,
            fontSize = scale.sp(0.03f),
            letterSpacing = 0.2.em,
            color = PantopusColors.cardFromInk,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier =
                Modifier
                    .align(Alignment.BottomStart)
                    .padding(start = scale.dp(0.08f), end = scale.dp(0.08f), bottom = scale.dp(0.075f)),
        )
        Text(
            backFoot(LocalCardStrip.current, year),
            fontFamily = FontFamily.Serif,
            fontSize = scale.sp(0.019f),
            letterSpacing = 0.3.em,
            color = PantopusColors.cardFooterInk,
            textAlign = TextAlign.Center,
            maxLines = 1,
            modifier = Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(bottom = scale.dp(0.03f)),
        )
        Box(Modifier.matchParentSize().drawBehind { agedEdges(scale.px(0.03f)) })
    }
}

/**
 * A long note's two leaves on a card that can be turned off the table (plan Part 9): whether its back has them, and
 * whether "Read on" has lifted the first. The back says whether it has them once the pen has laid the note out.
 */
@Stable
class CardLeaves {
    var two by mutableStateOf(false)
        internal set
    var lifted by mutableStateOf(false)
        internal set

    /** Note side up on the first leaf. */
    fun onFirstLeaf(showBack: Boolean): Boolean = showBack && two && !lifted

    /** The turn button's words: "Read on" on the first leaf. */
    fun turnLabel(showBack: Boolean): String =
        when {
            onFirstLeaf(showBack) -> READ_ON
            showBack -> "Turn it back"
            else -> "Turn it over"
        }

    /** What a screen reader hears for the turn button; null: its words. */
    fun turnSpoken(showBack: Boolean): String? = if (onFirstLeaf(showBack)) READ_ON_SPOKEN else null

    /** The turn button: on the first leaf it lifts it; otherwise [turn] turns the card. */
    fun press(
        showBack: Boolean,
        turn: () -> Unit,
    ) {
        if (onFirstLeaf(showBack)) lifted = true else turn()
    }
}

@Composable
fun rememberCardLeaves(): CardLeaves = remember { CardLeaves() }

/**
 * A card you can turn over: the picture side, and the back laid over it at the same size. Turning takes half a
 * second; with animations off (Remove animations) the sides swap without turning. The side facing away is hidden
 * from screen readers. With [leaves], once the back has turned away its first leaf is in place again (plan Part 9).
 */
@Composable
fun HolidayCardFlip(
    showBack: Boolean,
    front: @Composable () -> Unit,
    back: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    leaves: CardLeaves? = null,
) {
    val reduceMotion = rememberReduceMotion()
    val turn by animateFloatAsState(
        targetValue = if (showBack) 180f else 0f,
        animationSpec = if (reduceMotion) snap() else tween(durationMillis = 500, easing = EaseOut),
        label = "holidayCardTurn",
    )
    val density = LocalDensity.current.density
    val backUp = turn > 90f
    if (leaves != null) LaunchedEffect(backUp) { if (!backUp) leaves.lifted = false }
    Box(
        modifier =
            modifier.graphicsLayer {
                rotationY = turn
                cameraDistance = 16f * density
            },
    ) {
        Box(
            Modifier
                .graphicsLayer { alpha = if (backUp) 0f else 1f }
                .then(if (backUp) Modifier.clearAndSetSemantics {} else Modifier),
        ) { front() }
        Box(
            Modifier
                .matchParentSize()
                .graphicsLayer {
                    rotationY = 180f
                    alpha = if (backUp) 1f else 0f
                }.then(if (backUp) Modifier else Modifier.clearAndSetSemantics {}),
        ) { back() }
    }
}
