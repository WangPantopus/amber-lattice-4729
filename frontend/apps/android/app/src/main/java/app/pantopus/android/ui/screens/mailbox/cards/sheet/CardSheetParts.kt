@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.mailbox.cards.sheet

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.mailbox.CardSheetKind
import app.pantopus.android.data.api.models.mailbox.CardSheetList
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing

/** One cell of the sheet's rows. */
internal class SheetCell(val content: @Composable (Modifier) -> Unit)

/** Rows of cells with the same [columns]. [level]: every cell of a row is as tall as its tallest, for cards whose edges show. */
@Composable
internal fun CardSheetGrid(
    columns: Int,
    cells: List<SheetCell>,
    modifier: Modifier = Modifier,
    across: Dp = 6.dp,
    down: Dp = 11.dp,
    level: Boolean = false,
) {
    // A stamp asked beforehand how tall it will be answers for a column's whole width, so only the cards' rows ask.
    val height = if (level) Modifier.height(IntrinsicSize.Min) else Modifier
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(down)) {
        cells.chunked(columns).forEach { row ->
            Row(modifier = Modifier.fillMaxWidth().then(height), horizontalArrangement = Arrangement.spacedBy(across)) {
                row.forEach { it.content(if (level) Modifier.weight(1f).fillMaxHeight() else Modifier.weight(1f)) }
                // Cells of their own, so the last row's columns are as wide as the others'.
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

/** A tap opens it; what is drawn gives a little under a finger. */
internal fun Modifier.sheetPress(onOpen: () -> Unit): Modifier =
    composed {
        val touch = remember { MutableInteractionSource() }
        val pressed by touch.collectIsPressedAsState()
        scale(if (pressed) 0.985f else 1f).clickable(interactionSource = touch, indication = null, role = Role.Button, onClick = onOpen)
    }

/** The card screens' paper: cream with a soft edge. */
internal fun Modifier.sheetPaper(edge: Color = PantopusColors.cardNoteEdge): Modifier {
    val shape = RoundedCornerShape(14.dp)
    return clip(shape).background(PantopusColors.cardNotePaper).border(1.dp, edge, shape)
}

/** The name of a part of the sheet. */
@Composable
internal fun CardSheetHeading(title: String) {
    Text(
        title,
        fontSize = 15.sp,
        lineHeight = 19.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.cardTextBody,
        modifier = Modifier.semantics { heading() },
    )
}

/** Whose words are on the pencil until someone types theirs. */
internal fun CardSheetKind.foot(): String? = if (kind == CardSheetList.ANY_OCCASION) "Your words" else null

/** A stamp and its name, with its day under it. */
@Composable
internal fun CardSheetTile(
    kind: CardSheetKind,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
    whenLine: String = "",
) {
    Column(
        modifier = modifier.sheetPress(onOpen).testTag("sheet.${kind.slug}"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(1.dp),
    ) {
        CardStamp(kind.stamp, Modifier.padding(horizontal = Spacing.s2).widthIn(max = 84.dp).fillMaxWidth(), kind.foot())
        Text(
            kind.name,
            fontSize = 13.sp,
            lineHeight = 16.sp,
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center,
            color = PantopusColors.cardTextStrong,
        )
        if (whenLine.isNotEmpty()) {
            Text(whenLine, fontSize = 12.sp, lineHeight = 15.sp, textAlign = TextAlign.Center, color = PantopusColors.cardTextBody)
        }
    }
}
