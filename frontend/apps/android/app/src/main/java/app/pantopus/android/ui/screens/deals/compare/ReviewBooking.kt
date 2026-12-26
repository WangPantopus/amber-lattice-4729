package app.pantopus.android.ui.screens.deals.compare

import androidx.compose.runtime.Composable
import app.pantopus.android.data.api.models.deals.ComparedBidDto
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.theme.PantopusIcon

private const val PAY = "pay"

/**
 * What "Review $85 booking" shows before the payment step the app has: whose bid it is, when, what it covers and the whole
 * price. The card's own sheet names none of these. Nothing is booked or paid here.
 */
@Composable
internal fun ReviewBookingSheet(
    bid: ComparedBidDto,
    online: Boolean,
    onPay: () -> Unit,
    onClose: () -> Unit,
) = DecisionSheet(
    ui =
        DecisionUi(
            icon = PantopusIcon.ClipboardList,
            tone = CareTone.Sky,
            title = "Book ${bid.person.name}",
            subtitle = bid.person.ratingLine,
            primary = DecisionButton("Continue to payment", PAY, enabled = online),
            quiet = listOf(DecisionButton("Not now", "close")),
            smallPrint = if (online) "Nothing is booked yet." else DealWords.OFFLINE,
        ),
    onButton = { if (it.key == PAY) onPay() else onClose() },
    onClose = onClose,
    picture = {
        DealGroup {
            DealRowsCard(
                rows =
                    listOfNotNull<@Composable () -> Unit>(
                        bid.timeLine?.let { line -> { DealRow("When", line) } },
                        bid.feeLine?.let { fee -> { DealRow(fee.label, fee.value, strong = true) } },
                    ),
            )
            // The row above says the time already.
            bid.scopeLine?.removePrefix("${bid.timeLine?.substringAfterLast(" · ")} · ")?.let { DealNote(it) }
        }
    },
)
