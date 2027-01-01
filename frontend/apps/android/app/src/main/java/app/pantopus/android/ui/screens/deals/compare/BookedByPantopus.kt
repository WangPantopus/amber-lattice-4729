@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.compare

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.statusBars
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import app.pantopus.android.data.api.models.deals.AutomaticBookingDto
import app.pantopus.android.data.api.models.deals.BookingCancelDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.WhyThisOne
import app.pantopus.android.ui.screens.gigs.gigInstant
import app.pantopus.android.ui.theme.PantopusColors
import kotlinx.coroutines.delay
import java.time.Instant

/*
 * A helper whom Pantopus booked by itself (docs/product/deal-agent/21-hiring-hold-contract.md, sections 7 and 12), on Compare
 * bids and on the task. Every word is the server's, and it stands as long as the server sends it.
 */

/** The poster's: who, when, what is held, and the way out of it. */
@Composable
internal fun BookedForMe(
    booking: AutomaticBookingDto,
    /** `reopen_bidding`: today's sheet for it. Null while it can't be sent. */
    onCancel: ((action: String) -> Unit)?,
    /** Null while the offer that was booked isn't known. */
    onReceipt: (() -> Unit)?,
    /** Whether the server has it now. */
    onSeen: suspend () -> Boolean,
    onTime: () -> Unit,
    modifier: Modifier = Modifier,
) = DealGroup(modifier.testTag("booking.mine")) {
    DealCard("", null, tone = DealTone.Good, plain = true) {
        BookingWords(booking, if (booking.seen == false) onSeen else null)
    }
    // It is about the whole task, not about the button.
    booking.freeLine?.let { DealNote(it, Modifier.testTag("booking.free")) }
    booking.cancel?.let { CancelBooking(it, onCancel) }
    WhyThisOne(booking.why, Modifier.testTag("booking.why"))
    booking.receipt?.let { receipt ->
        onReceipt?.let { CareTextAction(receipt.label, it, Modifier.fillMaxWidth().testTag("booking.receipt")) }
        receipt.month?.let { DealNote("${it.line}: ${it.text}") }
    }
    ReadAgainAt(booking.times, onTime)
}

/** The helper's: that they are booked, when the address comes, and whether the poster has looked at it. */
@Composable
internal fun IAmBooked(
    booking: AutomaticBookingDto,
    onCancel: ((action: String) -> Unit)?,
    onTime: () -> Unit,
    modifier: Modifier = Modifier,
) = DealGroup(modifier.testTag("booking.theirs")) {
    DealCard("", null, tone = DealTone.Good, plain = true) { BookingWords(booking, null) }
    booking.seenLine?.let { DealNote(it, Modifier.testTag("booking.seenLine")) }
    booking.cancel?.let { CancelBooking(it, onCancel) }
    ReadAgainAt(booking.times, onTime)
}

@Composable
private fun BookingWords(
    booking: AutomaticBookingDto,
    /** Null where it is known, or isn't theirs to say. */
    onSeen: (suspend () -> Boolean)?,
) = Column(
    modifier = if (onSeen != null) Modifier.stoodOnTheScreen(onSeen) else Modifier,
    verticalArrangement = Arrangement.spacedBy(4.dp),
) {
    Text(
        booking.title,
        fontSize = 20.sp,
        lineHeight = 26.sp,
        fontWeight = FontWeight.Bold,
        color = PantopusColors.appText,
        modifier = Modifier.semantics { heading() }.testTag("booking.title"),
    )
    booking.line?.let {
        Text(it, fontSize = 16.sp, lineHeight = 22.sp, color = PantopusColors.appText, modifier = Modifier.testTag("booking.line"))
    }
}

@Composable
private fun CancelBooking(
    cancel: BookingCancelDto,
    onCancel: ((action: String) -> Unit)?,
) = DealGroup {
    CareButton(
        cancel.label,
        { onCancel?.invoke(cancel.action) },
        Modifier.fillMaxWidth().testTag("booking.cancel"),
        kind = CareButtonKind.Destructive,
        enabled = onCancel != null,
    )
    cancel.freeLine?.let { DealNote(it, Modifier.testTag("booking.cancel.free")) }
    cancel.lateLine?.let { DealCard(it, null, Modifier.testTag("booking.cancel.late"), tone = DealTone.Warn) }
}

/** The free time is over, the address is there, the work can begin: the page says something else from then on. */
@Composable
private fun ReadAgainAt(
    times: List<String>,
    onTime: () -> Unit,
) {
    val again by rememberUpdatedState(onTime)
    LaunchedEffect(times) {
        val next = times.mapNotNull { gigInstant(it)?.toEpochMilli() }.filter { it > Instant.now().toEpochMilli() }.minOrNull()
        if (next != null) {
            delay(next - Instant.now().toEpochMilli() + A_MOMENT)
            again()
        }
    }
}

/**
 * Reading it can begin the days after which silence charges a card, so it has to be more than a guess: all of it on the screen
 * for one whole second, or, where it is taller than the screen, the screen full of it; this page in front, unlocked, and no sheet
 * or question over it (each of those is a window of its own, and takes the focus). Said again for as long as it stands there, until
 * the server has it.
 */
@Composable
private fun Modifier.stoodOnTheScreen(onSeen: suspend () -> Boolean): Modifier {
    var place by remember { mutableStateOf<OnScreen?>(null) }
    val covering = LocalCovering.current
    val statusBar = WindowInsets.statusBars.getTop(LocalDensity.current).toFloat()
    val isWhole = covering?.isUp != true && place?.isWhole(statusBar, covering?.from ?: Float.MAX_VALUE) == true
    val state by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    val isInFront = state == Lifecycle.State.RESUMED && LocalWindowInfo.current.isWindowFocused
    val seen by rememberUpdatedState(onSeen)
    LaunchedEffect(isWhole, isInFront) {
        while (isWhole && isInFront) {
            delay(A_SECOND)
            if (seen()) break
            delay(UNTIL_AGAIN)
        }
    }
    return onGloballyPositioned { place = it.onScreen() }
}

/** What isn't cut off of it, in the window, and how large all of it is. */
private data class OnScreen(
    val shown: Rect,
    val size: IntSize,
    val screen: Int,
) {
    /** Without what lies under the clock at the top and under the page's own bar at the bottom. */
    fun isWhole(
        from: Float,
        to: Float,
    ): Boolean {
        val height = minOf(shown.bottom, to) - maxOf(shown.top, from)
        return shown.width >= size.width - 1 && (height >= size.height - 1 || height >= screen * FULL_OF_IT)
    }
}

private fun LayoutCoordinates.onScreen(): OnScreen? =
    if (isAttached && size.height > 0) OnScreen(boundsInWindow(), size, findRootCoordinates().size.height) else null

private const val A_SECOND = 1_000L
private const val UNTIL_AGAIN = 2_000L
private const val A_MOMENT = 1_500L

/** Of the window: the bars above and below the page take the rest. */
private const val FULL_OF_IT = 0.7f
