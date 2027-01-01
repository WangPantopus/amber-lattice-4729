@file:Suppress("PackageNaming", "LongMethod", "MagicNumber", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.businesses.page_blocks

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.net.URI

private const val LEAVES_NOTE =
    "Buttons with ↗ open another site. What you order or pay for there is with them, " +
        "and they help you with it. It isn’t in your Pantopus orders."

/**
 * C4 — read-only rendering of page blocks. Mirrors RN
 * `src/components/business/blocks/BlockRenderer.tsx` and iOS
 * `BusinessPageBlockPreview.swift`; used by both the builder's preview mode
 * and the public named-page section reached from
 * `pantopus://b/:username/:slug`.
 */
@Composable
fun BusinessPageBlocksPreview(
    blocks: List<BusinessPageBlock>,
    modifier: Modifier = Modifier,
    // The public named page: only blocks with real content, and only buttons that work.
    forVisitors: Boolean = false,
) {
    Column(
        modifier = modifier.fillMaxWidth().testTag("businessPageBlocks.preview"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        shownBlocks(blocks, forVisitors).forEach { block ->
            BusinessPageBlockPreview(block = block, forVisitors = forVisitors)
        }
    }
}

/**
 * The visible blocks in page order. Visitors don't get the blocks this preview can only describe
 * (a gallery, team or posts feed has nothing to show yet; the catalog, hours, locations, reviews and
 * contact are on the profile itself), nor an embed without a web address.
 */
internal fun shownBlocks(
    blocks: List<BusinessPageBlock>,
    forVisitors: Boolean,
): List<BusinessPageBlock> = blocks.filter { it.isVisible && (!forVisitors || it.showsToVisitors) }.sortedBy { it.sortOrder }

private val BusinessPageBlock.showsToVisitors: Boolean
    get() =
        when (kind) {
            BusinessPageBlockKind.Gallery, BusinessPageBlockKind.Team, BusinessPageBlockKind.PostsFeed -> false
            BusinessPageBlockKind.CatalogGrid, BusinessPageBlockKind.Hours, BusinessPageBlockKind.LocationsMap -> false
            BusinessPageBlockKind.Reviews, BusinessPageBlockKind.ContactForm -> false
            BusinessPageBlockKind.Embed -> webAddress(url) != null
            else -> true
        }

/** [raw] as a web address a page may open (http or https with a host), else null. */
private fun webAddress(raw: String?): URI? =
    runCatching { URI(raw.orEmpty().trim()) }.getOrNull()?.takeIf { uri ->
        (uri.scheme.equals("https", ignoreCase = true) || uri.scheme.equals("http", ignoreCase = true)) &&
            !uri.host.isNullOrEmpty()
    }

/** A Link action (or no action but an address, as the web page reads it) with a web address. */
private val BusinessPageBlockButton.opensWebAddress: Boolean
    get() = (action == "link" || (action.isEmpty() && !url.isNullOrEmpty())) && hasWebAddress

/** The site a button leaves Pantopus for, written as the web page writes it, or null for one that stays. */
private val BusinessPageBlockButton.leavingHost: String?
    get() = webAddress(url)?.host?.lowercase()?.removePrefix("www.")?.takeIf { opensWebAddress && it != "pantopus.com" }

/** One block rendered the way a visitor sees it. */
@Composable
fun BusinessPageBlockPreview(
    block: BusinessPageBlock,
    modifier: Modifier = Modifier,
    forVisitors: Boolean = false,
) {
    when (block.kind) {
        BusinessPageBlockKind.Hero -> HeroBlock(block, modifier, forVisitors)
        BusinessPageBlockKind.Text -> TextBlock(block, modifier)
        BusinessPageBlockKind.Gallery -> GalleryBlock(block, modifier)
        BusinessPageBlockKind.CatalogGrid ->
            HeadingWithNote(block, "Catalog items appear here on the live page.", modifier)
        BusinessPageBlockKind.Hours ->
            HeadingWithNote(block, "Hours are pulled from your business locations.", modifier)
        BusinessPageBlockKind.LocationsMap ->
            HeadingWithNote(block, "Locations are pulled from your business settings.", modifier)
        BusinessPageBlockKind.Cta -> CtaBlock(block, modifier, forVisitors)
        BusinessPageBlockKind.Faq -> FaqBlock(block, modifier)
        BusinessPageBlockKind.Reviews ->
            HeadingWithNote(block, "Reviews are pulled from your profile.", modifier)
        BusinessPageBlockKind.Stats -> StatsBlock(block, modifier)
        BusinessPageBlockKind.Team ->
            HeadingWithNote(block, "Team members will be displayed here.", modifier)
        BusinessPageBlockKind.ContactForm ->
            HeadingWithNote(block, "Visitors can send you a message here.", modifier)
        BusinessPageBlockKind.Embed -> EmbedBlock(block, modifier, forVisitors)
        BusinessPageBlockKind.PostsFeed ->
            HeadingWithNote(block, "Posts will appear here when available.", modifier)
        BusinessPageBlockKind.Divider -> DividerBlock(modifier)
        is BusinessPageBlockKind.Unknown -> UnknownBlock(block.kind.rawValue, modifier)
    }
}

@Composable
private fun HeroBlock(
    block: BusinessPageBlock,
    modifier: Modifier = Modifier,
    forVisitors: Boolean = false,
) {
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.business)
                .padding(Spacing.s5),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            text = block.headline.ifEmpty { "Welcome" },
            style = PantopusTextStyle.h2,
            color = PantopusColors.appTextInverse,
        )
        if (block.subhead.isNotEmpty()) {
            Text(
                text = block.subhead,
                style = PantopusTextStyle.small,
                color = PantopusColors.appTextInverse,
            )
        }
        ButtonRow(block.buttonList("cta"), onDark = true, forVisitors = forVisitors)
    }
}

