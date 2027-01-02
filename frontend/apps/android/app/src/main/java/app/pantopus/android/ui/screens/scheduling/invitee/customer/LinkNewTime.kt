@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.scheduling.invitee.customer

import android.os.SystemClock
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.scheduling.ManageBookingDetail
import app.pantopus.android.data.api.models.scheduling.PublicNewTimeResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The time to answer, if there is one, and what became of the last answer. */
internal data class LinkNewTimeUi(
    val card: NewTimeUi? = null,
    val words: String? = null,
)

/**
 * A time the business suggested, on a booking's own page, which needs only its link and not the account that booked. [onAnswer]
 * shows the booking the answer brought, if it brought one, and reads the page again; false: that couldn't be read.
 */
internal class LinkNewTime(
    private val scope: CoroutineScope,
    network: NetworkMonitor?,
    private val send: suspend (startAt: String, accept: Boolean) -> NetworkResult<PublicNewTimeResponse>,
    private val onAnswer: suspend (ManageBookingDetail?) -> Boolean,
) {
    val online: StateFlow<Boolean> = network?.isOnline ?: MutableStateFlow(true)

    private val _ui = MutableStateFlow(LinkNewTimeUi())
    val ui: StateFlow<LinkNewTimeUi> = _ui.asStateFlow()

    /** The time that was answered, until the booking no longer has it: it isn't asked about twice. */
    private var answered: String? = null
    private var changedAt = -REST_MS

    /** The booking as it was just read. */
    fun show(booking: ManageBookingDetail) {
        if (booking.newTime?.startAt != answered) answered = null
        val time = booking.newTime?.takeIf { it.startAt != answered }
        val before = _ui.value.card
        // Another time takes the place of the one under the finger.
        if (before != null && before.time.startAt != time?.startAt) changedAt = SystemClock.uptimeMillis()
        _ui.update { it.copy(card = time?.let { new -> NewTimeUi(booking.id, new, before?.sending) }) }
    }

    /** Yes or no to the time that was on the screen; the booking, read again, says how it stands. */
    fun answer(accept: Boolean) {
        val card = _ui.value.card ?: return
        if (card.sending != null || SystemClock.uptimeMillis() - changedAt < REST_MS) return
        _ui.value = LinkNewTimeUi(card.copy(sending = accept))
        scope.launch {
            // Once pressed it is sent, also when the page is left meanwhile.
            val result = withContext(NonCancellable) { send(card.time.startAt, accept) }
            val error = (result as? NetworkResult.Failure)?.error
            if (error == null) answered = card.time.startAt
            val words = newTimeWords(error, "Changed to ${card.time.line}".takeIf { accept } ?: "Your booking stays as it was")
            val isUnsure = error != null && (error.code ?: 0) !in CLIENT_ERRORS
            if (!isUnsure) _ui.update { it.copy(words = words) }
            val isRead = onAnswer((result as? NetworkResult.Success)?.data?.booking)
            changedAt = SystemClock.uptimeMillis()
            _ui.update { now ->
                LinkNewTimeUi(
                    card = now.card?.takeIf { it.time.startAt != answered }?.copy(sending = null),
                    words = if (isUnsure && !isRead) NOT_KNOWN else words,
                )
            }
        }
    }

    private companion object {
        const val REST_MS = 500L
        val CLIENT_ERRORS = 400..499
        const val NOT_KNOWN = "We couldn't tell if that went through. Check your connection and try again."
    }
}

/** On top of the page: for a booking made without an account, it is the only place to answer. */
@Composable
internal fun LinkNewTimeBlock(newTime: LinkNewTime) {
    val ui by newTime.ui.collectAsStateWithLifecycle()
    val online by newTime.online.collectAsStateWithLifecycle()
    ui.words?.let {
        Text(
            text = it,
            style = PantopusTextStyle.body,
            color = PantopusColors.appText,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("booking.newTime.words"),
        )
    }
    ui.card?.let { NewTimeCard(ui = it, online = online, onAnswer = newTime::answer) }
}
