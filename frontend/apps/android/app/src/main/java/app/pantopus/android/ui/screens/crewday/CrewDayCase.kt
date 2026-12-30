package app.pantopus.android.ui.screens.crewday

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import app.pantopus.android.data.api.models.crewday.CrewDayCaseLineDto
import app.pantopus.android.data.api.models.crewday.CrewDayDamageDto
import app.pantopus.android.data.api.models.crewday.CrewDayOfferToSettleDto
import app.pantopus.android.data.api.models.crewday.CrewDayReturnDto
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

// A problem with a visit, as both sides read it. What each may do, and where the money stands, is the server's.

/** What the crew offered: when it would come back, what would be paid, or its side of it. */
@Composable
internal fun CrewDaySettleOffer(
    offer: CrewDayOfferToSettleDto,
    original: Int?,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        offer.visitText?.let { CrewDayIconLine(PantopusIcon.CalendarDays, it, style = semibold, color = PantopusColors.appText) }
        val total = offer.totalCents
        if (offer.kind == LOWER_PRICE && total != null) {
            CrewDayRows(
                listOfNotNull(
                    original?.let { CrewDayRowText("First agreed", crewDollars(it)) },
                    original?.let { it - total - (offer.backCents ?: 0) }?.takeIf { it > 0 }?.let {
                        CrewDayRowText("Given back before", crewDollars(-it))
                    },
                    offer.backCents?.let { CrewDayRowText("Taken off", crewDollars(-it)) },
                    CrewDayRowText("New total, tax included", crewDollars(total), strong = true),
                    offer.youKeepCents?.let { CrewDayRowText("You keep", crewDollars(it)) },
                ),
                lined = true,
            )
        }
        offer.note?.takeIf(String::isNotBlank)?.let {
            Text("“$it”", style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
        }
        CrewDayPhotos(offer.photos, "Photo from the crew")
        if (offer.isOpen) {
            offer.answerByText?.let { CrewDayIconLine(PantopusIcon.Clock, it, style = smallBold, color = PantopusColors.appText) }
        }
    }
}

internal const val LOWER_PRICE = "lower_price"

@Composable
internal fun CrewDayComingBack(visit: CrewDayReturnDto) {
    CrewDayStateCard(
        if (visit.status == "reported") "good" else "info",
        if (visit.status == "reported") "The return visit is done" else "The crew is coming back",
        listOfNotNull(visit.visitText, visit.note).joinToString(". "),
    ) {
        CrewDayPhotos(visit.photos, "Photo of the return visit")
    }
}

/** What happened, oldest first; it stays readable once it is settled. */
@Composable
internal fun CrewDayHistory(lines: List<CrewDayCaseLineDto>) {
    if (lines.isEmpty()) return
    CrewDayCard(title = "What happened", modifier = Modifier.testTag("crewDay.case.history")) {
        lines.forEach { line ->
            Column(modifier = Modifier.semantics(mergeDescendants = true) {}) {
                Text(line.text, style = PantopusTextStyle.small, color = PantopusColors.appText)
                CrewDayQuiet(line.atText)
            }
        }
    }
}

/** "This isn't right": once each, after support has decided. */
@Composable
internal fun CrewDayAppealSheet(
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
    onSend: (String) -> Unit,
) {
    var note by rememberSaveable { mutableStateOf("") }
    CrewDaySheet(
        "Ask for another look?",
        onClose,
        "crewDay.appeal",
        subhead = "Someone else at Pantopus support reads everything again. You can ask once.",
        foot = {
            CrewDayProblem(problem)
            CrewDayButton(
                "Ask for another look",
                { onSend(note) },
                Modifier.testTag("crewDay.appeal.send"),
                busy = working,
                enabled = note.isNotBlank(),
            )
        },
    ) {
        CrewDayField("What isn't right?", note, { note = it }, lines = 4, max = 1000, testTag = "crewDay.appeal.note")
    }
}

/** What the crew found before it began; both sides read the same. */
@Composable
internal fun CrewDayDamageNoted(damage: CrewDayDamageDto?) {
    if (damage == null) return
    CrewDayCard(title = "Damage that was already here", modifier = Modifier.testTag("crewDay.damage.card")) {
        Text(damage.note, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
        CrewDayPhotos(damage.photos, "Photo of the damage")
        CrewDayQuiet("The crew noted it before going on.")
    }
}
