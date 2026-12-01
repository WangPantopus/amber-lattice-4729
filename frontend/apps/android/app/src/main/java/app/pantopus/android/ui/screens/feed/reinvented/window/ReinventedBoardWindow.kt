package app.pantopus.android.ui.screens.feed.reinvented.window

import androidx.compose.foundation.layout.BoxScope
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min
import androidx.hilt.navigation.compose.hiltViewModel
import app.pantopus.android.ui.screens.feed.reinvented.ReinventedPulseViewModel
import app.pantopus.android.ui.screens.feed.reinvented.after.MomentPinboardState
import app.pantopus.android.ui.screens.feed.reinvented.after.MomentPinboardWindowPage

/** A live piece returns to its board. Only the board the reader still has open can start a piece or open Studio. */
@Composable
internal fun BoxScope.BoardWindow(
    board: ReinventedWindow.Content.Board,
    size: Pair<Dp, Dp>,
    besideLeft: Dp,
) {
    val pulse: ReinventedPulseViewModel = hiltViewModel()
    val width = min(520.dp, size.first - WINDOW_EDGE * 2)
    WindowPageFrame(board.seq, size, besideLeft, width, size.second - WINDOW_EDGE * 2, board = true) {
        MomentPinboardWindowPage(
            id = board.id,
            onOpenPiece = { piece -> ReinventedWindow.playInPage(board) { pulse.watch(piece) } },
            onAdd = { source ->
                if (ReinventedWindow.content.value == board) {
                    ReinventedWindow.dismiss()
                    MomentPinboardState.addPiece(source)
                }
            },
        )
    }
}
