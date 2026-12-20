package app.pantopus.android.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf

/**
 * True while a screen is drawn inside a Business Mode tab (nav simplification spec 3.2): the tab already shows the
 * business, the side menu button and the sub-tabs, so the screen's own top bar leaves out its Back arrow and title and
 * keeps only its action buttons (`ContentDetailTopBar`, `ListOfRowsScreen`). False everywhere else, where every screen
 * draws exactly as before.
 */
val LocalHostedInTab = staticCompositionLocalOf { false }

/**
 * What a Business Mode tab puts at the top of a hosted screen's own scrolling column (Home's command center over the
 * dashboard), so it scrolls with the screen instead of taking room from it; null everywhere else.
 */
val LocalHostedTop = staticCompositionLocalOf<(@Composable () -> Unit)?> { null }
