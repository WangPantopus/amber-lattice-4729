package app.pantopus.android.ui.screens.scheduling.bookings

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.ui.components.GhostButton

/** "Mark as done" on a visit that has started. */
internal class BookingDone(val isMarking: Boolean, val mark: () -> Unit)

@Composable
internal fun DoneButton(
    done: BookingDone,
    modifier: Modifier = Modifier,
) {
    GhostButton(
        title = "Mark as done",
        onClick = done.mark,
        isLoading = done.isMarking,
        modifier = modifier.testTag("bookingDetail.complete"),
    )
}
