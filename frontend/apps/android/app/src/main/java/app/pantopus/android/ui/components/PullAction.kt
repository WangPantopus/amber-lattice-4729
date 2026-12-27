package app.pantopus.android.ui.components

import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Long enough for a read that started to show as refreshing. */
private const val PULL_SETTLE_MS = 100L

/**
 * A pull's action for a `PullToRefreshBox` drawing [state]. Material puts the arrow away only when [isRefreshing]
 * changes, so a pull that starts nothing, or whose read ends before a frame is drawn (offline), would leave it on the
 * page: this puts it away.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun rememberPullAction(
    state: PullToRefreshState,
    isRefreshing: Boolean,
    onRefresh: () -> Unit,
): () -> Unit {
    val scope = rememberCoroutineScope()
    val refreshing by rememberUpdatedState(isRefreshing)
    return {
        onRefresh()
        scope.launch {
            delay(PULL_SETTLE_MS)
            if (!refreshing) state.animateToHidden()
        }
    }
}
