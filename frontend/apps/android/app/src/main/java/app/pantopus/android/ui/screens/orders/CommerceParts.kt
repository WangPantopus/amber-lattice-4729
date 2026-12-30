@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.orders

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.screens.businesses.insights.InsightsPalette
import app.pantopus.android.ui.screens.businesses.insights.insightsPalette
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage

/** What a small label says about an order, an item or a connection. */
enum class CommerceTone { Business, Good, Wait, Bad, Plain }

/** The ink and the ground of one [CommerceTone]. */
@Immutable
data class CommerceToneColors(
    val ink: Color,
    val ground: Color,
)

private const val DARK_GROUND_ALPHA = 0.16f

/** Wave D's colors are the business surfaces' own ([insightsPalette]), so every screen of it follows the theme. */
val commercePalette: InsightsPalette
    @Composable
    @ReadOnlyComposable
    get() = insightsPalette

@Composable
@ReadOnlyComposable
internal fun CommerceTone.colors(): CommerceToneColors {
    val palette = commercePalette
    return when (this) {
        CommerceTone.Business -> CommerceToneColors(palette.accent, palette.accentBg)
        CommerceTone.Good ->
            CommerceToneColors(palette.up, if (palette.dark) palette.up.copy(alpha = DARK_GROUND_ALPHA) else PantopusColors.successLight)
        CommerceTone.Wait ->
            if (palette.dark) {
                CommerceToneColors(PantopusColors.warningLight, PantopusColors.warningLight.copy(alpha = DARK_GROUND_ALPHA))
            } else {
                CommerceToneColors(PantopusColors.warningStrong, PantopusColors.warmAmberBg)
            }
        CommerceTone.Bad ->
            CommerceToneColors(palette.down, if (palette.dark) palette.down.copy(alpha = DARK_GROUND_ALPHA) else PantopusColors.errorBg)
        CommerceTone.Plain -> CommerceToneColors(palette.textSecondary, palette.sunken)
    }
}

