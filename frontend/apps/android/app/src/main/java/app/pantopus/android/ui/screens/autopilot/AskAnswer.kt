package app.pantopus.android.ui.screens.autopilot

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareButtons
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareTile
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.theme.PantopusColors

/**
 * Ask Pantopus's one answer, as a card in the thread: the same facts and the same button as the decision's sheet, so the
 * person decides once.
 */
@Composable
fun AskAnswerCard(
    ui: DecisionUi,
    onButton: (DecisionButton) -> Unit,
    modifier: Modifier = Modifier,
) {
    CareCard(modifier.testTag("ask.answer")) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp), modifier = Modifier.semantics(mergeDescendants = true) {}) {
                if (!largestText) CareTile(ui.icon, ui.tone, size = 52.dp)
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        ui.title,
                        fontSize = 21.sp,
                        lineHeight = 27.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = (-0.4).sp,
                        color = PantopusColors.appText,
                    )
                    ui.subtitle?.let { Text(it, fontSize = 16.sp, lineHeight = 21.sp, color = PantopusColors.appTextSecondary) }
                }
            }
            ui.facts.forEach { FactRow(it) }
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                ui.primary?.let { button ->
                    CareButton(
                        button.label,
                        { onButton(button) },
                        Modifier.fillMaxWidth().testTag("ask.${button.key}"),
                        kind = CareButtonKind.Filled,
                        busy = button.busy,
                    )
                }
                ui.quiet.forEach { QuietChoice(it, onButton, Modifier.fillMaxWidth()) }
            }
        }
    }
}

/** "Looking for lunch near work…": what it is doing, in words. */
@Composable
fun AskLooking(
    words: String,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier.fillMaxWidth().semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }.testTag("ask.looking"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        CircularProgressIndicator(
            color = PantopusColors.magic,
            trackColor = PantopusColors.magicBg,
            strokeWidth = 2.5.dp,
            modifier = Modifier.size(18.dp),
        )
        Text(words, fontSize = 16.5.sp, lineHeight = 22.sp, color = PantopusColors.appTextSecondary)
    }
}

/** Nothing fits: it says so, with the nearest thing and why it doesn't, and never offers it as if it did. */
@Composable
fun AskNothingFits(
    title: String,
    words: String,
    buttons: List<DecisionButton>,
    onButton: (DecisionButton) -> Unit,
    modifier: Modifier = Modifier,
) {
    CareCard(modifier.testTag("ask.nothingFits")) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(title, fontSize = 19.sp, lineHeight = 25.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
                Text(words, fontSize = 15.5.sp, lineHeight = 22.sp, color = PantopusColors.appTextSecondary)
            }
            CareButtons(
                buttons.map { button -> { place -> CareButton(button.label, { onButton(button) }, place.testTag("ask.${button.key}")) } },
            )
        }
    }
}
