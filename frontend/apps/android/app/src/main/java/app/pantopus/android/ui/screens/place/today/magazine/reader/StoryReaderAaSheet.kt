@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.place.today.magazine.reader

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.aroundyou.ReaderPaper
import app.pantopus.android.data.aroundyou.ReaderSettings
import app.pantopus.android.data.aroundyou.ReaderTextSize
import app.pantopus.android.ui.screens.place.today.magazine.EditorialSerif
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.ReaderPalette
import app.pantopus.android.ui.theme.Spacing

/**
 * Aa (`CONTRACT.md` §4): the reading paper (Light, Warm Sepia, Dark Ink) and the text size (S, M, L, XL), for stories
 * only, kept on this phone. The sheet itself wears the paper chosen, so a pick shows at once.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun StoryReaderAaSheet(
    settings: ReaderSettings,
    onPaper: (ReaderPaper) -> Unit,
    onSize: (ReaderTextSize) -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = paper
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = colors.surface,
        contentColor = colors.ink,
        modifier = Modifier.testTag("storyReader.aaSheet"),
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s5),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Text(
                text = "Text size and paper",
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                color = colors.ink,
                modifier = Modifier.semantics { heading() },
            )
            ReaderEyebrow(text = "Paper", color = colors.inkSecondary, modifier = Modifier.padding(top = Spacing.s1))
            Row(modifier = Modifier.fillMaxWidth().selectableGroup(), horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                ReaderPaper.entries.forEach { option ->
                    PaperOption(
                        option = option,
                        selected = option == settings.paper,
                        onClick = { onPaper(option) },
                        modifier = Modifier.weight(1f),
                    )
                }
            }
            ReaderEyebrow(text = "Size", color = colors.inkSecondary, modifier = Modifier.padding(top = Spacing.s1))
            Row(modifier = Modifier.fillMaxWidth().selectableGroup(), horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                ReaderTextSize.entries.forEach { option ->
                    SizeOption(
                        option = option,
                        selected = option == settings.size,
                        onClick = { onSize(option) },
                        modifier = Modifier.weight(1f),
                    )
                }
            }
            Text(
                text = "Applies to stories only, and stays on this phone.",
                fontSize = 13.sp,
                color = colors.inkMuted,
                modifier = Modifier.padding(top = Spacing.s1),
            )
            Spacer(Modifier.height(Spacing.s5))
        }
    }
}

@Composable
private fun PaperOption(
    option: ReaderPaper,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier,
) {
    val colors = paper
    val sample = ReaderPalette.of(option.key)
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier =
            modifier
                .heightIn(min = 72.dp)
                .clip(shape)
                .background(sample.surface)
                .border(if (selected) 2.dp else 1.dp, if (selected) colors.primaryBright else colors.border, shape)
                .selectable(selected = selected, role = Role.RadioButton, onClick = onClick)
                .clearAndSetSemantics {
                    contentDescription = "${option.label} paper"
                    this.selected = selected
                }
                .padding(vertical = Spacing.s3, horizontal = Spacing.s2)
                .testTag("storyReader.paper_${option.key}"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(text = "Aa", fontFamily = EditorialSerif, fontSize = 22.sp, fontWeight = FontWeight.Medium, color = sample.ink)
        Text(text = option.label, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = sample.inkSecondary, maxLines = 1)
    }
}

@Composable
private fun SizeOption(
    option: ReaderTextSize,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier,
) {
    val colors = paper
    val shape = RoundedCornerShape(Radii.lg)
    Box(
        modifier =
            modifier
                .heightIn(min = 52.dp)
                .clip(shape)
                .background(if (selected) colors.primaryTint else colors.surface)
                .border(if (selected) 2.dp else 1.dp, if (selected) colors.primaryBright else colors.border, shape)
                .selectable(selected = selected, role = Role.RadioButton, onClick = onClick)
                .clearAndSetSemantics {
                    contentDescription = "${option.spoken} text"
                    this.selected = selected
                }
                .testTag("storyReader.size_${option.key}"),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = option.label,
            fontSize = (option.bodySp - 1).sp,
            fontWeight = FontWeight.SemiBold,
            color = if (selected) colors.primary else colors.inkStrong,
        )
    }
}
