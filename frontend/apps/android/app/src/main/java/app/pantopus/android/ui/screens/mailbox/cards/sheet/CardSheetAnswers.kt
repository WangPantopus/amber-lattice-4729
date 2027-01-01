@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.mailbox.cards.sheet

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.mailbox.CardSheetKind
import app.pantopus.android.data.api.models.mailbox.CardSheetList
import app.pantopus.android.ui.screens.mailbox.cards.HolidayCardArt
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage

/**
 * What goes along to a card's page: for the card for any occasion, what to write under its picture and whether it's for a
 * hard day; for any card, the name for the envelope ("Mom"). On this phone only, never in an address. [picture]: which of
 * its page's pictures it opens on, or [YOURS] for an empty frame.
 */
data class CardGoing(val words: String = "", val quiet: Boolean = false, val to: String? = null, val picture: String? = null) {
    companion object {
        const val YOURS = "yours"
    }
}

/** With the words a search ended on. */
internal fun CardSheetSearch.Found.goingOwn(): CardGoing = CardGoing(own?.says.orEmpty(), own?.quiet == true, person?.name)

private fun CardSheetSearch.Found.goingTo(): CardGoing = CardGoing(to = person?.name)

/** The card that is the answer; null when the one for any occasion is. */
internal fun CardSheetSearch.Found.best(): CardSheetKind? = if (ownFirst) null else kinds.firstOrNull()

/** The first answer's card, for the keyboard's search key and for a search across Pantopus. */
internal fun CardSheetSearch.Found.first(sheet: CardSheetList): Pair<CardSheetKind, CardGoing>? {
    val pencil = sheet.ownWords
    return best()?.let { it to goingTo() }
        ?: if (own != null && pencil != null) pencil to goingOwn() else kinds.firstOrNull()?.let { it to goingTo() }
}

private fun joined(
    between: String,
    vararg words: String?,
): String = words.filter { !it.isNullOrEmpty() }.joinToString(between)

/**
 * What the sheet's box found ([CardSheetSearch]): the answer large, one tap from its card, then what comes close. What
 * there is no card for yet goes on the card for any occasion, in its sender's own words.
 */
@Composable
internal fun CardSheetAnswers(
    found: CardSheetSearch.Found,
    sheet: CardSheetList,
    today: String,
    columns: Int,
    onOpen: (CardSheetKind, CardGoing) -> Unit,
) {
    val best = found.best()
    val more = if (best == null) found.kinds.take(8) else found.kinds.drop(1).take(7)
    val forWho = found.person?.let { "For ${it.said}" }
    val pencil = sheet.ownWords
    Column(modifier = Modifier.fillMaxWidth().testTag("sheetFound"), verticalArrangement = Arrangement.spacedBy(Spacing.s4)) {
        if (best != null) {
            val day = best.answerWords(today)
            LargeAnswer(
                title = best.name,
                line = joined(" · ", forWho, day).ifEmpty { best.line.orEmpty() },
                action = if (best.open) "Write this card" else "Have a look",
                tag = "sheetBest.${best.slug}",
                onOpen = { onOpen(best, found.goingTo()) },
            ) { CardStamp(best.stamp, it) }
        } else if (found.own != null && pencil != null) {
            OwnAnswer(found.own, pencil, forWho) { onOpen(pencil, found.goingOwn()) }
        }
        if (more.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                CardSheetHeading(found.person?.let { "Also for ${it.said}" } ?: "Or one of these")
                CardSheetGrid(
                    columns,
                    more.map { kind -> SheetCell { CardSheetTile(kind, { onOpen(kind, found.goingTo()) }, it, kind.answerWords(today)) } },
                )
            }
        }
        // Under a card that is the answer: their own words can go on one too.
        val says = found.own?.says.orEmpty()
        if (best != null && says.isNotEmpty() && pencil != null) {
            CardSheetOwnRow(pencil, "Or a card that says “$says”", "sheetOwn", foot = found.own?.name) {
                onOpen(pencil, found.goingOwn())
            }
        }
    }
}

