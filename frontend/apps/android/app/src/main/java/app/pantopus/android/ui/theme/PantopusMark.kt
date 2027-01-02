@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.theme

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import app.pantopus.android.R

/**
 * Which colour build of the Pantopus C / Curl waving-octopus brand mark to draw.
 *
 * Original vector drawables live in `res/drawable/pantopus_*.xml` (sourced from
 * `docs/brand/pantopus-c/`):
 *  - [Auto] follows the active Compose theme background (Red on White in light,
 *    White on Black in dark).
 *  - [Light] is Red (`#F0323B`) on light surfaces.
 *  - [Dark] / [Reverse] is pure White (`#FFFFFF`) on dark or coloured grounds.
 *  - [Tile] is the primary identity tile: white octopus on Pantopus Red (`#F0323B`).
 *  - [Blue] is the official secondary light variant: Pantopus Blue (`#1555FF`).
 */
enum class MarkVariant {
    /** Follows the Compose theme: Red in light theme, White in dark theme. */
    Auto,

    /** Forced light build — Pantopus Red (`#F0323B`) on a light ground. */
    Light,

    /** Forced dark build — pure White (`#FFFFFF`) on a dark ground. */
    Dark,

    /** Pure White (`#FFFFFF`), for dark or coloured grounds. */
    Reverse,

    /** Primary identity tile — white octopus on Pantopus Red (`#F0323B`) rounded square. */
    Tile,

    /** Official secondary light variant — Pantopus Blue (`#1555FF`). */
    Blue,
}

// Official horizontal lockup geometry from Pantopus C Logo Kit (1091 × 168).
private const val LOCKUP_ASPECT_RATIO = 1091f / 168f
private const val LOCKUP_HEIGHT_SCALE = 1.12f

/** Below this relative luminance a Compose theme background counts as dark. */
private const val DARK_BACKGROUND_LUMINANCE = 0.5f

/**
 * The Pantopus C / Curl waving-octopus brand mark rendered from the original
 * vector drawables in `res/drawable/`.
 *
 * @param size edge length of the square mark.
 * @param contentDescription label for the mark standing alone. Leave null when
 *   it sits beside the "Pantopus" wordmark — the text carries the name there.
 */
@Composable
fun PantopusMark(
    size: Dp,
    variant: MarkVariant = MarkVariant.Auto,
    modifier: Modifier = Modifier,
    contentDescription: String? = null,
) {
    val drawableRes =
        when (variant) {
            MarkVariant.Auto -> if (themeIsDark()) R.drawable.pantopus_mark_white else R.drawable.pantopus_mark
            MarkVariant.Light -> R.drawable.pantopus_mark
            MarkVariant.Dark, MarkVariant.Reverse -> R.drawable.pantopus_mark_white
            MarkVariant.Tile -> R.drawable.pantopus_tile
            MarkVariant.Blue -> R.drawable.pantopus_mark_blue
        }
    val semanticsModifier =
        if (contentDescription == null) {
            Modifier.clearAndSetSemantics { }
        } else {
            Modifier.semantics { this.contentDescription = contentDescription }
        }

    Image(
        painter = painterResource(id = drawableRes),
        contentDescription = contentDescription,
        contentScale = ContentScale.Fit,
        modifier = modifier.size(size).then(semanticsModifier),
    )
}

/**
 * The official horizontal Pantopus C lockup (waving octopus + outlined "Pantopus"
 * wordmark) from the Logo Kit (`res/drawable/pantopus_horizontal*.xml`).
 *
 * @param size nominal height scale; lockup height is `size * 1.12` preserving the
 *   kit's 1091:168 aspect ratio.
 */
@Composable
fun PantopusLockup(
    size: Dp,
    variant: MarkVariant = MarkVariant.Auto,
    modifier: Modifier = Modifier,
    wordmarkColor: Color? = null,
) {
    val drawableRes =
        when (variant) {
            MarkVariant.Auto, MarkVariant.Tile ->
                if (themeIsDark()) R.drawable.pantopus_horizontal_white else R.drawable.pantopus_horizontal
            MarkVariant.Light -> R.drawable.pantopus_horizontal
            MarkVariant.Dark, MarkVariant.Reverse -> R.drawable.pantopus_horizontal_white
            MarkVariant.Blue -> R.drawable.pantopus_horizontal_blue
        }

    Image(
        painter = painterResource(id = drawableRes),
        contentDescription = "Pantopus",
        contentScale = ContentScale.Fit,
        colorFilter = wordmarkColor?.let { ColorFilter.tint(it) },
        modifier =
            modifier
                .height(size * LOCKUP_HEIGHT_SCALE)
                .aspectRatio(LOCKUP_ASPECT_RATIO),
    )
}

/**
 * The Compose theme, not the system setting: Android screens use the light palette
 * even in system dark mode, so a mark that followed system night mode would turn
 * white-on-white.
 */
@Composable
private fun themeIsDark(): Boolean = MaterialTheme.colorScheme.background.luminance() < DARK_BACKGROUND_LUMINANCE
