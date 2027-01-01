package app.pantopus.android.ui.screens.crewday.mine

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.crewday.CrewDayBesideDto
import app.pantopus.android.data.api.models.crewday.CrewDayBesideOfferDto
import app.pantopus.android.data.api.models.crewday.CrewDayBesideRowDto
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.semibold
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

/**
 * Two or three running offers side by side, above the offers themselves. Nothing is sorted, colored or called the best, and nothing
 * is chosen here: that stays with each offer below.
 */
@Composable
internal fun OffersBeside(beside: CrewDayBesideDto?) {
    if (beside == null || beside.offers.size < 2) return
    CrewDayCard(title = "Side by side", modifier = Modifier.testTag("crewDay.beside")) {
        if (beside.text.isNotBlank()) CrewDayQuiet(beside.text)
        BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
            // Columns where each offer has room for a sentence. Else its values stand under each other, each with its crew's name.
            val columns = LocalDensity.current.fontScale < LARGE_TEXT && maxWidth >= COLUMN * beside.offers.size
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                if (columns && beside.differs.isNotEmpty()) Names(beside.offers)
                beside.differs.forEach { row ->
                    HorizontalDivider(color = PantopusColors.appBorder)
                    Difference(row, beside.offers, columns)
                }
            }
        }
        if (beside.same.isNotEmpty()) {
            HorizontalDivider(color = PantopusColors.appBorder)
            Column(modifier = Modifier.testTag("crewDay.beside.same"), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                CrewDayHeading(if (beside.offers.size == 2) "The same in both" else "The same in all", style = smallBold)
                CrewDayRows(beside.same.map { CrewDayRowText(it.label, it.text) })
            }
        }
        beside.wordsText?.takeIf(String::isNotBlank)?.let { CrewDayQuiet(it) }
    }
}

/** Over the columns, for the eye: read aloud each value says its crew. */
@Composable
private fun Names(offers: List<CrewDayBesideOfferDto>) {
    Row(modifier = Modifier.fillMaxWidth().clearAndSetSemantics {}, horizontalArrangement = Arrangement.spacedBy(Spacing.s4)) {
        offers.forEach { Text(it.name, style = semibold, color = PantopusColors.appText, modifier = Modifier.weight(1f)) }
    }
}

@Composable
private fun Difference(
    row: CrewDayBesideRowDto,
    offers: List<CrewDayBesideOfferDto>,
    columns: Boolean,
) {
    val said =
        offers.map { offer ->
            val text = row.values.firstOrNull { it.offerId == offer.id }?.text ?: "Not said"
            // In a narrow column a time stays in one piece: "10 AM" never breaks in two.
            offer.name to text.replace(BEFORE_HALF_OF_DAY, "\u00A0")
        }
    Column(modifier = Modifier.testTag("crewDay.beside.${row.key}"), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        CrewDayHeading(row.label, style = smallBold)
        if (!columns) {
            CrewDayRows(said.map { (crew, text) -> CrewDayRowText(crew, text) })
            return@Column
        }
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Spacing.s4)) {
            said.forEach { (crew, text) ->
                Text(
                    text,
                    style = PantopusTextStyle.small,
                    color = PantopusColors.appText,
                    modifier = Modifier.weight(1f).clearAndSetSemantics { contentDescription = "$crew: $text" },
                )
            }
        }
    }
}

private val BEFORE_HALF_OF_DAY = Regex(" (?=[AP]M\\b)")
private val COLUMN = 180.dp
private const val LARGE_TEXT = 1.3f