/** The card for any occasion, as the answer. */
@Composable
private fun OwnAnswer(
    own: CardSheetSearch.Own,
    pencil: CardSheetKind,
    forWho: String?,
    onOpen: () -> Unit,
) {
    val isHard = own.quiet && own.says.isEmpty()
    val isTheirs = own.name == own.says
    LargeAnswer(
        title =
            when {
                own.name.isEmpty() -> pencil.name
                isHard || !isTheirs -> own.name
                else -> "“${own.says}”"
            },
        line =
            joined(
                ". ",
                forWho,
                when {
                    isHard -> "A quiet picture, and room for your own words."
                    own.name.isEmpty() -> pencil.line
                    isTheirs -> "Your words go under the picture."
                    else -> "It says “${own.says}” under the picture. You can change that."
                },
            ),
        action = "Write this card",
        tag = "sheetOwn",
        onOpen = onOpen,
    ) { if (isHard) QuietPicture(it) else CardStamp(pencil.stamp, it, own.name.ifEmpty { "Your words" }) }
}

/** The picture a card for a hard day begins with. */
@Composable
internal fun QuietPicture(modifier: Modifier = Modifier) {
    AsyncImage(model = HolidayCardArt.picture(CardSheetList.QUIET_DESIGN, thumb = true), contentDescription = null, modifier = modifier)
}

@Composable
private fun LargeAnswer(
    title: String,
    line: String,
    action: String,
    tag: String,
    onOpen: () -> Unit,
    picture: @Composable (Modifier) -> Unit,
) {
    Row(
        modifier =
            Modifier
                .widthIn(max = 560.dp)
                .fillMaxWidth()
                .sheetPress(onOpen)
                .sheetPaper(edge = PantopusColors.cardWax.copy(alpha = 0.62f))
                .padding(14.dp)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        picture(Modifier.width(96.dp))
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Text(title, fontSize = 24.sp, lineHeight = 28.sp, fontFamily = FontFamily.Serif, color = PantopusColors.cardTextStrong)
            Text(line, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.cardTextBody)
            Text(
                action,
                fontSize = 15.sp,
                lineHeight = 19.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.cardWaxText,
                modifier =
                    Modifier
                        .padding(top = 6.dp)
                        .clip(RoundedCornerShape(11.dp))
                        .background(PantopusColors.cardWax)
                        .padding(horizontal = 15.dp, vertical = 9.dp),
            )
        }
    }
}

/**
 * A quiet way to the card for any occasion: under an answer, or after all the stamps. [isCalm]: a hard day's own card, apart
 * from the glad ones.
 */
@Composable
internal fun CardSheetOwnRow(
    pencil: CardSheetKind,
    title: String,
    tag: String,
    line: String? = null,
    foot: String? = "Your words",
    isCalm: Boolean = false,
    onOpen: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .widthIn(max = 560.dp)
                .fillMaxWidth()
                .sheetPress(onOpen)
                .drawBehind {
                    if (isCalm) {
                        drawRoundRect(PantopusColors.cardInitialPaper, cornerRadius = CornerRadius(14.dp.toPx()))
                        return@drawBehind
                    }
                    val dashes = PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(), 4.dp.toPx()))
                    drawRoundRect(
                        color = PantopusColors.cardFieldEdge,
                        cornerRadius = CornerRadius(14.dp.toPx()),
                        style = Stroke(width = 1.5.dp.toPx(), pathEffect = dashes),
                    )
                }.padding(horizontal = 14.dp, vertical = Spacing.s2)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        CardStamp(pencil.stamp, Modifier.width(56.dp), foot)
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, fontSize = 17.sp, lineHeight = 21.sp, fontFamily = FontFamily.Serif, color = PantopusColors.cardTextStrong)
            if (line != null) Text(line, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.cardTextBody)
        }
    }
}
