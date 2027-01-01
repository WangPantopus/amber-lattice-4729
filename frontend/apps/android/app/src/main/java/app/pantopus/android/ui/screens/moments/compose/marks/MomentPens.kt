@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.moments.compose.marks

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing

/*
 * "Pulse, reinvented"'s Studio, phase 0 step 4: Draw's pens (iPhone #4958). A highlighter, an arrow and an eraser beside
 * today's pen. Like every mark they are drawn into the picture on the phone before it goes up, so the server and every
 * app see an ordinary picture. Only the Studio picks a pen: today's composer draws every line with [MomentPen.Marker],
 * exactly as before.
 */

/** Draw's pen picked; the eyedropper goes back. */
internal fun MomentMarksEditing.penned(pen: MomentPen): MomentMarksEditing = copy(pen = pen, dropping = false)

/** One of the six inks for lines (the photo's colour goes); with the eraser out, the pen comes back. */
internal fun MomentMarksEditing.inkedLines(ink: MomentInk): MomentMarksEditing =
    copy(ink = ink, drawTint = null, pen = pen.afterColour(), dropping = false)

/** A colour from the photo for the next lines; with the eraser out, the pen comes back. */
internal fun MomentMarksEditing.tintedLines(color: Int): MomentMarksEditing =
    copy(drawTint = color, pen = pen.afterColour(), dropping = false)

/** The eyedropper let go on [color]: the words in Text (the picked label and the next ones), the next lines in Draw. */
internal fun MomentMarksEditing.dropped(color: Int): MomentMarksEditing =
    if (tool == MomentMarksTool.Text) tinted(color).copy(dropping = false) else tintedLines(color)

private fun MomentPen.afterColour(): MomentPen = if (this == MomentPen.Eraser) MomentPen.Marker else this

private val MomentPen.icon: PantopusIcon
    get() =
        when (this) {
            MomentPen.Marker -> PantopusIcon.Pencil
            MomentPen.Highlighter -> PantopusIcon.Highlighter
            MomentPen.Arrow -> PantopusIcon.ArrowUpRight
            MomentPen.Eraser -> PantopusIcon.Eraser
        }

/** Draw's four pens over the inks, each its icon and name; the picked one is filled (none while the eyedropper is out). */
@Composable
internal fun StudioPens(
    picked: MomentPen,
    dropping: Boolean,
    onPick: (MomentPen) -> Unit,
) {
    // Scrolls on a narrow phone; centred when the four fit.
    LazyRow(
        modifier = Modifier.fillMaxWidth().semantics { contentDescription = "Pens" },
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2, Alignment.CenterHorizontally),
    ) {
        items(MomentPen.entries, key = { it.key }) { pen ->
            val on = pen == picked && !dropping
            Row(
                modifier =
                    Modifier
                        .height(36.dp)
                        .clip(RoundedCornerShape(18.dp))
                        .background(if (on) Color.White else PantopusColors.studioPillFill)
                        .then(if (on) Modifier else Modifier.border(1.dp, PantopusColors.studioPillOutline, RoundedCornerShape(18.dp)))
                        .clickable(role = Role.RadioButton) { onPick(pen) }
                        .padding(horizontal = 10.dp)
                        .testTag("moments.marks.pen.${pen.key}")
                        .clearAndSetSemantics {
                            contentDescription = pen.spoken
                            role = Role.RadioButton
                            selected = on
                        },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                val ink = if (on) PantopusColors.appText else Color.White
                PantopusIconImage(icon = pen.icon, contentDescription = null, size = 16.dp, tint = ink)
                Text(text = pen.spoken, fontSize = 13.sp, color = ink)
            }
        }
    }
}
