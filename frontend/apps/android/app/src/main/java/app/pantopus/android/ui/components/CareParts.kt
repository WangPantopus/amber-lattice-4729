@file:Suppress("MagicNumber")

package app.pantopus.android.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii

/*
 * The simpler Today's few shapes (`taken_care_of`, founder 2026-12-24): one card, one row, one quiet button and one page
 * header, shared by Needs you and Taken care of, so a thing looks the same wherever it is listed.
 */

/** Android's ordinary text sizes end here; above it a page is rebuilt: words before pictures, buttons one under another. */
private const val ORDINARY_TEXT = 1.3f

/** From here a header's button takes its own line. */
private const val HEADER_ONE_LINE_TEXT = 1.1f

/** The letters that fit on a line in a third of a phone's width. */
private const val WORDY_LABEL = 8

/** The person reads at one of the accessibility text sizes: icons give way to words and nothing sits side by side. */
val largestText: Boolean
    @Composable
    @ReadOnlyComposable
    get() = LocalDensity.current.fontScale > ORDINARY_TEXT

private val CARD_SHAPE = RoundedCornerShape(18.dp)
private val BUTTON_SHAPE = RoundedCornerShape(14.dp)
private val TILE = 38.dp
private val TILE_GAP = 12.dp

/** What a tile's color says: the home, people and time, money and food, a business, or something that is off. */
enum class CareTone(
    val background: Color,
    val foreground: Color,
) {
    Home(PantopusColors.homeBg, PantopusColors.home),
    Sky(PantopusColors.primary100, PantopusColors.primary600),
    Amber(PantopusColors.warmAmberBg, PantopusColors.warning),
    Business(PantopusColors.businessBg, PantopusColors.business),
    Rose(PantopusColors.roseBg, PantopusColors.rose),
    Muted(PantopusColors.appSurfaceSunken, PantopusColors.appTextSecondary),
}

@Composable
fun CareTile(
    icon: PantopusIcon,
    tone: CareTone,
    size: Dp = TILE,
) {
    Box(
        modifier = Modifier.size(size).clip(RoundedCornerShape(size * 0.28f)).background(tone.background),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = size * 0.52f, strokeWidth = 2f, tint = tone.foreground)
    }
}

/** The white card everything stands on. */
@Composable
fun CareCard(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(CARD_SHAPE)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, CARD_SHAPE),
        content = content,
    )
}

/** "Coming up", with an optional quiet action at the end of its line ("Earlier"). */
@Composable
fun CareSectionTitle(
    title: String,
    modifier: Modifier = Modifier,
    action: String? = null,
    actionTag: String = "",
    onAction: () -> Unit = {},
) {
    Row(
        modifier = modifier.fillMaxWidth().padding(horizontal = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            title,
            fontSize = 18.sp,
            lineHeight = 23.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = (-0.3).sp,
            color = PantopusColors.appText,
            modifier = Modifier.weight(1f).semantics { heading() },
        )
        action?.let { CareTextAction(it, onAction, Modifier.testTag(actionTag)) }
    }
}

/** A quiet blue action in a line: "Earlier", "Turn on". */
@Composable
fun CareTextAction(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    /** What a screen reader says in place of [label]. */
    saidAs: String? = null,
) {
    Box(
        modifier =
            modifier
                .clip(RoundedCornerShape(Radii.md))
                .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                .heightIn(min = 48.dp)
                .padding(horizontal = 4.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            label,
            fontSize = 15.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (enabled) PantopusColors.primary600 else PantopusColors.appTextMuted,
            modifier = Modifier.saidAs(saidAs),
        )
    }
}

/** On a button's words: a screen reader says [words] in their place, not after them; null leaves them as they are. */
private fun Modifier.saidAs(words: String?) = if (words == null) this else clearAndSetSemantics { contentDescription = words }

