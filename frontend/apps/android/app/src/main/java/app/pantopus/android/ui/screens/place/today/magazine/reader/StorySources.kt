@file:Suppress("MagicNumber", "LongMethod", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.place.today.magazine.reader

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.data.api.models.aroundyou.StorySourceDto
import app.pantopus.android.ui.screens.place.today.magazine.clockLabel
import app.pantopus.android.ui.screens.place.today.magazine.openOutside
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.ReaderPaperColors
import app.pantopus.android.ui.theme.Spacing
import app.pantopus.android.ui.theme.rememberReduceMotion
import coil.compose.AsyncImage
import kotlinx.coroutines.delay

/*
 * "Sources & Further Reading" (`CONTRACT.md` §4): every source the brief drew on, in citation order, each opening the
 * original at its outlet (Chrome Custom Tab). Outlet thumbnails show only here. ⋯ sends "Not local", "Low quality" or
 * "Broken link" to the feedback route. A citation tapped in the brief scrolls here and flashes its card.
 */

/**
 * A citation flash: which source, and a count so the same citation tapped twice flashes twice. It plays once: a card
 * scrolled away and back doesn't flash again ([played]).
 */
internal class SourceFlash(
    val citation: Int,
    val nonce: Int,
) {
    var played: Boolean = false
}

/** The section's heading line. */
@Composable
internal fun SourcesHeading(
    count: Int,
    modifier: Modifier = Modifier,
) {
    val colors = paper
    Row(
        modifier = modifier.fillMaxWidth().padding(top = Spacing.s2).testTag("storySources"),
        verticalAlignment = Alignment.Bottom,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        ReaderEyebrow(text = "Sources & further reading ($count)", color = colors.inkSecondary, modifier = Modifier.weight(1f))
        Text(text = "Opens original reporting", fontSize = 12.sp, color = colors.inkMuted)
    }
}

/** The reasons ⋯ offers, as the feedback route names them. */
private val SOURCE_FEEDBACK =
    listOf(
        "not_local" to "Not local",
        "low_quality" to "Low quality",
        "broken_link" to "Broken link",
    )

/** One source: its citation number, outlet, access, time, original title, thumbnail, ↗ and ⋯. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun SourceCard(
    source: StorySourceDto,
    nowMs: Long,
    flash: SourceFlash?,
    onFeedback: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = paper
    val context = LocalContext.current
    val glow = remember { Animatable(0f) }
    val still = rememberReduceMotion()
    LaunchedEffect(flash) {
        if (flash == null || flash.played || flash.citation != source.citationIndex) return@LaunchedEffect
        flash.played = true
        if (still) {
            glow.snapTo(1f)
            delay(1_500)
            glow.snapTo(0f)
        } else {
            repeat(2) {
                glow.animateTo(1f, tween(250))
                glow.animateTo(0f, tween(850))
            }
        }
    }
    val shape = RoundedCornerShape(Radii.lg)
    val link = source.originalUrl?.takeIf(ExternalLinks::isWeb)
    val access = accessBadge(source.access)
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(lerp(colors.surface, colors.primaryTint, glow.value * 0.7f))
                .border(1.dp + (2.dp * glow.value), lerp(colors.border, colors.primaryBright, glow.value), shape)
                .then(
                    if (link != null) {
                        Modifier.clickable(role = Role.Button, onClickLabel = "Read at ${source.outletName}") { openOutside(context, link) }
                    } else {
                        Modifier
                    },
                )
                .padding(start = Spacing.s3, top = Spacing.s3, bottom = Spacing.s3)
                .testTag("storySource_${source.citationIndex}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text(
            text = "[${source.citationIndex}]",
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            color = colors.primary,
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.sm))
                    .background(colors.primaryTintStrong)
                    .padding(horizontal = 6.dp, vertical = 2.dp),
        )
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Text(
                    text = source.outletName,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.ink,
                    modifier = Modifier.align(Alignment.CenterVertically),
                )
                Text(
                    text = access.label,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = access.ink(colors),
                    modifier =
                        Modifier
                            .align(Alignment.CenterVertically)
                            .clip(RoundedCornerShape(Radii.sm))
                            .background(access.wash(colors))
                            .padding(horizontal = 6.dp, vertical = 1.dp),
                )
                clockLabel(source.publishedAt, nowMs)?.let {
                    Text(text = "· $it", fontSize = 13.sp, color = colors.inkMuted, modifier = Modifier.align(Alignment.CenterVertically))
                }
            }
            if (source.originalTitle.isNotBlank()) {
                Text(
                    text = source.originalTitle,
                    fontSize = 14.sp,
                    lineHeight = 19.sp,
                    color = colors.inkSecondary,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        source.thumbnailUrl?.takeIf(ExternalLinks::isWeb)?.let { thumb ->
            AsyncImage(
                model = thumb,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.size(48.dp).clip(RoundedCornerShape(Radii.md)).background(colors.surfaceSunken),
            )
        }
        if (link != null) {
            PantopusIconImage(icon = PantopusIcon.ArrowUpRight, contentDescription = null, size = 18.dp, tint = colors.primary)
        }
        SourceMenu(outlet = source.outletName, citation = source.citationIndex, onFeedback = onFeedback)
    }
}

@Composable
private fun SourceMenu(
    outlet: String,
    citation: Int,
    onFeedback: (String) -> Unit,
) {
    val colors = paper
    var open by remember { mutableStateOf(false) }
    Box {
        Box(
            modifier =
                Modifier
                    .size(44.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .clickable(role = Role.Button) { open = true }
                    .semantics { contentDescription = "More options for ${outlet.ifBlank { "this source" }}" }
                    .testTag("storySourceMenu_$citation"),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = PantopusIcon.MoreHorizontal, contentDescription = null, size = 18.dp, tint = colors.inkMuted)
        }
        DropdownMenu(
            expanded = open,
            onDismissRequest = { open = false },
            containerColor = colors.surface,
            modifier = Modifier.widthIn(min = 180.dp),
        ) {
            Text(
                text = "Tell us about this source",
                fontSize = 12.sp,
                color = colors.inkMuted,
                modifier = Modifier.padding(horizontal = Spacing.s4, vertical = Spacing.s1),
            )
            SOURCE_FEEDBACK.forEach { (reason, label) ->
                DropdownMenuItem(
                    text = { Text(text = label, color = colors.ink) },
                    onClick = {
                        open = false
                        onFeedback(reason)
                    },
                    modifier = Modifier.testTag("storyReader.sourceFeedback_$reason"),
                )
            }
        }
    }
}

/** How a source's access reads: Official · Free, Free, or Subscription (anything else as it is named). */
private enum class AccessBadge(
    val label: String,
) {
    Official("Official · Free"),
    Free("Free"),
    Subscription("Subscription"),
    ;

    fun ink(colors: ReaderPaperColors) =
        when (this) {
            Official -> colors.emerald
            Free -> colors.primary
            Subscription -> colors.inkSecondary
        }

    fun wash(colors: ReaderPaperColors) =
        when (this) {
            Official -> colors.emeraldTint
            Free -> colors.primaryTint
            Subscription -> colors.surfaceSunken
        }
}

private fun accessBadge(access: String): AccessBadge =
    when (access) {
        "official" -> AccessBadge.Official
        "subscription" -> AccessBadge.Subscription
        else -> AccessBadge.Free
    }
