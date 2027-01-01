@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.businesses.insights

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import app.pantopus.android.ui.theme.PantopusColors

/**
 * Wave F — the business surfaces' colors (Insights, the owner queue pills, the CRM editor), light and dark, all
 * `PantopusColors` tokens. The app draws light today; these follow the app's theme the way Plans does, so the screens
 * are right the day the theme turns dark.
 */
@Immutable
data class InsightsPalette(
    val dark: Boolean,
    val background: Color,
    val surface: Color,
    val sunken: Color,
    val border: Color,
    val borderSubtle: Color,
    val text: Color,
    val textStrong: Color,
    val textSecondary: Color,
    val accent: Color,
    val accentBg: Color,
    val onAccent: Color,
    val up: Color,
    val down: Color,
    val barIdle: Color,
    /** Page views, apart from the violet of money. */
    val views: Color,
)

/** True when the surrounding theme is dark (the background's luminance, as Plans reads it). */
val insightsDark: Boolean
    @Composable
    @ReadOnlyComposable
    get() = MaterialTheme.colorScheme.background.luminance() < DARK_LUMINANCE

private const val DARK_LUMINANCE = 0.5f
private const val BAR_IDLE_ALPHA = 0.38f

val insightsPalette: InsightsPalette
    @Composable
    @ReadOnlyComposable
    get() =
        if (insightsDark) {
            InsightsPalette(
                dark = true,
                background = PantopusColors.appBgDark,
                surface = PantopusColors.appSurfaceDark,
                sunken = PantopusColors.appSurfaceSunkenDark,
                border = PantopusColors.appBorderDark,
                borderSubtle = PantopusColors.appBorderDark,
                text = PantopusColors.appTextDark,
                textStrong = PantopusColors.appTextStrongDark,
                textSecondary = PantopusColors.appTextSecondaryDark,
                accent = PantopusColors.businessOnDark,
                accentBg = PantopusColors.businessBgDark,
                onAccent = PantopusColors.appBgDark,
                up = PantopusColors.successOnDark,
                down = PantopusColors.errorOnDark,
                barIdle = PantopusColors.businessOnDark.copy(alpha = BAR_IDLE_ALPHA),
                views = PantopusColors.primary400,
            )
        } else {
            InsightsPalette(
                dark = false,
                background = PantopusColors.appBg,
                surface = PantopusColors.appSurface,
                sunken = PantopusColors.appSurfaceSunken,
                border = PantopusColors.appBorder,
                borderSubtle = PantopusColors.appBorderSubtle,
                text = PantopusColors.appText,
                textStrong = PantopusColors.appTextStrong,
                textSecondary = PantopusColors.appTextSecondary,
                accent = PantopusColors.business,
                accentBg = PantopusColors.businessBg,
                onAccent = PantopusColors.appTextInverse,
                up = PantopusColors.success,
                down = PantopusColors.error,
                barIdle = PantopusColors.business.copy(alpha = BAR_IDLE_ALPHA),
                views = PantopusColors.primary600,
            )
        }