@Composable
private fun TextBlock(
    block: BusinessPageBlock,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        HeadingText(block)
        if (block.body.isNotEmpty()) {
            Text(
                text = block.body,
                style = PantopusTextStyle.small,
                color = PantopusColors.appTextSecondary,
            )
        }
    }
}

@Composable
private fun GalleryBlock(
    block: BusinessPageBlock,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        HeadingText(block)
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            repeat(minOf(block.imageCount, 3)) {
                Box(
                    modifier =
                        Modifier
                            .weight(1f)
                            .aspectRatio(1f)
                            .clip(RoundedCornerShape(Radii.md))
                            .background(PantopusColors.appSurfaceSunken),
                    contentAlignment = Alignment.Center,
                ) {
                    PantopusIconImage(
                        icon = PantopusIcon.Image,
                        contentDescription = null,
                        tint = PantopusColors.appTextMuted,
                    )
                }
            }
        }
    }
}

@Composable
private fun CtaBlock(
    block: BusinessPageBlock,
    modifier: Modifier = Modifier,
    forVisitors: Boolean = false,
) {
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.businessBg)
                .padding(Spacing.s5),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            text = block.heading.ifEmpty { "Get in touch" },
            style = PantopusTextStyle.h3,
            color = PantopusColors.appTextStrong,
        )
        if (block.subhead.isNotEmpty()) {
            Text(
                text = block.subhead,
                style = PantopusTextStyle.small,
                color = PantopusColors.appTextSecondary,
                textAlign = TextAlign.Center,
            )
        }
        ButtonRow(block.buttonList("buttons"), onDark = false, forVisitors = forVisitors)
    }
}

@Composable
private fun FaqBlock(
    block: BusinessPageBlock,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        HeadingText(block)
        block.faqItems.forEach { item ->
            Column(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(Radii.md))
                        .background(PantopusColors.appSurface)
                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.md))
                        .padding(Spacing.s3),
                verticalArrangement = Arrangement.spacedBy(Spacing.s1),
            ) {
                Text(
                    text = item.question.ifEmpty { "Question" },
                    style = PantopusTextStyle.body,
                    color = PantopusColors.appTextStrong,
                )
                if (item.answer.isNotEmpty()) {
                    Text(
                        text = item.answer,
                        style = PantopusTextStyle.small,
                        color = PantopusColors.appTextSecondary,
                    )
                }
            }
        }
    }
}

@Composable
private fun StatsBlock(
    block: BusinessPageBlock,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        block.stats.chunked(2).forEach { pair ->
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                pair.forEach { stat ->
                    Column(
                        modifier =
                            Modifier
                                .weight(1f)
                                .clip(RoundedCornerShape(Radii.md))
                                .background(PantopusColors.appSurfaceSunken)
                                .padding(Spacing.s3),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
                    ) {
                        Text(
                            text = stat.value,
                            style = PantopusTextStyle.h2,
                            color = PantopusColors.appTextStrong,
                        )
                        Text(
                            text = stat.label,
                            style = PantopusTextStyle.caption,
                            color = PantopusColors.appTextSecondary,
                        )
                    }
                }
                if (pair.size == 1) Box(modifier = Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun EmbedBlock(
    block: BusinessPageBlock,
    modifier: Modifier = Modifier,
    forVisitors: Boolean = false,
) {
    val address = if (forVisitors) webAddress(block.url) else null
    if (address != null) {
        EmbedLink(address, block.url.trim(), modifier)
        return
    }
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.appSurfaceSunken)
                .padding(Spacing.s5),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.Globe,
            contentDescription = null,
            tint = PantopusColors.appTextMuted,
        )
        Text(
            text = if (block.url.isEmpty()) "No embed URL" else "Embedded: ${block.url}",
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextMuted,
            textAlign = TextAlign.Center,
        )
    }
}

