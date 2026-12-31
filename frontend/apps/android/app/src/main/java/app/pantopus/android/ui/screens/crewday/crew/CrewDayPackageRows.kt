package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import app.pantopus.android.data.api.models.crewday.CrewDayPackagesDto
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayMoneyField
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusTextStyle

private val NUMBER = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done)

/** The two packages and what the crew does where neither fits, in place of its own kinds of homes. */
@Composable
internal fun CrewDayPackageRows(
    packs: CrewDayPacks,
    names: CrewDayPackagesDto?,
    onPacks: (CrewDayPacks) -> Unit,
) {
    CrewDayHeading("Packages", style = smallBold)
    packs.rows.forEach { row ->
        val label = names?.packages?.firstOrNull { it.pack == row.pack }?.label ?: row.label.ifBlank { row.pack }
        val tag = "crewDay.editor.package.${row.pack}"
        CrewDayFramed {
            CrewDayHeading(label, style = smallBold)
            CrewDayMoneyField(
                label = "Total, tax included",
                typed = row.price,
                onTyped = { onPacks(packs.with(row.copy(price = it))) },
                testTag = "$tag.price",
            )
            CrewDayField(
                label = "Minutes of work",
                value = row.minutes,
                onValue = { onPacks(packs.with(row.copy(minutes = it.filter(Char::isDigit)))) },
                max = 3,
                testTag = "$tag.minutes",
                keyboard = NUMBER,
            )
        }
    }
    CrewDayFramed {
        names?.other?.let {
            CrewDayHeading(it.label, style = smallBold)
            CrewDayQuiet(it.text)
        }
        CrewDayField(
            label = "Minutes to the next stop",
            value = packs.between,
            onValue = { onPacks(packs.copy(between = it.filter(Char::isDigit))) },
            max = 3,
            testTag = "crewDay.editor.package.between",
            keyboard = NUMBER,
        )
        names?.can.orEmpty().forEach { ask ->
            val on = ask.key in packs.can
            CrewDayChoice(
                on,
                { onPacks(packs.copy(can = if (on) packs.can - ask.key else packs.can + ask.key)) },
                ask.ask,
                Modifier.testTag("crewDay.editor.package.can.${ask.key}"),
                multiple = true,
                titleStyle = PantopusTextStyle.small,
            )
        }
        names?.coveredAsk?.let { ask ->
            CrewDayChoice(
                packs.covered,
                { onPacks(packs.copy(covered = !packs.covered)) },
                ask,
                Modifier.testTag("crewDay.editor.package.covered"),
                multiple = true,
                titleStyle = PantopusTextStyle.small,
            )
        }
    }
    names?.taxText?.let { CrewDayQuiet(it) }
}
