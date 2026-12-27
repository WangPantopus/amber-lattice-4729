@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.compare

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.ai.AICareConfirmDto
import app.pantopus.android.data.api.models.deals.BeforeBookingDto
import app.pantopus.android.data.api.models.deals.CompareBidsResponse
import app.pantopus.android.data.api.models.deals.DealCardDto
import app.pantopus.android.data.api.models.deals.EndedReservationDto
import app.pantopus.android.data.api.models.deals.HelperReservedDto
import app.pantopus.android.data.api.models.deals.ReservationDto
import app.pantopus.android.data.api.models.deals.ReservationReceiptDto
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealBadge
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.ResultCard
import app.pantopus.android.ui.screens.gigs.gigInstant
import app.pantopus.android.ui.screens.settings.rules.CareQuestion
import app.pantopus.android.ui.theme.PantopusColors
import java.time.Instant

/*
 * One helper that Pantopus reserved for a poster with "Handle everything" (docs/product/deal-agent/09-commitment-contract.md,
 * section 4; drawings 55, 56 and 81A): the card, what became of it, and its receipt. A person never reserves by hand.
 */

private const val PAYING = "paying"

/** The first name of whoever was reserved, also once their bid is gone: "I reserved Alex until 2:30 PM". */
internal fun CompareBidsResponse.nameFor(
    bidId: String?,
    title: String = "",
): String =
    bids.firstOrNull { it.id == bidId }?.person?.firstName
        ?: Regex("^I reserved (.+?) until ").find(title)?.groupValues?.get(1)
        ?: "Your helper"

/** What a permission to book waits for; nobody is booked, so it is never green. "Change hours" only while it waits for those. */
@Composable
internal fun BeforeBooking(
    before: BeforeBookingDto,
    onHours: (dealId: String) -> Unit,
) {
    if (before.line.isBlank()) return
    DealGroup {
        DealCard(before.line, null, Modifier.testTag("booking.before"), tone = DealTone.Info, live = true)
        before.changeHours?.let { change ->
            change.dealId?.let { id -> CareTextAction(change.label, { onHours(id) }, Modifier.testTag("booking.hours")) }
        }
    }
}

/** What Pantopus reserved (81A): paying books it, releasing it is free, and it says what happens when the time is up. */
@Composable
internal fun ReservedCard(
    reserved: ReservationDto,
    ui: CompareUi,
    page: CompareBidsResponse,
    free: Boolean,
    viewModel: CompareBidsViewModel,
) {
    var asks by rememberSaveable(reserved.bidId) { mutableStateOf(false) }
    val bid = page.bids.firstOrNull { it.id == reserved.bidId }
    val name = page.nameFor(reserved.bidId, reserved.title)
    ResultCard(
        // Until when stands out; the day and what it covers follow (81A).
        card =
            (bid?.card ?: DealCardDto(bid?.totalLine.orEmpty())).let { card ->
                card.copy(whenLine = reserved.title, completeLine = listOfNotNull(card.whenLine, card.completeLine).joinToString(" · "))
            },
        badge = reserved.badge,
        modifier = Modifier.testTag("compare.reserved"),
        who =
            bid?.let {
                {
                    BidPerson(it.person, large = true)
                    ByPantopus(it.byLine)
                }
            },
        lines = listOfNotNull(reserved.lead, reserved.line),
        action =
            reserved.pay?.let {
                DealAction(it.label, { viewModel.payReserved(reserved.bidId) }, enabled = free, tag = "compare.payReserved")
            },
    )
    DealGroup {
        if (reserved.state == PAYING) DealNote("You can cancel the payment there, too.")
        reserved.cancel?.let {
            CareTextAction(it.label, { asks = true }, Modifier.fillMaxWidth().testTag("compare.release"), enabled = free)
        }
        DealRows(reserved.rows)
        listOfNotNull(reserved.whatHappens, reserved.othersSee).forEach { DealCard(it.title, it.line) }
        ReceiptLink(reserved.bidId, name, ui)
    }
    if (!asks) return
    CareQuestion(
        AICareConfirmDto(
            "Release this reservation?",
            "$name is free again, and nothing is charged. You can still book them.",
            reserved.cancel?.label ?: "Release reservation",
            "Keep it",
        ),
        onYes = {
            asks = false
            viewModel.release(reserved.bidId)
        },
        onNo = { asks = false },
        destructive = true,
    )
}

