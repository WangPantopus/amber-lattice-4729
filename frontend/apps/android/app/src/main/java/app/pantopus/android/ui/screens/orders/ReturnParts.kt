@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.orders

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.ReturnPhotoDto
import app.pantopus.android.data.api.models.orders.ReturnRuleDto
import app.pantopus.android.data.api.models.orders.ReturnSentDto
import app.pantopus.android.data.api.models.orders.ReturnStepDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.orders.returnWords
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.businesses.orders.OrdersSheetFrame
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

// What returns of shop orders draw on both sides of the counter, and in the shop's settings.

/** One choice of a list: one of many, or with [many] a box to tick. */
@Composable
@Suppress("LongParameterList") // what a row says and does
internal fun ReturnPickRow(
    label: String,
    selected: Boolean,
    tag: String,
    onClick: () -> Unit,
    detail: String? = null,
    many: Boolean = false,
    enabled: Boolean = true,
) {
    val palette = commercePalette
    val shape = RoundedCornerShape(Radii.lg)
    val tap =
        if (many) {
            Modifier.toggleable(value = selected, enabled = enabled, role = Role.Checkbox) { onClick() }
        } else {
            Modifier.selectable(selected = selected, enabled = enabled, role = Role.RadioButton, onClick = onClick)
        }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clip(shape)
                .background(if (selected) palette.accentBg else palette.surface)
                .border(1.dp, if (selected) palette.accent else palette.border, shape)
                .then(tap)
                .padding(horizontal = Spacing.s3, vertical = 10.dp)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(
            icon = if (selected) PantopusIcon.CheckCircle else PantopusIcon.Circle,
            contentDescription = null,
            size = 18.dp,
            strokeWidth = 2f,
            tint = if (selected) palette.accent else palette.textSecondary,
        )
        Column(modifier = Modifier.weight(1f)) {
            Text(label, color = palette.text, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold)
            detail?.takeIf { it.isNotBlank() }?.let {
                Text(it, color = palette.textSecondary, fontSize = 12.5.sp, lineHeight = 17.sp)
            }
        }
    }
}

/** A card's own heading. */
@Composable
internal fun ReturnHeading(words: String) =
    Text(
        words,
        color = commercePalette.text,
        fontSize = 16.sp,
        lineHeight = 22.sp,
        fontWeight = FontWeight.Bold,
        modifier = Modifier.semantics { heading() },
    )

@Composable
internal fun ReturnSmall(
    words: String,
    modifier: Modifier = Modifier,
) = Text(words, color = commercePalette.textSecondary, fontSize = 13.sp, lineHeight = 18.sp, modifier = modifier)

@Composable
internal fun ReturnWords(
    words: String,
    modifier: Modifier = Modifier,
) = Text(words, color = commercePalette.textStrong, fontSize = 14.sp, lineHeight = 20.sp, modifier = modifier)

/** Why something wasn't done, read out when it comes. */
@Composable
internal fun ReturnProblem(words: String) =
    CommerceBanner(
        words,
        CommerceTone.Bad,
        modifier = Modifier.testTag("orderReturn.problem").semantics { liveRegion = LiveRegionMode.Polite },
    )

/** What the shop says about sending it back, before anyone buys and on an order; nothing where it says nothing. */
@Composable
internal fun ReturnRuleWords(
    rule: ReturnRuleDto,
    modifier: Modifier = Modifier,
    heading: Boolean = true,
    line: String? = null,
) {
    val title = rule.title?.takeIf { it.isNotBlank() } ?: return
    Column(
        modifier = modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (heading) ReturnHeading("Returns")
        Text(title, color = commercePalette.text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        listOfNotNull(rule.line, rule.cantLine, line).filter { it.isNotBlank() }.forEach { ReturnSmall(it) }
    }
}

/** How far a return is: the last step reached is the one it stands at. */
@Composable
internal fun ReturnProgress(steps: List<ReturnStepDto>) {
    if (steps.isEmpty()) return
    val palette = commercePalette
    val now = steps.indexOfLast { it.done == true }
    val said = steps.getOrNull(now)?.label.orEmpty()
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .semantics(mergeDescendants = true) { contentDescription = "Step ${now + 1} of ${steps.size}: $said" }
                .testTag("orderReturn.steps"),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        steps.forEachIndexed { index, step ->
            Column(
                modifier = Modifier.weight(1f),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                Box(
                    Modifier
                        .fillMaxWidth()
                        .height(5.dp)
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(
                            when {
                                // The last step is an end, as on the order's own steps.
                                index == now && index < steps.lastIndex -> palette.accent
                                step.done == true -> palette.up
                                else -> palette.border
                            },
                        ),
                )
                Text(
                    step.label.orEmpty(),
                    color = if (step.done == true) palette.text else palette.textSecondary,
                    // Four side by side, as the order's own steps.
                    fontSize = with(LocalDensity.current) { (12 * fontScale.coerceAtMost(1.35f)).dp.toSp() },
                    fontWeight = if (index == now) FontWeight.Bold else FontWeight.Medium,
                    textAlign = TextAlign.Center,
                )
            }
        }
    }
}

/** The carrier and number it went back with, and the carrier's own page for it. */
@Composable
internal fun ReturnSentLines(
    sent: ReturnSentDto,
    tag: String,
) {
    val links = LocalUriHandler.current
    val words = listOfNotNull(sent.carrierName, sent.number).joinToString(" · ")
    if (words.isNotEmpty()) ReturnWords(words, Modifier.testTag("$tag.number"))
    sent.trackingUrl?.takeIf { it.startsWith("https://") }?.let { url ->
        CommerceButton(
            title = "Track it",
            onClick = { runCatching { links.openUri(url) } },
            style = CommerceButtonStyle.Outline,
            icon = PantopusIcon.ExternalLink,
            modifier = Modifier.testTag("$tag.track"),
        )
    }
}

/** The photo of what came back. Its link ends after ten minutes: each opening asks for a new one. */
@Composable
internal fun ReturnPhotoButton(
    label: String,
    tag: String,
    load: suspend () -> NetworkResult<ReturnPhotoDto>,
) {
    var open by rememberSaveable { mutableStateOf(false) }
    CommerceButton(
        title = label,
        onClick = { open = true },
        style = CommerceButtonStyle.Outline,
        icon = PantopusIcon.Camera,
        modifier = Modifier.fillMaxWidth().testTag(tag),
    )
    if (!open) return
    var answer by remember { mutableStateOf<NetworkResult<ReturnPhotoDto>?>(null) }
    var tries by remember { mutableIntStateOf(0) }
    LaunchedEffect(tries) {
        answer = null
        answer = load()
    }
    OrdersSheetFrame(title = label, onDismiss = { open = false }, tag = "$tag.sheet") {
        when (val now = answer) {
            null -> Shimmer(width = 328.dp, height = 320.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
            else -> {
                val url = (now as? NetworkResult.Success)?.data?.photoUrl
                if (url != null) {
                    DeliveryPhotoImage(url, label, "$tag.image")
                } else {
                    val why = (now as? NetworkResult.Failure)?.error?.returnWords(PHOTO_FAILED)
                    ReturnProblem(why ?: PHOTO_FAILED)
                    CommerceButton("Try again", { tries += 1 }, style = CommerceButtonStyle.Outline, modifier = Modifier.fillMaxWidth())
                }
            }
        }
    }
}

private const val PHOTO_FAILED = "The photo couldn't be shown. Try again."