/** A small rounded label: "Paid · $24.50", "Sold out", "Square synced". */
@Composable
fun CommercePill(
    text: String,
    tone: CommerceTone,
    modifier: Modifier = Modifier,
    icon: PantopusIcon? = null,
) {
    val colors = tone.colors()
    Row(
        modifier =
            modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(colors.ground)
                .padding(horizontal = 9.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        icon?.let { PantopusIconImage(icon = it, contentDescription = null, size = 12.dp, strokeWidth = 2.2f, tint = colors.ink) }
        Text(text = text, color = colors.ink, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
    }
}

/** How a Wave D button looks: the violet one the screen is for, a quiet one, a green "done", or a red one. */

/** [Waits]: it says what is missing before it can be tapped, so its words stay readable. */
enum class CommerceButtonStyle { Filled, Outline, Good, Danger, Waits }

/** A full-height button (48 dp) whose words wrap rather than cut at large text. */
@Composable
fun CommerceButton(
    title: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    style: CommerceButtonStyle = CommerceButtonStyle.Filled,
    icon: PantopusIcon? = null,
    enabled: Boolean = true,
    loading: Boolean = false,
    minHeight: Dp = 48.dp,
) {
    val palette = commercePalette
    val bad = CommerceTone.Bad.colors()
    val (ground, ink) =
        when (style) {
            CommerceButtonStyle.Filled -> palette.accent to palette.onAccent
            CommerceButtonStyle.Outline -> palette.surface to palette.text
            CommerceButtonStyle.Good -> palette.up to palette.onAccent
            CommerceButtonStyle.Danger -> bad.ground to bad.ink
            CommerceButtonStyle.Waits -> palette.accent.copy(alpha = 0.25f) to palette.textStrong
        }
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            modifier
                .heightIn(min = minHeight)
                .alpha(if (enabled || style == CommerceButtonStyle.Waits) 1f else 0.45f)
                .clip(shape)
                .background(ground)
                .then(if (style == CommerceButtonStyle.Outline) Modifier.border(1.dp, palette.border, shape) else Modifier)
                .clickable(enabled = enabled && !loading, role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s3, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
    ) {
        if (loading) {
            CircularProgressIndicator(modifier = Modifier.size(16.dp), color = ink, strokeWidth = 2.dp)
        } else {
            icon?.let { PantopusIconImage(icon = it, contentDescription = null, size = 16.dp, strokeWidth = 2.2f, tint = ink) }
        }
        Text(text = title, color = ink, fontSize = 14.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
    }
}

/** A rounded card in the theme's own surface. */
@Composable
fun CommerceCard(
    modifier: Modifier = Modifier,
    strong: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    val palette = commercePalette
    val shape = RoundedCornerShape(Radii.xl)
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(palette.surface)
                .border(if (strong) 1.5.dp else 1.dp, if (strong) palette.accent else palette.border, shape)
                .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        content = content,
    )
}

/** A notice in a tone of its own, with an optional button under its words. */
@Composable
fun CommerceBanner(
    text: String,
    tone: CommerceTone,
    modifier: Modifier = Modifier,
    title: String? = null,
    action: (@Composable () -> Unit)? = null,
) {
    val colors = tone.colors()
    val palette = commercePalette
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(colors.ground)
                .padding(horizontal = 14.dp, vertical = Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        title?.let { Text(it, color = colors.ink, fontSize = 14.sp, fontWeight = FontWeight.Bold) }
        Text(text, color = if (title == null) colors.ink else palette.textStrong, fontSize = 13.sp, lineHeight = 18.sp)
        action?.let { Box(Modifier.padding(top = Spacing.s1)) { it() } }
    }
}

/** A section's small heading. */
@Composable
fun CommerceLabel(
    text: String,
    modifier: Modifier = Modifier,
) {
    Text(
        text = text,
        color = commercePalette.text,
        fontSize = 14.sp,
        fontWeight = FontWeight.Bold,
        modifier = modifier.semantics { heading() },
    )
}

/** A chip that can be picked: a category, a prep time, a tip. 44 dp to the touch. */
@Composable
fun CommerceChip(
    text: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    filled: Boolean = true,
    enabled: Boolean = true,
) {
    val palette = commercePalette
    val shape = RoundedCornerShape(Radii.pill)
    val isOn = selected
    Box(
        modifier =
            modifier
                .heightIn(min = 44.dp)
                .alpha(if (enabled) 1f else 0.45f)
                .clip(shape)
                .clickable(enabled = enabled, role = Role.RadioButton, onClick = onClick)
                .semantics { this.selected = isOn },
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = text,
            color =
                when {
                    selected && filled -> palette.onAccent
                    selected -> palette.accent
                    else -> palette.textSecondary
                },
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center,
            modifier =
                Modifier
                    .clip(shape)
                    .background(
                        when {
                            selected && filled -> palette.accent
                            selected -> palette.accentBg
                            else -> palette.surface
                        },
                    ).border(1.dp, if (selected) palette.accent else palette.border, shape)
                    .padding(horizontal = 14.dp, vertical = 8.dp),
        )
    }
}

/** One fewer, how many, one more. */
@Composable
fun CommerceStepper(
    quantity: Int,
    name: String,
    onStep: (Int) -> Unit,
    modifier: Modifier = Modifier,
    tag: String = "commerce.stepper",
    max: Int = 99,
    /** The minus of the last one takes the line out; off where one is the least there is. */
    removes: Boolean = true,
) {
    val palette = commercePalette
    Row(
        modifier = modifier.testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        val lastOne = quantity <= 1
        StepButton(
            icon = if (lastOne && removes) PantopusIcon.Trash2 else PantopusIcon.Minus,
            label = if (lastOne && removes) "Take $name out" else "One fewer $name",
            enabled = removes || !lastOne,
            tag = "$tag.minus",
        ) { onStep(-1) }
        Text(
            text = quantity.toString(),
            color = palette.text,
            fontSize = 15.sp,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center,
            modifier = Modifier.widthIn(min = 22.dp).clearAndSetSemantics { contentDescription = "$quantity of $name" },
        )
        StepButton(PantopusIcon.Plus, "One more $name", quantity < max, "$tag.plus") { onStep(1) }
    }
}

@Composable
private fun StepButton(
    icon: PantopusIcon,
    label: String,
    enabled: Boolean,
    tag: String,
    onClick: () -> Unit,
) {
    val palette = commercePalette
    Box(
        modifier =
            Modifier
                .size(44.dp)
                .clip(CircleShape)
                .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                .semantics { contentDescription = label }
                .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            modifier =
                Modifier
                    .size(32.dp)
                    .alpha(if (enabled) 1f else 0.4f)
                    .clip(RoundedCornerShape(Radii.md))
                    .border(1.dp, palette.border, RoundedCornerShape(Radii.md)),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = icon, contentDescription = null, size = 15.dp, strokeWidth = 2.2f, tint = palette.text)
        }
    }
}

/** An item's picture, or the mark of what it is. */
@Composable
fun CommerceThumb(
    imageUrl: String?,
    icon: PantopusIcon,
    modifier: Modifier = Modifier,
    size: Dp = 52.dp,
) {
    val palette = commercePalette
    Box(
        modifier = modifier.size(size).clip(RoundedCornerShape(Radii.lg)).background(palette.accentBg),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = size * 0.42f, strokeWidth = 2f, tint = palette.accent)
        imageUrl?.takeIf { it.isNotBlank() }?.let {
            AsyncImage(model = it, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        }
    }
}

/** A line of the breakdown: its name and the server's words for the amount. */
@Composable
fun CommerceAmountRow(
    label: String,
    text: String,
    modifier: Modifier = Modifier,
    total: Boolean = false,
    good: Boolean = false,
) {
    val palette = commercePalette
    val ink = if (good) palette.up else palette.text
    Row(
        modifier = modifier.fillMaxWidth().padding(vertical = 3.dp).semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text(
            label,
            color = ink,
            fontSize = if (total) 16.sp else 14.sp,
            fontWeight = if (total) FontWeight.Bold else FontWeight.Normal,
            modifier = Modifier.weight(1f),
        )
        Text(
            text,
            color = ink,
            fontSize = if (total) 16.sp else 14.sp,
            fontWeight = if (total || good) FontWeight.Bold else FontWeight.Normal,
        )
    }
}

/** What an item is, as a mark. */
fun catalogKindIcon(kind: String?): PantopusIcon =
    when (kind) {
        "menu_item" -> PantopusIcon.Utensils
        "product" -> PantopusIcon.ShoppingBag
        "class" -> PantopusIcon.GraduationCap
        "event" -> PantopusIcon.CalendarDays
        "rental" -> PantopusIcon.KeyRound
        "service" -> PantopusIcon.Wrench
        "donation" -> PantopusIcon.Heart
        else -> PantopusIcon.Tag
    }
