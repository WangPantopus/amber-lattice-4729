package app.pantopus.android.ui.screens.feed.reinvented

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.platform.LocalDensity
import app.pantopus.android.data.api.models.reinvented.ReinventedListItemDto
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.ui.screens.feed.pulse.PulsePostCardContent
import kotlinx.coroutines.flow.first

/*
 * A person's place in the list, kept while the rows change under it (the founder, 2026-12-21; every move of the map used
 * to send the list to its top): the first row on screen stays where it is when the map moves, and when the sheet opens
 * and everything within reach takes the place of what the map shows.
 */

/** Where the list stands once another first page has taken the rows' place ([ReinventedPulseState.answer]). */
enum class ReinventedPlace {
    /** The map moved: the first row on screen stays where it is if the new page holds it; else the list starts at its top. */
    Row,

    /** The same list read again: its place stays, and a list at its very top stays there, new things first. */
    Same,

    /** Another list (a reach, a circle, the filters), or this one pulled down: it starts at its top. */
    Top,
}

/** The key of the row an item draws, as the list keys it; null for an item the list can't draw. */
internal val ReinventedListItemDto.rowKey: String?
    get() = moment?.takeIf { type == ReinventedPulseViewModel.MOMENT }?.let { momentRowKey(it.id) } ?: post?.let { postRowKey(it.id) }

/** Where an item stands on the map; null without a place. */
internal val ReinventedListItemDto.point: ReinventedPoint?
    get() {
        moment?.let { return momentPoint(it) }
        val lat = post?.latitude ?: return null
        return post.longitude?.let { ReinventedPoint(lat, it) }
    }

internal fun momentRowKey(id: String) = "$MOMENT_ROW$id"

internal fun postRowKey(id: String) = "$POST_ROW$id"

private const val MOMENT_ROW = "moment-"
private const val POST_ROW = "post-"

/** A row on screen and how far its top is under the list's own, in pixels (less than zero: partly gone over it). */
internal data class ReinventedRowOnScreen(
    val row: String,
    val offset: Int,
)

/** The posts and Moments on screen, from the top; never what the list draws over its rows, nor a band's words. */
internal fun LazyListState.rowsOnScreen(): List<ReinventedRowOnScreen> =
    layoutInfo.visibleItemsInfo.mapNotNull { item ->
        val key = item.key as? String ?: return@mapNotNull null
        val row = key.startsWith(MOMENT_ROW) || key.startsWith(POST_ROW)
        ReinventedRowOnScreen(key, item.offset).takeIf { row && item.offset + item.size > 0 }
    }

internal fun LazyListState.firstRow(): ReinventedRowOnScreen? = rowsOnScreen().firstOrNull()

/** Where [row] stands in the list, counted from its very top; null while the list doesn't hold it. */
internal fun ReinventedPulseState.indexOf(
    row: String,
    cards: List<PulsePostCardContent>,
    single: Boolean,
): Int? {
    val line = reinventedLines(rows(cards), growing, single).indexOfFirst { it.holds(row) }
    return if (line < 0) null else sections().size + line
}

/** Two Moments side by side are one line: it holds both. */
private fun ReinventedLine.holds(row: String): Boolean = key == row || (this is ReinventedLine.Two && second.key == row)

/** Puts the first of [rows] that [state] holds where it is on screen in the list drawn with [this]; from the top when it holds none. */
internal fun LazyListState.standAt(
    rows: List<ReinventedRowOnScreen>,
    state: ReinventedPulseState,
    cards: List<PulsePostCardContent>,
    single: Boolean,
) {
    for (row in rows) {
        val index = state.indexOf(row.row, cards, single) ?: continue
        return requestScrollToItem(index, -row.offset)
    }
    requestScrollToItem(0)
}

/** Every Moment has a row to itself at the largest text sizes. */
@Composable
internal fun reinventedSingleRows(): Boolean = LocalDensity.current.fontScale >= LARGE_TEXT_SCALE

private const val LARGE_TEXT_SCALE = 1.3f

/**
 * Keeps the list's place when another first page came ([ReinventedPlace]). Called before the list is drawn, so its new
 * rows are laid out in their place at once.
 */
@Composable
internal fun KeepListPlace(
    state: ReinventedPulseState,
    cards: List<PulsePostCardContent>,
    list: LazyListState,
) {
    val single = reinventedSingleRows()
    val seen = remember(list) { intArrayOf(state.answer) }
    if (seen[0] == state.answer) return
    seen[0] = state.answer
    Snapshot.withoutReadObservation {
        val row = list.firstRow()
        val untouched = list.firstVisibleItemIndex == 0 && list.firstVisibleItemScrollOffset == 0
        when (state.place) {
            ReinventedPlace.Top -> list.requestScrollToItem(0)
            ReinventedPlace.Row -> list.standAt(listOfNotNull(row), state, cards, single)
            // Read again and no longer holding the row: the list keeps its own place, as it always has.
            ReinventedPlace.Same ->
                if (!untouched && row != null && state.indexOf(row.row, cards, single) != null) {
                    list.standAt(listOf(row), state, cards, single)
                }
        }
    }
}

