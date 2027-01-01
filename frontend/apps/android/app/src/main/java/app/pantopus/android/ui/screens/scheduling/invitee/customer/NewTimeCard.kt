@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.scheduling.invitee.customer

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.scheduling.BookingNewTimeDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareButtons
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareTile
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.screens.autopilot.DecisionFact
import app.pantopus.android.ui.screens.autopilot.FactRow
import app.pantopus.android.ui.screens.autopilot.WarningNote
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon

/** The booking whose new time was just tapped somewhere else, until the list of bookings opens. */
internal object NewTimeFirst {
    @Volatile var bookingId: String? = null

    fun take(): String? = bookingId.also { bookingId = null }
}

/** A time a business suggested for a booking (`booking_new_time`), with the answer being sent, if one is. */
data class NewTimeUi(
    val bookingId: String,
    val time: BookingNewTimeDto,
    /** True: the yes is on its way; false: the no. */
    val sending: Boolean? = null,
)

internal const val NEW_TIME_YES = "booking_new_time_yes"
internal const val NEW_TIME_NO = "booking_new_time_no"

/**
 * Another time for a booking, to take or not (docs/product/autopilot-v2/14-ordering-contract.md, section 9). A yes counts
 * only for the time that is here to read; doing nothing keeps the booking as it is.
 */
@Composable
internal fun NewTimeCard(
    ui: NewTimeUi,
    online: Boolean,
    onAnswer: (accept: Boolean) -> Unit,
    modifier: Modifier = Modifier,
) = CareCard(modifier.testTag("booking.newTime")) {
    val time = ui.time
    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(13.dp),
            modifier = Modifier.semantics(mergeDescendants = true) {},
        ) {
            if (!largestText) CareTile(PantopusIcon.CalendarClock, CareTone.Sky, size = 46.dp)
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(
                    time.title,
                    fontSize = 18.sp,
                    lineHeight = 24.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appText,
                    modifier = Modifier.semantics { heading() },
                )
                Text(time.line, fontSize = 16.sp, lineHeight = 22.sp, color = PantopusColors.appText)
            }
        }
        time.facts.forEach { FactRow(DecisionFact(PantopusIcon.Info, it)) }
        if (!online) WarningNote(DecisionFact(PantopusIcon.WifiOff, "You're offline. Nothing changes."))
        CareButtons(
            listOf(NEW_TIME_YES to true, NEW_TIME_NO to false).mapNotNull { (kind, accept) ->
                time.actions.firstOrNull { it.kind == kind }?.let { action ->
                    { place ->
                        CareButton(
                            if (ui.sending == accept) "Saving…" else action.label,
                            { onAnswer(accept) },
                            place.testTag(kind),
                            kind = if (accept) CareButtonKind.Filled else CareButtonKind.Quiet,
                            enabled = online && (ui.sending == null || ui.sending == accept),
                            busy = ui.sending == accept,
                        )
                    }
                }
            },
        )
        time.nothingLine?.let {
            Text(it, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary)
        }
    }
}
