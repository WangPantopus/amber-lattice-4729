@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.scheduling.invitee.customer

import app.pantopus.android.data.api.models.reviews.ReviewableDto
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingPillar

/** The Upcoming / Past segment on D11. */
enum class MyBookingsTab {
    Upcoming,
    Past,
}

/** Status-pill kind for a booking row (mirrors the A09 status styling). */
enum class BookingPillKind {
    Confirmed,
    Pending,
    Past,
    Cancelled,
    Declined,
    NoShow,
    Balance,
    Approve,
}

/**
 * Optional footer affordance on a row (design frames: Past = "Book again",
 * Action-needed = "Pay {balance}" once the business has billed what's left).
 */
sealed interface BookingRowFooter {
    /** Past-row "Book again" link to the booking page [slug] (rotate-ccw + accent label). */
    data class BookAgain(val slug: String) : BookingRowFooter

    /** The bill of what's left, or a booking left unpaid (Wave C): what it is in the server's words, and "Pay {amount}". */
    data class Pay(
        val text: String,
        val label: String,
        /** Null: what's paid is the booking itself. */
        val bill: String?,
    ) : BookingRowFooter
}

/** One booking the signed-in user made, projected for the list row. */
data class MyBookingRow(
    val id: String,
    val title: String,
    val subtitle: String,
    val pillar: SchedulingPillar,
    val pill: BookingPillKind,
    val initials: String = "·",
    val dimmed: Boolean = false,
    val manageable: Boolean = true,
    val footer: BookingRowFooter? = null,
    /** The visit is done and the server takes a review of it: "Write a review". */
    val review: BookingReview? = null,
)

/** A finished visit this person can review now, as the server offered it. */
data class BookingReview(
    val businessId: String,
    val about: ReviewableDto,
)

/** A titled group of rows ("This week", "Needs attention", …). */
data class MyBookingGroup(
    val overline: String,
    val rows: List<MyBookingRow>,
    val attention: Boolean = false,
)

/** The four-state contract for D11. */
sealed interface MyBookingsUiState {
    data object Loading : MyBookingsUiState

    data object Empty : MyBookingsUiState

    data class Loaded(
        val tab: MyBookingsTab,
        val groups: List<MyBookingGroup>,
        /** A bill, or the booking itself, waits to be paid: above both tabs, wherever the visit is. */
        val toPay: List<MyBookingRow> = emptyList(),
        /** The groups are what a search found, in both tabs at once. */
        val searching: Boolean = false,
    ) : MyBookingsUiState

    data class Error(val message: String) : MyBookingsUiState
}