/** Visitors get the address as a link (the web page plays YouTube and Vimeo in place). */
@Composable
private fun EmbedLink(
    address: URI,
    url: String,
    modifier: Modifier = Modifier,
) {
    val uriHandler = LocalUriHandler.current
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.md))
                .clickable(role = Role.Button) { runCatching { uriHandler.openUri(url) } }
                .testTag("businessPageBlocks.embedLink")
                .padding(Spacing.s4),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = address.host + address.path.orEmpty().takeUnless { it == "/" }.orEmpty(),
            style = PantopusTextStyle.small,
            color = PantopusColors.primary600,
            modifier = Modifier.weight(1f),
        )
        PantopusIconImage(
            icon = PantopusIcon.ExternalLink,
            contentDescription = "Opens another site",
            tint = PantopusColors.primary600,
        )
    }
}

@Composable
private fun DividerBlock(modifier: Modifier = Modifier) {
    Box(
        modifier =
            modifier
                .fillMaxWidth()
                .padding(vertical = Spacing.s2)
                .height(1.dp)
                .background(PantopusColors.appBorder),
    )
}

@Composable
private fun UnknownBlock(
    raw: String,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.appSurfaceSunken)
                .padding(Spacing.s3),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PantopusIconImage(
            icon = PantopusIcon.Package,
            contentDescription = null,
            tint = PantopusColors.appTextMuted,
        )
        Text(
            text = "Unsupported block “$raw” — update the app to see it.",
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextMuted,
        )
    }
}

@Composable
private fun HeadingText(block: BusinessPageBlock) {
    if (block.heading.isNotEmpty()) {
        Text(
            text = block.heading,
            style = PantopusTextStyle.h3,
            color = PantopusColors.appTextStrong,
        )
    }
}

@Composable
private fun HeadingWithNote(
    block: BusinessPageBlock,
    note: String,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        HeadingText(block)
        Text(
            text = note,
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextMuted,
        )
    }
}

/**
 * Visitors get only the buttons that work here: links to a web address. Message, Call and Directions
 * are the profile's own actions, and a pill that does nothing isn't shown. Under buttons that leave
 * Pantopus stands whose order it would be, in the web page's words.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ButtonRow(
    buttons: List<BusinessPageBlockButton>,
    onDark: Boolean,
    forVisitors: Boolean,
) {
    val shown = if (forVisitors) buttons.filter { it.opensWebAddress } else buttons
    if (shown.isEmpty()) return
    FlowRow(
        horizontalArrangement =
            Arrangement.spacedBy(Spacing.s2, if (onDark) Alignment.Start else Alignment.CenterHorizontally),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        shown.forEachIndexed { index, button -> Pill(button, index, onDark, forVisitors) }
    }
    if (forVisitors && shown.any { it.leavingHost != null }) {
        Text(
            text = LEAVES_NOTE,
            style = PantopusTextStyle.caption,
            color = if (onDark) PantopusColors.appTextInverse else PantopusColors.appTextSecondary,
            textAlign = if (onDark) TextAlign.Start else TextAlign.Center,
            modifier = Modifier.testTag("businessPageBlocks.leavesNote"),
        )
    }
}

@Composable
private fun Pill(
    button: BusinessPageBlockButton,
    index: Int,
    onDark: Boolean,
    forVisitors: Boolean,
) {
    // It leaves Pantopus, whatever the business calls it: where to stands on the button itself.
    val host = if (forVisitors) button.leavingHost else null
    // The filled business colour is Pantopus's own "Order" and "Book": a button that leaves never looks like them.
    val filled = index == 0 && host == null
    val background: Color =
        if (onDark) {
            if (index == 0) PantopusColors.appSurface else PantopusColors.businessDark
        } else {
            if (filled) PantopusColors.business else PantopusColors.appSurface
        }
    val foreground: Color =
        if (onDark) {
            if (index == 0) PantopusColors.business else PantopusColors.appTextInverse
        } else {
            if (filled) PantopusColors.appTextInverse else PantopusColors.appTextStrong
        }
    val shape = RoundedCornerShape(Radii.md)
    val uriHandler = LocalUriHandler.current
    var modifier = Modifier.clip(shape).background(background)
    if (host != null && !onDark) modifier = modifier.border(1.dp, PantopusColors.appBorderStrong, shape)
    if (forVisitors) {
        modifier =
            modifier
                .clickable(role = Role.Button) { runCatching { uriHandler.openUri(button.url.orEmpty().trim()) } }
                .testTag("businessPageBlocks.buttonLink.$index")
    }
    Column(
        modifier = modifier.padding(horizontal = Spacing.s4, vertical = Spacing.s2),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            text = button.label.ifEmpty { "Learn More" },
            style = PantopusTextStyle.caption,
            color = foreground,
            textAlign = TextAlign.Center,
        )
        if (host != null) {
            Text(
                text = "$host ↗",
                style = PantopusTextStyle.caption,
                color = foreground.copy(alpha = 0.8f),
                textAlign = TextAlign.Center,
                modifier = Modifier.semantics { contentDescription = "$host, opens another site" },
            )
        }
    }
}
