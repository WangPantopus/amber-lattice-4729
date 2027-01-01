package app.pantopus.android.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import app.pantopus.android.data.api.models.businesses.BusinessAccessDto
import app.pantopus.android.ui.theme.PantopusColors

/**
 * True while a screen is drawn inside a Business Mode tab (nav simplification spec 3.2): the tab already shows the
 * business, the side menu button and the sub-tabs, so the screen's own top bar leaves out its Back arrow and title and
 * keeps only its action buttons (`ContentDetailTopBar`, `ListOfRowsScreen`). False everywhere else, where every screen
 * draws exactly as before.
 */
val LocalHostedInTab = staticCompositionLocalOf { false }

/** A main button and a picked chip: Business Mode's violet inside its tabs, the app's blue everywhere else. */
@Composable
@ReadOnlyComposable
fun actionAccent(): Color = if (LocalHostedInTab.current) PantopusColors.business else PantopusColors.primary600

/**
 * What a Business Mode tab puts at the top of a hosted screen's own scrolling column (Home's command center over the
 * dashboard), so it scrolls with the screen instead of taking room from it; null everywhere else.
 */
val LocalHostedTop = staticCompositionLocalOf<(@Composable (BusinessAccessDto) -> Unit)?> { null }