/**
 * Which of Around me's two lists an open sheet draws ([rememberWholeListDrawn]): what the map shows, until everything within
 * reach has taken its place, or for as long as it is open when that has nothing near.
 */
@Stable
internal class ReinventedOpening(
    whole: Boolean = false,
    kept: String? = null,
) {
    /** Everything within reach has taken the place of what the map shows. */
    var whole by mutableStateOf(whole)

    /** What the map shows stays: everything within reach has nothing near, for this [ReinventedTwoLists.within]. */
    var kept by mutableStateOf(kept)

    fun lowered() {
        whole = false
        kept = null
    }

    companion object {
        val Saver =
            listSaver<ReinventedOpening, Any?>(
                save = { listOf(it.whole, it.kept) },
                restore = { ReinventedOpening(it[0] as Boolean, it[1] as String?) },
            )
    }
}

/** Around me's two lists, for [rememberWholeListDrawn]. */
internal class ReinventedTwoLists(
    /** What the map shows, as it is drawn. */
    val small: LazyListState,
    /** The reach and the reader's place everything within reach is read for: for another one it is judged anew. */
    val within: String,
    /** Everything within reach, once it has answered for now, holds something of the reader's own area. */
    val holdsNear: suspend () -> Boolean,
    /** So does what the map shows. */
    val smallHolds: suspend () -> Boolean,
    /** Reads up to so many more pages of everything within reach until it holds a row; how many it read. */
    val find: suspend (row: String, pages: Int) -> Int,
    /** The small list has no more pages. */
    val smallEnds: () -> Boolean,
    /** Puts the whole list where the small one is: the first of these rows that it holds at its place, or its top. */
    val stand: (List<ReinventedRowOnScreen>) -> Unit,
)

/**
 * Whether everything within reach is drawn rather than what the map shows. Once the sheet is open the small list goes on
 * until its first row is found in the whole one (up to [MORE_PAGES] more pages), no finger is down and the list rests, or
 * has run out; then the whole one takes its place once, with that row where it was. One it doesn't hold (a connection's
 * post for connections only) leaves its place to the next on screen; holding none, the whole one starts at its top. Lowered,
 * the small list is back at once at its own place. A panel, and a reach with one list ([lists] null), draw the whole one at
 * once.
 *
 * Opening never empties the list (2026-12-22): when the whole one holds nothing of the reader's own area (no place of theirs
 * is known, or nothing is within reach) and the small one does, they don't change places while the sheet is open. Judged at
 * each opening, with the answer for the filters and the When of then, and forgotten once the sheet is lowered.
 */
@Composable
internal fun rememberWholeListDrawn(
    open: Boolean,
    lists: ReinventedTwoLists?,
    opening: ReinventedOpening,
): Boolean {
    val raise = LocalReinventedSheetRaise.current ?: return open
    val now by rememberUpdatedState(lists)
    LaunchedEffect(open, lists?.within) {
        val two = now
        when {
            !open -> opening.lowered()
            // What the map shows, kept before, is there again on the way back to Around me.
            two == null -> opening.whole = opening.kept == null
            opening.whole || opening.kept == two.within -> Unit
            two.takeSmallPlace(raise) -> opening.whole = true
            else -> opening.kept = two.within
        }
    }
    return open && (opening.whole || lists == null)
}

/**
 * Brings the whole list to where the small one is, once it holds the small one's first row (see [rememberWholeListDrawn]);
 * false when it has nothing near to put in the place of the small one's rows.
 */
private suspend fun ReinventedTwoLists.takeSmallPlace(raise: ReinventedSheetRaise): Boolean {
    if (!holdsNear() && smallHolds()) return false
    var pages = MORE_PAGES
    var row: ReinventedRowOnScreen?
    do {
        row = small.firstRow()
        row?.let { pages -= find(it.row, pages) }
        snapshotFlow {
            val rests = !raise.touched && !small.isScrollInProgress
            raise.staysOpen && (rests || (smallEnds() && raise.room() <= 0f))
        }.first { it }
        // Scrolled on while it was looked for: the row that is first now is the one to find.
    } while (pages > 0 && small.firstRow()?.row != row?.row)
    stand(small.rowsOnScreen())
    return true
}

/** How many more pages are read for a row: a pin's, or the first one on screen as the sheet opens. */
internal const val MORE_PAGES = 3