/** One thing in a list: what it is, one line about it, and the way to it (or a quiet action of its own). */
@Composable
@Suppress("LongParameterList", "CyclomaticComplexMethod") // each part is optional
fun CareRow(
    /** Null: words alone, as in "Lately". */
    icon: PantopusIcon?,
    tone: CareTone,
    title: String,
    subtitle: String?,
    onClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
    /** At the end of the row, in place of the chevron; under the words at the largest text sizes. */
    trailing: (@Composable () -> Unit)? = null,
    /** [trailing] is too long to stand beside the words: it stands under them at every text size. */
    trailingBelow: Boolean = false,
    /** Without a tile, the icon stands alone and quiet: a way to another page. */
    plainIcon: Boolean = false,
    /** In the tile's place: a person's circle. */
    leading: (@Composable () -> Unit)? = null,
    /** A quiet word before the chevron: "Weekdays". */
    note: String? = null,
    /** News and the like open without one. */
    chevron: Boolean = true,
    /** Paused with everything else: its name steps back too. */
    muted: Boolean = false,
    /** Under the words at every text size: where it stands. */
    below: (@Composable () -> Unit)? = null,
) {
    val large = largestText
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
                .padding(horizontal = 16.dp)
                .heightIn(min = 56.dp)
                .padding(vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(TILE_GAP),
    ) {
        if (!large && leading != null) {
            leading()
        } else if (!large && icon != null) {
            if (plainIcon) {
                Box(modifier = Modifier.size(TILE, 24.dp), contentAlignment = Alignment.Center) {
                    PantopusIconImage(icon, null, size = 19.dp, strokeWidth = 2f, tint = PantopusColors.appTextSecondary)
                }
            } else {
                CareTile(icon, tone)
            }
        }
        // One stop for a screen reader: a row that opens is one already. Its buttons stay their own.
        val words = if (onClick == null) Modifier.semantics(mergeDescendants = true) {} else Modifier
        Column(modifier = Modifier.weight(1f).then(words), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                title,
                fontSize = 16.sp,
                lineHeight = 21.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (muted) PantopusColors.appTextSecondary else PantopusColors.appText,
            )
            subtitle?.takeIf { it.isNotBlank() }?.let {
                Text(it, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary)
            }
            below?.let { Box(Modifier.padding(top = 4.dp)) { it() } }
            if (large) note?.let { RowNote(it) }
            if (large || trailingBelow) trailing?.invoke()
        }
        if (!large) note?.let { RowNote(it) }
        when {
            trailing != null -> if (!large && !trailingBelow) trailing()
            onClick != null && chevron ->
                PantopusIconImage(
                    PantopusIcon.ChevronRight,
                    null,
                    size = 18.dp,
                    tint = PantopusColors.appTextMuted,
                )
        }
    }
}

/** How often it comes round. */
@Composable
private fun RowNote(words: String) =
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        PantopusIconImage(PantopusIcon.ArrowsRepeat, null, size = 14.dp, strokeWidth = 2f, tint = PantopusColors.appTextSecondary)
        Text(words, fontSize = 13.sp, lineHeight = 18.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextSecondary)
    }

/** The line between two rows, from where their words start. */
@Composable
fun CareRowDivider(startsAtWords: Boolean = true) {
    val start = if (startsAtWords && !largestText) 16.dp + TILE + TILE_GAP else 16.dp
    Box(modifier = Modifier.padding(start = start, end = 16.dp).fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
}

/** The rows of a list on one card. */
@Composable
fun <T> CareRows(
    items: List<T>,
    modifier: Modifier = Modifier,
    startsAtWords: Boolean = true,
    row: @Composable (T) -> Unit,
) {
    CareCard(modifier) {
        items.forEachIndexed { index, item ->
            if (index > 0) CareRowDivider(startsAtWords)
            row(item)
        }
    }
}

/** How a button looks: filled means "yes, do it"; quiet and outlined ones never look like the thing to press; red takes away. */
enum class CareButtonKind { Filled, Quiet, Outlined, Destructive }

@Composable
@Suppress("LongParameterList")
fun CareButton(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    kind: CareButtonKind = CareButtonKind.Quiet,
    enabled: Boolean = true,
    busy: Boolean = false,
    icon: PantopusIcon? = null,
    /** What a screen reader says in place of [label]: which of several alike it is. */
    saidAs: String? = null,
) {
    val background =
        when (kind) {
            // A business decides in violet, as every main button in Business Mode.
            CareButtonKind.Filled -> actionAccent()
            CareButtonKind.Quiet -> PantopusColors.appSurfaceSunken
            CareButtonKind.Outlined, CareButtonKind.Destructive -> PantopusColors.appSurface
        }
    val color =
        when {
            kind == CareButtonKind.Filled && enabled -> PantopusColors.appTextInverse
            enabled && kind == CareButtonKind.Destructive -> PantopusColors.error
            enabled -> PantopusColors.appText
            else -> PantopusColors.appTextMuted
        }
    Row(
        modifier =
            modifier
                .clip(BUTTON_SHAPE)
                .background(if (enabled || kind != CareButtonKind.Filled) background else PantopusColors.appBorder)
                .then(
                    if (background == PantopusColors.appSurface) {
                        Modifier.border(1.dp, PantopusColors.appBorderStrong, BUTTON_SHAPE)
                    } else {
                        Modifier
                    },
                ).clickable(enabled = enabled && !busy, role = Role.Button, onClick = onClick)
                .heightIn(min = 50.dp)
                .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
    ) {
        if (busy) {
            CircularProgressIndicator(color = color, strokeWidth = 2.dp, modifier = Modifier.size(16.dp))
        } else if (icon != null) {
            PantopusIconImage(icon, null, size = 18.dp, strokeWidth = 2.2f, tint = color)
        }
        Text(
            label,
            fontSize = 16.sp,
            lineHeight = 21.sp,
            fontWeight = FontWeight.SemiBold,
            color = color,
            textAlign = TextAlign.Center,
            modifier = Modifier.saidAs(saidAs),
        )
    }
}

/**
 * Up to a few buttons side by side, sharing the width; one under another at the largest text sizes. With [wordy] labels a
 * third button goes under the first two, where its words still fit on a line.
 */
@Composable
fun CareButtons(
    buttons: List<@Composable (Modifier) -> Unit>,
    modifier: Modifier = Modifier,
    wordy: Boolean = false,
) {
    if (largestText) {
        Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            buttons.forEach { it(Modifier.fillMaxWidth()) }
        }
    } else if (wordy && buttons.size > 2) {
        Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            CareButtons(buttons.take(2))
            CareButtons(buttons.drop(2))
        }
    } else {
        Row(modifier = modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            buttons.forEach { it(Modifier.weight(1f)) }
        }
    }
}

