package app.pantopus.android.ui.screens.scheduling.invitee.confirm

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.mailoffers.MailOffersRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import javax.inject.Inject

/**
 * The coupon on a booking that isn't paid yet. The booking keeps the time and the coupon, and leaving lets go of both
 * only by the server's name for that hold, which comes once, with the first answer. Starting to pay takes the name away:
 * only a card form closed with the server's "not paid" gives it back, never a decline or an unclear answer. The same
 * rules as on the iPhone.
 */
internal class UnpaidCoupon(private val offers: MailOffersRepository?) {
    private var deliveryId: String? = null
    private var version: String? = null
    private var tried: String? = null
    private var userId: String? = null
    private var paying = false
    private var checking = false

    /** Whether the server's "not paid" would give the name back. */
    val mayComeBack: Boolean get() = paying && tried != null

    /** [userId] asks for a booking, with the coupon of the offer [deliveryId]; null without one. */
    fun asked(
        deliveryId: String?,
        userId: String?,
    ) {
        forget()
        this.deliveryId = deliveryId
        this.userId = userId
    }

    /** The booking was made and waits to be paid for. [version]: the server's name for the hold, if it came. */
    fun booked(version: String?) {
        this.version = version?.takeIf { it.isNotBlank() }
    }

    /** The card form opens: from now on it may be paid. */
    fun startPaying() {
        tried = version
        version = null
        paying = true
    }

    /** The card form was closed, and the server is asked whether anything was paid. */
    fun check() {
        checking = true
    }

    /** The card form is gone. [notPaid]: they closed it, and the server says nothing was paid. */
    fun stopPaying(notPaid: Boolean) {
        version = tried.takeIf { notPaid }
        tried = null
        paying = false
        checking = false
    }

    /** It is paid, closed by the server, or somebody else's: nothing here is left to let go of. */
    fun forget() {
        deliveryId = null
        version = null
        tried = null
        userId = null
        paying = false
        checking = false
    }

    /**
     * They left it unpaid. Asked once; when that can't be, or the server's word about the closed card form is still missing,
     * they are told where the booking is. Nothing is said over an open card form.
     */
    fun letGo() {
        val offer = deliveryId.takeIf { !paying || checking }
        val name = version
        val whose = userId
        forget()
        if (offer == null || whose == null) return
        if (name == null) offers?.noteBookingHeld(whose) else offers?.releaseDetached(offer, name, whose)
    }
}

@HiltViewModel
class HeldBookingViewModel
    @Inject
    constructor(
        private val offers: MailOffersRepository,
        auth: AuthRepository,
    ) : ViewModel() {
        /** Only for the person whose booking it is. */
        val held =
            combine(offers.bookingHeld, auth.state) { whose, state ->
                whose != null && whose == (state as? AuthRepository.State.SignedIn)?.user?.id
            }.stateIn(viewModelScope, SharingStarted.Eagerly, false)

        fun seen() = offers.bookingHeldSeen()
    }

/** Over whatever is on screen: a booking that was left unpaid couldn't be let go, and My bookings has it. */
@Composable
fun HeldBookingHost(
    onMyBookings: () -> Unit,
    viewModel: HeldBookingViewModel = hiltViewModel(),
) {
    val held by viewModel.held.collectAsStateWithLifecycle()
    if (!held) return
    AlertDialog(
        onDismissRequest = viewModel::seen,
        title = { Text("Check your booking") },
        text = {
            Text("It may still hold your time and your coupon. You can see it, finish paying or cancel it in My bookings.")
        },
        confirmButton = {
            TextButton(
                onClick = {
                    viewModel.seen()
                    onMyBookings()
                },
                modifier = Modifier.testTag("heldBooking.open"),
            ) { Text("My bookings") }
        },
        dismissButton = {
            TextButton(onClick = viewModel::seen, modifier = Modifier.testTag("heldBooking.close")) { Text("Not now") }
        },
        modifier = Modifier.testTag("heldBooking"),
    )
}
