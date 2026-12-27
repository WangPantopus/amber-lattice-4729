@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.mailbox.cards.sheet

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.mailbox.CardSheetKind
import app.pantopus.android.data.api.models.mailbox.CardSheetList
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing

private val BETWEEN_CARDS = 12.dp
private val BETWEEN_PARTS = 28.dp
private val WIDEST_CARD = 200.dp
private const val VERY_LARGE_TYPE = 1.6f

/** How the sheet fits this screen: from 600 dp there is room for more side by side. */
internal data class SheetRoom(val width: Dp, val columns: Int) {
    val isWide: Boolean get() = width >= 600.dp
}

/**
 * The sheet with nothing typed: real cards first (the days that are near, Birthday and one's own picture; the founder's pick
 * of December 23, 2026), then a stamp for every other occasion. With only a few occasions the stamps stand together; with
 * many they stand in groups, and the near days above are copies.
 */
@Composable
internal fun CardSheetPlaces(
    sheet: CardSheetList,
    today: String,
    room: SheetRoom,
    onOpen: (CardSheetKind, CardGoing) -> Unit,
) {
    val soon = remember(sheet, today) { sheet.comingUp(today) }
    // A few occasions on a tablet: everything about the middle, the real cards in one row.
    val centred = room.isWide && sheet.isFew
    val stamps = { kinds: List<CardSheetKind> -> stampCells(kinds, today, onOpen) }
    val others = sheet.up.filter { it != sheet.birthday }
    RealCards(sheet, soon, today, room, centred, onOpen) {
        if (!sheet.isFew) CardSheetGrid(room.columns, stamps(others.filter { it.group == "any" }))
    }
    if (sheet.isFew) {
        val middle = if (centred) Alignment.CenterHorizontally else Alignment.Start
        val (quiet, glad) = (others - soon.toSet()).partition { it.quiet }
        val more = stamps(glad)
        if (more.isNotEmpty()) {
            val columns = if (centred) more.size.coerceAtMost(8) else room.columns
            Part("More cards", "sheetGroup.more", Modifier.fillMaxWidth(), middle) {
                CardSheetGrid(columns, more, if (centred) Modifier.widthIn(max = 112.dp * columns) else Modifier)
            }
        }
        // A hard day's card stands apart from the glad ones; "With care" is its group once there are many.
        quiet.forEach { kind ->
            Column(modifier = Modifier.fillMaxWidth(), horizontalAlignment = middle) {
                CardSheetOwnRow(kind, kind.name, "sheet.${kind.slug}", kind.line, foot = null, isCalm = true) { onOpen(kind, CardGoing()) }
            }
        }
        return
    }
    sheet.groups.filter { it.id != "any" }.forEach { group ->
        val kinds = others.filter { it.group == group.id }
        // With care: a calm row of its own.
        val calm = Modifier.clip(RoundedCornerShape(14.dp)).background(PantopusColors.cardInitialPaper).padding(Spacing.s2)
        if (kinds.isNotEmpty()) {
            Part(group.name, "sheetGroup.${group.id}", if (group.id == "care") calm else Modifier) {
                CardSheetGrid(room.columns, stamps(kinds))
            }
        }
    }
    sheet.ownWords?.let { pencil ->
        CardSheetOwnRow(pencil, "Not here?", "sheetNotHere", line = "Put your own words on a card.") { onOpen(pencil, CardGoing()) }
    }
}

private fun stampCells(
    kinds: List<CardSheetKind>,
    today: String,
    onOpen: (CardSheetKind, CardGoing) -> Unit,
): List<SheetCell> = kinds.map { kind -> SheetCell { CardSheetTile(kind, { onOpen(kind, CardGoing()) }, it, kind.dayLabel(today)) } }

