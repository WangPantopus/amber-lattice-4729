package app.pantopus.android.ui.screens.place.taxappeal

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.place.PlaceMoneyCardChip
import app.pantopus.android.data.api.models.place.TaxAppealAction
import app.pantopus.android.data.api.models.place.TaxAppealCard
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.screens.place.components.PlaceChip
import app.pantopus.android.ui.screens.place.components.PlaceChipModel
import app.pantopus.android.ui.screens.place.detail.MoneyCheckRows
import app.pantopus.android.ui.screens.place.detail.PlaceDetailCard
import app.pantopus.android.ui.screens.place.detail.PlaceSourceNote
import app.pantopus.android.ui.screens.place.detail.chipTone
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * One card of Tax appeal, in the server's words and order. [busy] is the action being done; with [enabled] off its buttons
 * wait for the page being read. Parity: iOS TaxAppealCardView.
 */
@Composable
internal fun TaxAppealCardView(
    card: TaxAppealCard,
    busy: String?,
    enabled: Boolean,
    onAction: (TaxAppealAction) -> Unit,
    modifier: Modifier = Modifier,
) {
    PlaceDetailCard(modifier = modifier.testTag("taxAppeal.card.${card.id}")) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            CardTitle(card.title, card.chip)
            card.lead?.let { Words(it, 14.5.sp, 21.sp, PantopusColors.appTextStrong) }
            if (card.points.isNotEmpty()) MarkedLines(card.points) { "•" }
            if (card.rows.isNotEmpty()) MoneyCheckRows(card.rows)
            if (card.steps.isNotEmpty()) MarkedLines(card.steps) { "${it + 1}." }
            card.notes.forEach { Words(it, 13.sp, 18.sp, PantopusColors.appTextSecondary) }
        }
        card.source?.let { PlaceSourceNote(it) }
        val actions = card.actions.filter { it.isDrawn }
        if (actions.isNotEmpty()) CardActions(actions, busy, enabled, onAction)
    }
}

/** The title with its chip beside it, or under it where both don't fit on a line. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CardTitle(
    title: String,
    chip: PlaceMoneyCardChip?,
) {
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(
            title,
            fontSize = 16.5.sp,
            lineHeight = 22.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
            modifier = Modifier.align(Alignment.CenterVertically).semantics { heading() },
        )
        chip?.let {
            Row(modifier = Modifier.align(Alignment.CenterVertically)) { PlaceChip(PlaceChipModel(chipTone(it.tone), it.text)) }
        }
    }
}

@Composable
private fun Words(
    text: String,
    size: TextUnit,
    lineHeight: TextUnit,
    color: Color,
    modifier: Modifier = Modifier,
) = Text(text, fontSize = size, lineHeight = lineHeight, color = color, modifier = modifier)

/** Lines with a dot or a number each; TalkBack reads the mark with its line. */
@Composable
private fun MarkedLines(
    lines: List<String>,
    mark: (Int) -> String,
) {
    Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
        lines.forEachIndexed { index, line ->
            Row(
                modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                Text(
                    mark(index),
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appTextSecondary,
                    modifier = Modifier.widthIn(min = 18.dp),
                )
                Words(line, 14.sp, 20.sp, PantopusColors.appText, Modifier.weight(1f))
            }
        }
    }
}

/** The card's buttons: the main one across the card, the others side by side while they fit. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CardActions(
    actions: List<TaxAppealAction>,
    busy: String?,
    enabled: Boolean,
    onAction: (TaxAppealAction) -> Unit,
) {
    FlowRow(
        modifier = Modifier.fillMaxWidth().padding(top = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s5),
    ) {
        actions.forEach { action ->
            val label = if (busy == action.key) "Preparing…" else action.label
            // One download at a time; everything else stays open meanwhile.
            val ready = enabled && (busy == null || action.kind != "download")
            val tag = "taxAppeal.${action.id}"
            if (action.style == "primary") {
                PrimaryButton(
                    title = label,
                    onClick = { onAction(action) },
                    modifier = Modifier.padding(vertical = Spacing.s1).testTag(tag),
                    isEnabled = ready,
                )
            } else {
                PlainAction(action.kind, label, ready, Modifier.testTag(tag)) { onAction(action) }
            }
        }
    }
}

@Composable
private fun PlainAction(
    kind: String,
    label: String,
    enabled: Boolean,
    modifier: Modifier,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            modifier
                .clip(RoundedCornerShape(Radii.sm))
                .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                .heightIn(min = Spacing.s12)
                // Room between two that wrap at the largest text sizes; one line keeps its height.
                .padding(vertical = 6.dp)
                .alpha(if (enabled) 1f else WAITING),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val leading =
            when (kind) {
                "remind" -> PantopusIcon.CalendarPlus
                "download" -> PantopusIcon.Download
                else -> null
            }
        leading?.let { PantopusIconImage(it, null, size = 16.dp, strokeWidth = 2f, tint = PantopusColors.primary600) }
        Text(
            label,
            fontSize = 14.5.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.primary600,
            // A long name wraps beside its icon instead of pushing it out.
            modifier = Modifier.weight(1f, fill = false),
        )
        if (leading == null) {
            val icon = if (kind == "link") PantopusIcon.ExternalLink else PantopusIcon.ChevronRight
            PantopusIconImage(icon, null, size = 15.dp, strokeWidth = 2f, tint = PantopusColors.primary600)
        }
    }
}

private const val WAITING = 0.6f
