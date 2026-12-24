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

/** A sheet's state, and what a swipe or a tap outside does. */
@OptIn(ExperimentalMaterial3Api::class)
class StayingSheet(
    val state: SheetState,
    val dismiss: () -> Unit,
)

/**
 * A sheet that stays while what it started is on its way ([busy]): swiped out of sight then, it would still be over the
 * page, with nothing to tap and its message unseen.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun rememberStayingSheet(
    busy: Boolean,
    onClose: () -> Unit,
): StayingSheet {
    val working by rememberUpdatedState(busy)
    val close by rememberUpdatedState(onClose)
    val scope = rememberCoroutineScope()
    val stays = remember { { value: SheetValue -> value != SheetValue.Hidden || !working } }
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = stays)
    return remember(state, scope) { StayingSheet(state) { if (working) scope.launch { state.show() } else close() } }
}
