@file:Suppress("PackageNaming")

package app.pantopus.android.ui.components

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntSize
import app.pantopus.android.ui.theme.Spacing

/**
 * The chosen chip of a row that scrolls sideways is in sight, with a little of what is beside it: a link can open the
 * row's last chip, and at a large text size few fit. [again]: whatever moves the chips when it changes (their counts).
 */
@OptIn(ExperimentalFoundationApi::class)
fun Modifier.staysInSight(
    chosen: Boolean,
    again: Any? = null,
): Modifier =
    composed {
        val requester = remember { BringIntoViewRequester() }
        var size by remember { mutableStateOf(IntSize.Zero) }
        val beside = with(LocalDensity.current) { Spacing.s4.toPx() }
        LaunchedEffect(chosen, again, size) {
            if (chosen && size != IntSize.Zero) {
                requester.bringIntoView(Rect(-beside, 0f, size.width + beside, size.height.toFloat()))
            }
        }
        onSizeChanged { size = it }.bringIntoViewRequester(requester)
    }
