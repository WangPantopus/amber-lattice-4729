@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.screens.autopilot

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareButtons
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareSectionTitle
import app.pantopus.android.ui.components.CareTile
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon

/** One card with one thing to say and up to two ways on. */
data class IdeaUi(
    val icon: PantopusIcon,
    val tone: CareTone,
    val title: String,
    /** Each its own line. */
    val lines: List<String>,
    val primary: DecisionButton? = null,
    val second: DecisionButton? = null,
    /** Two outlined-and-filled buttons one under another, where the words are too long to stand side by side. */
    val stacked: Boolean = false,
    /** What is known of it, with where that comes from: "Open until 3 PM". */
    val known: KnownFacts = KnownFacts(),
    /** What a tap on its words opens. */
    val onOpen: (() -> Unit)? = null,
)

/**
 * "Right now": a timely idea at home, or the one pick that leads Around you (07-ui-design-spec.md, section 4). It never
 * stands under "Needs you", because it doesn't need them.
 */
@Composable
fun IdeaSection(
    ui: IdeaUi,
    onButton: (DecisionButton) -> Unit,
    modifier: Modifier = Modifier,
    heading: String? = "Right now",
    /** Between the words and the buttons: looking for the next one, or why that didn't work. */
    status: (@Composable () -> Unit)? = null,
) {
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        heading?.let { CareSectionTitle(it) }
        CareCard(Modifier.testTag("idea.card")) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(13.dp),
                    modifier = Modifier.opens(ui.onOpen).semantics(mergeDescendants = true) {},
                ) {
                    if (!largestText) CareTile(ui.icon, ui.tone, size = 46.dp)
                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            ui.title,
                            fontSize = 20.sp,
                            lineHeight = 25.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = (-0.3).sp,
                            color = PantopusColors.appText,
                            modifier = Modifier.testTag("idea.title"),
                        )
                        ui.lines.forEach { Text(it, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appTextSecondary) }
                        KnownFactsLines(ui.known)
                    }
                }
                status?.invoke()
                IdeaButtons(ui, onButton)
            }
        }
    }
}

@Composable
private fun IdeaButtons(
    ui: IdeaUi,
    onButton: (DecisionButton) -> Unit,
) {
    val first: (@Composable (Modifier) -> Unit)? =
        ui.primary?.let { button ->
            { place ->
                CareButton(
                    button.label,
                    { onButton(button) },
                    place.testTag("idea.${button.key}"),
                    CareButtonKind.Filled,
                    enabled = button.enabled,
                    busy = button.busy,
                )
            }
        }
    val second: (@Composable (Modifier) -> Unit)? =
        ui.second?.let { button ->
            { place ->
                val kind = if (ui.stacked) CareButtonKind.Outlined else CareButtonKind.Quiet
                CareButton(button.label, { onButton(button) }, place.testTag("idea.${button.key}"), kind, enabled = button.enabled)
            }
        }
    val buttons = listOfNotNull(first, second)
    if (buttons.isEmpty()) return
    if (ui.stacked) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { buttons.forEach { it(Modifier.fillMaxWidth()) } }
    } else {
        CareButtons(buttons)
    }
}
