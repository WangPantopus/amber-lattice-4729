package app.pantopus.android.ui.screens.moments.components

import android.os.Build
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalView
import app.pantopus.android.ui.components.KeyboardResizeEffect

/**
 * Keeps the window resizing for the keyboard on the Moments viewer and posting screens.
 *
 * [KeyboardResizeEffect] alone didn't hold there while the app's window was made with no keyboard mode of its own: each
 * time an Android view in it showed or hid (the video player's surface, the camera preview, the Post sheet's small
 * map) Android picked one again, and with nothing scrollable in the window it picked "pan": the whole screen slid up
 * under the keyboard while the reply box was also lifted over it, and the box landed in the middle of the screen.
 * Marking the window's root as scrollable while the stage is up made that pick "resize".
 *
 * Since December 8 the activity names its mode in the manifest (`adjustPan`, PR 5813), and Android picks again only for
 * a window made without one, so the effect's own "resize" holds and the mark changes nothing. It is still set: these
 * screens haven't been run on a phone without it.
 */
@Composable
fun StageKeyboardResize() {
    KeyboardResizeEffect()
    val view = LocalView.current
    DisposableEffect(view) {
        val root = view.rootView
        val was = root.isScrollContainer
        root.isScrollContainer = true
        onDispose { root.isScrollContainer = was }
    }
}

/** The few taps you can feel in Moments, where a camera has them (founder 2026-11-10); nothing on plain taps. */
object MomentHaptics {
    /** The shutter, a reaction picked. */
    fun light(view: View) {
        view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
    }

    /** A video starts or stops recording. */
    fun firm(view: View) {
        view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
    }

    /** Your Moment is live. */
    fun success(view: View) {
        val pattern =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
        view.performHapticFeedback(pattern)
    }
}