/** What a reserved helper reads on their own offer (81B): amber and never green, because nobody is booked. */
@Composable
internal fun ReservedForMe(
    reserved: HelperReservedDto?,
    tag: String,
) {
    if (reserved == null || reserved.title.isBlank()) return
    DealCard(reserved.title, reserved.line, Modifier.testTag(tag), tone = DealTone.Warn)
    reserved.rows.forEach { DealRow(it.label, it.value) }
}

/** A reservation that is over (56A, 57B): an ordinary card in the server's words, also for whoever missed the notice. */
@Composable
internal fun EndedReservationCard(
    ended: EndedReservationDto?,
    tag: String,
    more: (@Composable ColumnScope.() -> Unit)? = null,
) {
    if (ended == null || ended.title.isBlank()) return
    DealCard(ended.title, ended.line, Modifier.testTag(tag), live = true, more = more)
}

/** Over the poster's comparison: the server's words, and before a server has them this page's own for whoever looks while it ends. */
@Composable
internal fun EndedOverBids(
    page: CompareBidsResponse,
    ui: CompareUi,
) {
    if (page.reservation != null) return
    val gone = ui.gone
    if (page.endedReservation != null) {
        EndedReservationCard(page.endedReservation, "compare.ended") {
            gone?.let { ReceiptLink(it.bidId, page.nameFor(it.bidId, it.title), ui) }
        }
    } else if (gone != null) {
        EndedReservation(gone, ui, page)
    }
}

/** For whoever looks while it ends: the card goes, and this says why. Nothing is said before the server has said it. */
@Composable
private fun EndedReservation(
    gone: ReservationDto,
    ui: CompareUi,
    page: CompareBidsResponse,
) {
    val receipt = ui.receipts[gone.bidId]?.takeIf { it.state == ReservationReceiptDto.ENDED } ?: return
    val name = page.nameFor(gone.bidId, gone.title)
    val ranOut = gigInstant(gone.until)?.let { it <= Instant.now() } == true
    val stands = page.bids.any { it.id == gone.bidId && it.review.enabled }
    DealCard(
        if (ranOut) "Your time for $name ran out" else "$name isn’t reserved any more",
        listOfNotNull("Nothing was charged.".takeIf { receipt.isUnpaid }, "Their offer is still open.".takeIf { stands })
            .joinToString(" ")
            .ifEmpty { null },
        Modifier.testTag("compare.ended"),
        live = true,
    ) { ReceiptLink(gone.bidId, name, ui) }
}

/** The way to the receipt, where there is one. */
@Composable
internal fun ReceiptLink(
    bidId: String?,
    name: String,
    ui: CompareUi,
) {
    var open by rememberSaveable(bidId) { mutableStateOf(false) }
    val receipt = ui.receipts[bidId] ?: return
    CareTextAction("See the receipt", { open = true }, Modifier.testTag("compare.receipt"))
    if (open) ReceiptSheet(name, receipt) { open = false }
}

/** What was reserved, when, and what became of the money (56B): the poster's alone, also once it is over. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ReceiptSheet(
    name: String,
    receipt: ReservationReceiptDto,
    onClose: () -> Unit,
) = ModalBottomSheet(
    onDismissRequest = onClose,
    sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    containerColor = PantopusColors.appBg,
) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 28.dp).testTag("compare.receiptSheet"),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        DealHeading("$name, reservation")
        DealBadge(receipt.badge)
        DealRows(receipt.rows)
        DealNote("Only you see this.")
        CareTextAction("Close", onClose, Modifier.fillMaxWidth().testTag("compare.receipt.close"))
    }
}
