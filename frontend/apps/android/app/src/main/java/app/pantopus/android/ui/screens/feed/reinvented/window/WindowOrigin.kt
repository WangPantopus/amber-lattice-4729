package app.pantopus.android.ui.screens.feed.reinvented.window

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.platform.LocalInputModeManager

/** The control that actually opened the window. A first tap that only moves the map leaves this alone. */
internal class WindowOrigin {
    private var openedFrom: String? = null
    var returning by mutableStateOf<String?>(null)
        private set

    fun open(
        key: String,
        action: () -> Unit,
    ) {
        val before = ReinventedWindow.content.value
        action()
        val after = ReinventedWindow.content.value
        if (after != null && after != before) {
            openedFrom = key
            returning = null
        }
    }

    fun closed() {
        returning = openedFrom
        openedFrom = null
    }

    fun returned(key: String) {
        if (returning == key) returning = null
    }
}

internal val LocalWindowOrigin = staticCompositionLocalOf<WindowOrigin?> { null }

/** The origin lives only as long as this wide Pulse pane. A quote replacing its parent retains the original control. */
@Composable
internal fun WindowOriginHost(
    modifier: Modifier,
    content: @Composable BoxScope.() -> Unit,
) {
    val origin = remember { WindowOrigin() }
    val window by ReinventedWindow.content
    LaunchedEffect(window) {
        if (window == null) origin.closed()
    }
    CompositionLocalProvider(LocalWindowOrigin provides origin) {
        Box(modifier = modifier, content = content)
    }
}

/** Installed before the same clickable that opens the content. A refreshed group can still contain the original pin. */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
internal fun Modifier.windowOriginFocus(
    key: String,
    alsoMatches: (String) -> Boolean = { false },
): Modifier {
    val origin = LocalWindowOrigin.current ?: return this
    val focus = remember { FocusRequester() }
    val input = LocalInputModeManager.current
    val requested = origin.returning
    val target = requested?.takeIf { it == key || alsoMatches(it) }
    if (target != null) {
        LaunchedEffect(target) {
            input.requestInputMode(InputMode.Keyboard)
            withFrameNanos { }
            if (origin.returning == target && ReinventedWindow.content.value == null) {
                focus.requestFocus()
            }
        }
    }
    return focusRequester(focus).onFocusChanged { if (it.isFocused && target != null) origin.returned(target) }
}

internal fun WindowOrigin?.openFrom(
    key: String,
    action: () -> Unit,
) {
    if (this == null) action() else open(key, action)
}