/** "Coming up" and "Any day": under each other on a phone, beside each other where there is room. [under]: what follows Any day's. */
@Composable
private fun RealCards(
    sheet: CardSheetList,
    soon: List<CardSheetKind>,
    today: String,
    room: SheetRoom,
    centred: Boolean,
    onOpen: (CardSheetKind, CardGoing) -> Unit,
    under: @Composable () -> Unit,
) {
    val large = LocalDensity.current.fontScale >= VERY_LARGE_TYPE
    val any = listOfNotNull(sheet.birthday, sheet.ownPicturePage).size
    val near =
        soon.map { kind ->
            SheetCell { NearCard(kind, today, room, soon.size == 1, { onOpen(kind, CardGoing(picture = kind.picture?.design)) }, it) }
        }
    val always = anyDayCells(sheet, room, onOpen)
    // Beside each other they share the screen; under each other each row has all of it.
    val beside = { count: Int -> if (centred) soon.size + any else count }
    val comingUp: @Composable (Modifier) -> Unit = { modifier ->
        Part("Coming up", "sheetSoon", modifier) { CardRow(near, beside(near.size), room, large) }
    }
    val anyDay: @Composable (Modifier) -> Unit = { modifier ->
        Part("Any day", "sheetGroup.any", modifier) {
            CardRow(always, beside(always.size), room, large)
            under()
        }
    }
    if (centred) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(BETWEEN_PARTS, Alignment.CenterHorizontally)) {
            if (near.isNotEmpty()) comingUp(Modifier.weight(near.size.toFloat(), fill = false))
            if (always.isNotEmpty()) anyDay(Modifier.weight(always.size.toFloat(), fill = false))
        }
    } else {
        if (near.isNotEmpty()) comingUp(Modifier)
        if (always.isNotEmpty()) anyDay(Modifier)
    }
}

private fun anyDayCells(
    sheet: CardSheetList,
    room: SheetRoom,
    onOpen: (CardSheetKind, CardGoing) -> Unit,
): List<SheetCell> {
    val birthday = sheet.birthday
    val own = sheet.ownPicture
    val ownPage = sheet.ownPicturePage
    val alone = birthday == null || ownPage == null
    return listOfNotNull(
        birthday?.let { kind ->
            SheetCell { modifier ->
                CardSheetRealCard(
                    RealCard(kind.name, kind.line.orEmpty(), kind, isAcross = isAcross(alone, room), isWhole = room.isWide),
                    "sheet.${kind.slug}",
                    { onOpen(kind, CardGoing(picture = kind.picture?.design)) },
                    modifier,
                )
            }
        },
        if (own != null && ownPage != null) {
            SheetCell { modifier ->
                CardSheetRealCard(
                    RealCard(own.name, own.line, isAcross = isAcross(alone, room), isWhole = room.isWide),
                    "sheet.yours",
                    { onOpen(ownPage, CardGoing(picture = CardGoing.YOURS)) },
                    modifier,
                )
            }
        } else {
            null
        },
    )
}

/** One alone on a phone lies across its row, and so does every one with very large type. */
@Composable
private fun isAcross(
    alone: Boolean,
    room: SheetRoom,
): Boolean = LocalDensity.current.fontScale >= VERY_LARGE_TYPE || (alone && !room.isWide)

/** A day that is near. */
@Composable
private fun NearCard(
    kind: CardSheetKind,
    today: String,
    room: SheetRoom,
    alone: Boolean,
    onOpen: () -> Unit,
    modifier: Modifier,
) {
    val day = kind.whenWords(today).ifEmpty { "This season" }
    CardSheetRealCard(
        RealCard(kind.name, day, kind, isDay = true, isAcross = isAcross(alone, room), isWhole = room.isWide),
        "sheetSoon.${kind.slug}",
        onOpen,
        modifier,
    )
}

/** Real cards side by side, [beside] of them sharing the screen. */
@Composable
private fun CardRow(
    cells: List<SheetCell>,
    beside: Int,
    room: SheetRoom,
    large: Boolean,
) {
    val columns = if (large) 1 else cells.size
    val gap = if (cells.size > 2 && !room.isWide) Spacing.s2 else BETWEEN_CARDS
    val share = (room.width.coerceAtMost(SHEET_WIDEST) - Spacing.s4 * 2 - BETWEEN_PARTS - BETWEEN_CARDS * (beside - 1)) / beside
    val most = share.coerceAtMost(WIDEST_CARD) * columns + gap * (columns - 1)
    val wide = if (room.isWide && !large) Modifier.widthIn(max = most) else Modifier
    CardSheetGrid(columns, cells, wide, across = gap, down = gap, level = true)
}

/** A part of the sheet under its name. */
@Composable
private fun Part(
    title: String,
    tag: String,
    modifier: Modifier = Modifier,
    alignment: Alignment.Horizontal = Alignment.Start,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(modifier = modifier.testTag(tag), horizontalAlignment = alignment, verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CardSheetHeading(title)
        content()
    }
}