/** Too long for a third of a phone's width, with the sign that shows while it sends. */
fun wordyLabels(labels: List<String>): Boolean = labels.any { it.length > WORDY_LABEL }

/** A page's own header: back, its name, one line under it, and one button that takes its own line when text is large. */
@Composable
fun CarePageHeader(
    title: String,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    backTag: String = "care.back",
    /** False: Back stands over the page by itself ([CareBackBar]), and these words scroll away under it. */
    withBack: Boolean = true,
    action: (@Composable (Modifier) -> Unit)? = null,
) {
    val large = largestText
    val beside = action != null && LocalDensity.current.fontScale <= HEADER_ONE_LINE_TEXT
    val words: @Composable (Modifier) -> Unit = { place ->
        Column(modifier = place) {
            Text(
                title,
                fontSize = 24.sp,
                lineHeight = 30.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.5).sp,
                color = PantopusColors.appText,
                modifier = Modifier.semantics { heading() },
            )
            subtitle?.let { Text(it, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary) }
        }
    }
    Column(modifier = modifier.fillMaxWidth().padding(vertical = 6.dp)) {
        if (withBack) {
            Row(
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 2.dp, end = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                CareBack(onBack, backTag)
                if (!large) words(Modifier.weight(1f))
                if (beside) action?.invoke(Modifier.padding(start = 8.dp))
            }
        }
        if (large) words(Modifier.padding(horizontal = 18.dp))
        if (!beside) {
            action?.invoke(
                if (large) {
                    Modifier.padding(horizontal = 16.dp, vertical = 8.dp).fillMaxWidth()
                } else {
                    Modifier.padding(horizontal = 16.dp, vertical = 4.dp)
                },
            )
        }
    }
}

@Composable
private fun CareBack(
    onBack: () -> Unit,
    tag: String,
) = Box(
    modifier =
        Modifier
            .size(48.dp)
            .clip(RoundedCornerShape(Radii.pill))
            .clickable(role = Role.Button, onClick = onBack)
            .testTag(tag),
    contentAlignment = Alignment.Center,
) {
    PantopusIconImage(PantopusIcon.ChevronLeft, "Back", size = 24.dp, tint = PantopusColors.appText)
}

/** At the largest text sizes: Back alone, over a page whose title scrolls away. */
@Composable
fun CareBackBar(
    onBack: () -> Unit,
    tag: String = "care.back",
) = Box(modifier = Modifier.fillMaxWidth().padding(start = 2.dp, top = 6.dp)) { CareBack(onBack, tag) }

/** The shape of [rows] rows while they are read the first time. */
@Composable
fun CareRowsPlaceholder(
    rows: Int,
    modifier: Modifier = Modifier,
) {
    CareCard(modifier.semantics(mergeDescendants = true) {}) {
        repeat(rows) { index ->
            if (index > 0) CareRowDivider()
            Row(
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 13.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(TILE_GAP),
            ) {
                Shimmer(width = TILE, height = TILE, cornerRadius = 11.dp)
                Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
                    Shimmer(width = if (index % 2 == 0) 130.dp else 150.dp, height = 14.dp)
                    Shimmer(width = if (index % 2 == 0) 170.dp else 190.dp, height = 12.dp)
                }
            }
        }
    }
}
