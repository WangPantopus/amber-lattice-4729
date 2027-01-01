@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.mailbox.cards.sheet

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.mailbox.CardSheetKind
import app.pantopus.android.ui.screens.mailbox.cards.HolidayCardArt
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage

/**
 * What a real card says and shows. [kind]: whose picture; none, the frame one's own picture goes in, still empty. [isDay]:
 * its line is its day. [isAcross]: it lies across its row, its words beside the picture. [isWhole]: the picture whole, where
 * there is room.
 */
internal class RealCard(
    val name: String,
    val line: String,
    val kind: CardSheetKind? = null,
    val isDay: Boolean = false,
    val isAcross: Boolean = false,
    val isWhole: Boolean = false,
)

/**
 * A real card at the top of the sheet (the founder's "Real cards first", December 23, 2026): its picture, what it's for and
 * when.
 */
@Composable
internal fun CardSheetRealCard(
    card: RealCard,
    tag: String,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val paper =
        modifier
            .sheetPress(onOpen)
            .shadow(2.dp, RoundedCornerShape(14.dp))
            .sheetPaper()
            .padding(Spacing.s2)
            .testTag(tag)
    if (card.isAcross) {
        val large = LocalDensity.current.fontScale >= 1.6f
        Row(
            modifier = paper.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            CardPicture(card, Modifier.width(if (large) 104.dp else 148.dp))
            CardWords(card, Modifier.weight(1f))
        }
    } else {
        Column(modifier = paper, verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            CardPicture(card, Modifier.fillMaxWidth())
            CardWords(card)
        }
    }
}

@Composable
private fun CardWords(
    card: RealCard,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(
            card.name,
            fontSize = if (card.isAcross) 22.sp else 15.sp,
            lineHeight = if (card.isAcross) 26.sp else 19.sp,
            fontFamily = if (card.isAcross) FontFamily.Serif else null,
            fontWeight = if (card.isAcross) null else FontWeight.SemiBold,
            color = PantopusColors.cardTextStrong,
        )
        if (card.line.isNotEmpty()) {
            Text(
                card.line,
                fontSize = if (card.isAcross) 14.sp else 13.sp,
                lineHeight = 17.sp,
                color = if (card.isDay) PantopusColors.cardWax else PantopusColors.cardTextBody,
            )
        }
        card.kind?.picture?.note?.let { note ->
            Text(note, fontSize = 11.sp, lineHeight = 14.sp, color = PantopusColors.cardTextQuiet)
        }
    }
}

/** Its picture: whole where there is room, else a little lower, so four cards and the first stamps are on a phone's first screen. */
@Composable
private fun CardPicture(
    card: RealCard,
    modifier: Modifier,
) {
    val shape = RoundedCornerShape(Radii.xs)
    Box(
        contentAlignment = Alignment.Center,
        modifier =
            modifier
                .aspectRatio(if (card.isWhole) 360f / 384f else 20f / 19f)
                .shadow(2.dp, shape)
                .clip(shape)
                .background(PantopusColors.cardPressed)
                .clearAndSetSemantics { },
    ) {
        val kind = card.kind
        when {
            kind == null -> EmptyFrame()
            // A server that names no picture for it: its stamp.
            kind.picture == null -> CardStamp(kind.stamp, Modifier.padding(Spacing.s3))
            else ->
                AsyncImage(
                    model = HolidayCardArt.picture(kind.picture.design, thumb = true),
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
        }
    }
}

/** The frame one's own picture goes in, still empty. */
@Composable
private fun EmptyFrame() {
    Column(
        modifier =
            Modifier
                .fillMaxSize(0.86f)
                .background(PantopusColors.cardNoteEdge)
                .border(1.dp, PantopusColors.cardFieldEdge),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(5.dp, Alignment.CenterVertically),
    ) {
        PantopusIconImage(icon = PantopusIcon.Image, contentDescription = null, size = 28.dp, tint = PantopusColors.cardTextBody)
        // Part of the drawing, so it stays its size in the frame; the card's name under it grows with the phone's letters.
        val size = with(LocalDensity.current) { 12.dp.toSp() }
        Text(
            "Your photo here",
            fontSize = size,
            lineHeight = size * 1.25f,
            maxLines = 1,
            softWrap = false,
            color = PantopusColors.cardTextBody,
        )
    }
}
