@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.compare

import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/**
 * What a page draws over its own scrolling content, in the same window: a bar at the bottom, a message for a moment. What lies under
 * it isn't in sight, although nothing cuts it off.
 */
class Covering {
    /** Where the bar at the bottom begins, from the top of the window. */
    var from by mutableFloatStateOf(Float.MAX_VALUE)

    /** Something stands over the page for a moment. */
    var isUp by mutableStateOf(false)
}

val LocalCovering = compositionLocalOf<Covering?> { null }
