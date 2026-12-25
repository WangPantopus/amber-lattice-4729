@file:OptIn(ExperimentalMaterial3Api::class)

package app.pantopus.android.ui.components

import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SheetState
import androidx.compose.material3.SheetValue
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import kotlinx.coroutines.launch

/** A bottom sheet's state and its `onDismissRequest`, from [rememberWaitingSheet]. */
class WaitingSheet(
    val state: SheetState,
    val onDismissRequest: () -> Unit,
)

/**
 * For a sheet that sends something only it can tell the end of (a report, a block, a refund): while [busy] it stays, so a
 * failure is seen. A swipe doesn't hide it; Back hides it without asking, so it comes back up, or it would lie unseen over
 * the page with nothing to tap.
 */
@Composable
fun rememberWaitingSheet(
    busy: Boolean,
    skipPartiallyExpanded: Boolean = true,
    onDismiss: () -> Unit,
): WaitingSheet {
    val isBusy by rememberUpdatedState(busy)
    val dismiss by rememberUpdatedState(onDismiss)
    val stays = remember { { value: SheetValue -> value != SheetValue.Hidden || !isBusy } }
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = skipPartiallyExpanded, confirmValueChange = stays)
    val scope = rememberCoroutineScope()
    return remember(state) {
        WaitingSheet(state) { if (isBusy) scope.launch { state.show() } else dismiss() }
    }
}
