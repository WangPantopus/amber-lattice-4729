package app.pantopus.android.ui.screens.place.today

import android.os.SystemClock

/**
 * When a question over a page was last answered. The second of two quick taps on "Pause all" or "Not now" lands on what was
 * behind it: for half a second the simpler Today's pages take no taps ([restsAfterAChange]).
 */
internal object AfterAQuestion {
    private var closedAt = -NeedsNow.REST_MS

    fun closed() {
        closedAt = SystemClock.uptimeMillis()
    }

    fun justClosed(): Boolean = SystemClock.uptimeMillis() - closedAt < NeedsNow.REST_MS
}
