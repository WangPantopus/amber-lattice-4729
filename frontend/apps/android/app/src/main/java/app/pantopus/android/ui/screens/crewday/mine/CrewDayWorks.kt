package app.pantopus.android.ui.screens.crewday.mine

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.crewday.CrewDayCompareOfferDto
import app.pantopus.android.data.api.models.crewday.CrewDayWorksBody
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.theme.Spacing

private const val LISTED = "listed"

/**
 * On a street where each home answers for itself: which offers work for this one, and which it likes best. It is free, books
 * nothing and can be taken back. The home confirms its visit later, on the crew's own day.
 */
@Composable
internal fun WorksForMe(
    offer: CrewDayCompareOfferDto,
    busy: String?,
    viewModel: CrewDayRequestViewModel,
    onOpenInvitation: (code: String) -> Unit,
) {
    offer.openDay?.let { day ->
        CrewDayButton("Check and reserve", { onOpenInvitation(day.code) }, Modifier.testTag("crewDays.offer.day.${offer.id}"))
    }
    val mine = offer.works?.takeIf { it.yes }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        if (offer.can.works) {
            CrewDayChoice(
                mine != null,
                { viewModel.sayWorks(offer.id, CrewDayWorksBody(on = mine == null)) },
                "Works for me",
                Modifier.testTag("crewDays.offer.works.${offer.id}"),
                detail = offer.bookingText,
                multiple = true,
                enabled = busy == null,
            )
            if (mine != null) {
                CrewDayChoice(
                    mine.first,
                    { viewModel.sayWorks(offer.id, CrewDayWorksBody(on = true, first = !mine.first)) },
                    "My first choice",
                    Modifier.testTag("crewDays.offer.first.${offer.id}"),
                    multiple = true,
                    enabled = busy == null,
                )
            }
        }
        mine?.priceCents?.takeIf { mine.priceState == LISTED }?.let { cents ->
            CrewDayRows(listOf(CrewDayRowText("Your price", listOfNotNull(mine.optionLabel, crewDollars(cents)).joinToString(", "))))
        }
        mine?.text?.let { CrewDayQuiet(it) }
    }
}
