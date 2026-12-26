@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.mailbox.cards.sheet

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.mailbox.CardSheetKind
import app.pantopus.android.data.api.models.mailbox.CardSheetList
import app.pantopus.android.ui.screens.mailbox.cards.ChristmasToday
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

// The ways to a card from elsewhere in the app, each one tap from the card itself: four stamps in Mail, and the card a
// search across Pantopus asks for ("birthday card", "a card for mom"). The website and the iPhone have the same two.

/** From this text size on, the card pictures in Mail stand two a row. */
private const val LARGE_TEXT = 1.4f

/** After the days that are near: what people send most, all year. */
private val often = listOf("birthday", "thanks", "moved")

/** Mail's four: the days that are near, then what people send most, and the pencil. Christmas has the row above. */
internal fun CardSheetList.mailStamps(today: String): List<CardSheetKind> {
    val near = mailNear(today)
    val pencil = listOfNotNull(ownWords)
    val rest = often.mapNotNull { id -> kinds.firstOrNull { it.kind == id && it.open && it !in near } }
    return (near + rest).take(4 - pencil.size) + pencil
}

private fun CardSheetList.mailNear(today: String): List<CardSheetKind> =
    comingUp(today).filter { it.kind != CardSheetList.CHRISTMAS }.take(2)

private fun CardSheetList.mailLine(today: String): String {
    val first = mailNear(today).firstOrNull() ?: return "Free, by link."
    val day = first.whenWords(today).let { if (it == "Today" || it == "Tomorrow") it.lowercase() else it }
    return if (day.isEmpty()) "Free, by link." else "${first.name} is $day. Free, by link."
}

/** The other days' cards in Mail, and the way to all of them. */
@Composable
fun CardStampsRow(
    sheet: CardSheetList,
    onOpen: (CardSheetKind) -> Unit,
    onAll: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val today = ChristmasToday.date().toString()
    val context = LocalContext.current
    LaunchedEffect(sheet) { loadStampsAhead(context, sheet.kinds) }
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier =
            modifier
                .padding(start = Spacing.s3, end = Spacing.s3, top = Spacing.s3)
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.cardNotePaper)
                .border(1.dp, PantopusColors.cardNoteEdge, shape)
                .padding(start = 14.dp, end = 14.dp, bottom = Spacing.s3)
                .testTag("mailStamps"),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                "Cards for any day",
                fontSize = 15.sp,
                lineHeight = 20.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.cardWax,
                modifier = Modifier.weight(1f).semantics { heading() },
            )
            Text(
                "See all",
                fontSize = 13.sp,
                lineHeight = 18.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.cardWax,
                modifier =
                    Modifier
                        .clickable(role = Role.Button, onClick = onAll)
                        .defaultMinSize(minHeight = 44.dp)
                        .padding(start = Spacing.s3, top = 13.dp)
                        .semantics { contentDescription = "See all the cards" }
                        .testTag("mailStampsAll"),
            )
        }
        Text(remember(sheet, today) { sheet.mailLine(today) }, fontSize = 13.sp, lineHeight = 18.sp, color = PantopusColors.cardTextQuiet)
        // Two a row with large text: a name never breaks inside a word.
        val perRow = if (LocalDensity.current.fontScale >= LARGE_TEXT) 2 else 4
        remember(sheet, today) { sheet.mailStamps(today) }.chunked(perRow).forEach { row ->
            Row(modifier = Modifier.padding(top = Spacing.s2), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                row.forEach { kind ->
                    Column(
                        modifier = Modifier.weight(1f).sheetPress { onOpen(kind) }.testTag("mailStamps.${kind.slug}"),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        CardStamp(kind.stamp, Modifier.width(56.dp), kind.foot())
                        Text(
                            kind.name,
                            fontSize = 12.sp,
                            lineHeight = 15.sp,
                            fontWeight = FontWeight.SemiBold,
                            textAlign = TextAlign.Center,
                            color = PantopusColors.cardTextStrong,
                        )
                    }
                }
            }
        }
    }
}

/**
 * The card a search asks for. [kind]: the card's own row on the sheet, or null for all of them; [foot]: words for the
 * pencil's foot.
 */
data class CardSearchAnswer(
    val stamp: String,
    val title: String,
    val line: String = "",
    val kind: CardSheetKind? = null,
    val foot: String? = null,
    val going: CardGoing = CardGoing(),
)

/** Null when the words ask for no card. */
internal fun cardAnswer(
    words: String,
    search: CardSheetSearch?,
    today: String = ChristmasToday.date().toString(),
): CardSearchAnswer? {
    val asked = search?.takeIf { words.trim().length > 2 }?.asked(words, today) ?: return null
    val stamp = search.sheet.kinds.firstOrNull()?.stamp ?: return null
    return asked.found?.answer(search.sheet, today) ?: CardSearchAnswer(stamp, "Send a card", "Birthday, thank you, or your own words")
}

/** The card found, or the one for any occasion with their words on it. */
private fun CardSheetSearch.Found.answer(
    sheet: CardSheetList,
    today: String,
): CardSearchAnswer? {
    val (kind, going) = first(sheet) ?: return null
    val forWho = person?.let { "For ${it.said}" }.orEmpty()
    val pencil = own?.takeIf { kind.kind == CardSheetList.ANY_OCCASION }
    val title =
        when {
            pencil == null -> "${kind.name} card"
            pencil.says.isEmpty() -> "A card in your own words"
            pencil.name == pencil.says -> "A card that says “${pencil.says}”"
            else -> "${pencil.name} card"
        }
    val line =
        when {
            pencil == null -> forWho.ifEmpty { if (kind.open) kind.whenWords(today).ifEmpty { kind.line.orEmpty() } else "Have a look" }
            pencil.says.isEmpty() -> if (pencil.quiet) "With a quiet picture" else ""
            else -> forWho.ifEmpty { "In your own words" }
        }
    return CardSearchAnswer(kind.stamp, title, line, kind, pencil?.name?.ifEmpty { "Your words" }, going)
}

/** The card a search asks for, over whatever else its words find. */
@Composable
internal fun CardSearchAnswerRow(
    answer: CardSearchAnswer,
    onOpen: (CardSheetKind, CardGoing) -> Unit,
    onAll: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxWidth()) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .sheetPress { if (answer.kind != null) onOpen(answer.kind, answer.going) else onAll() }
                    .sheetPaper()
                    .padding(horizontal = 14.dp, vertical = 10.dp)
                    .testTag("searchCard.${answer.kind?.slug ?: "all"}"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            if (answer.going.quiet && answer.going.words.isEmpty()) {
                QuietPicture(Modifier.width(46.dp))
            } else {
                CardStamp(answer.stamp, Modifier.width(46.dp), answer.foot)
            }
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(answer.title, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.cardWax)
                Text(
                    listOf(answer.line, "Free, by link").filter { it.isNotEmpty() }.joinToString(" · "),
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                    color = PantopusColors.cardTextQuiet,
                )
            }
            PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 20.dp, tint = PantopusColors.cardChevron)
        }
        if (answer.kind != null) {
            Text(
                "All the cards",
                fontSize = 13.sp,
                lineHeight = 18.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.primary600,
                modifier =
                    Modifier
                        .clickable(role = Role.Button, onClick = onAll)
                        .defaultMinSize(minHeight = 44.dp)
                        .padding(vertical = 13.dp)
                        .testTag("searchCard.others"),
            )
        }
    }
}
