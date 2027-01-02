@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.scheduling.invitee.customer

import app.pantopus.android.data.api.models.reviews.ReviewableDto
import app.pantopus.android.data.api.models.scheduling.BookingDto
import app.pantopus.android.data.api.models.scheduling.MyWaitlistEntryDto
import app.pantopus.android.data.api.models.scheduling.SameProviderOption
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingPillar
import app.pantopus.android.ui.screens.scheduling.invitee.edge.parseInstant
import java.time.Duration
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** Waiting is only available to a signed-in customer. */
enum class MyBookingsTab {
    Upcoming,
    Waiting,
    Past,
}

internal data class MyWaitlistState(
    val rows: List<MyWaitlistEntryDto> = emptyList(),
    val selected: MyWaitlistEntryDto? = null,
    val loading: Boolean = false,
    val leaving: Boolean = false,
    val message: String? = null,
    val needsRefresh: Boolean = false,
)

/** The API returns instants. Include the date and zone at both ends for overnight or clock-change windows. */
internal fun MyWaitlistEntryDto.detail(): String {
    val clock = DateTimeFormatter.ofPattern("EEE, MMM d, yyyy · h:mm a z").withZone(ZoneId.systemDefault())

    fun label(value: String) = runCatching { clock.format(OffsetDateTime.parse(value)) }.getOrDefault("Time unavailable")

    return buildList {
        businessName?.takeIf { it.isNotBlank() }?.let { add(it) }
        provider?.let { choice ->
            val label = choice.name?.takeIf { it.isNotBlank() }?.let { "Only $it" } ?: "Chosen provider only"
            val minutes = choice.durationMin?.takeIf { it > 0 }
            add(if (minutes == null) label else "$label · $minutes min")
        }
        desiredFrom?.let { add("From " + label(it)) }
        desiredTo?.let { add("Finish by " + label(it)) }
        if (desiredFrom == null && desiredTo == null) add("Any time")
        if (serviceName.isNullOrBlank() || businessName.isNullOrBlank()) add("Joined " + label(createdAt))
    }.joinToString("\n")
}

internal fun MyWaitlistEntryDto.label(): String = serviceName?.takeIf { it.isNotBlank() } ?: "Service name unavailable"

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
    data class BookAgain(
        val slug: String,
        val visit: SameProviderVisit? = null,
    ) : BookingRowFooter

    /** The bill of what's left, or a booking left unpaid (Wave C): what it is in the server's words, and "Pay {amount}". */
    data class Pay(
        val text: String,
        val label: String,
        /** Null: what's paid is the booking itself. */
        val bill: String?,
    ) : BookingRowFooter
}

/** Only the facts needed to match the signed-in server answer to this version of the visible row. */
data class SameProviderVisit(
    val bookingId: String,
    val updatedAt: String,
    val eventId: String,
    val pageSlug: String,
    val minutes: Int,
) {
    internal fun matches(option: SameProviderOption): Boolean =
        option.bookingId == bookingId && option.updatedAt == updatedAt && option.pageSlug == pageSlug &&
            option.eventTypeId == eventId && option.hostId.isNotBlank() && option.hostName.isNotBlank() &&
            publicSlug.matches(option.serviceSlug)
}

private val publicSlug = Regex("[a-zA-Z0-9][a-zA-Z0-9-]{0,63}")
private val visitLengths = 5L..1440L

private fun BookingDto.visitMinutes(): Int? {
    val from = parseInstant(startAt) ?: return null
    val to = parseInstant(endAt) ?: return null
    val duration = Duration.between(from, to)
    return duration.toMinutes().takeIf { it in visitLengths && Duration.ofMinutes(it) == duration }?.toInt()
}

private fun BookingDto.choseHost(customer: String?): Boolean {
    if (customer == null || inviteeUserId != customer) return false
    if (ownerType != "business" || status != "cancelled" || createdVia != "public_link") return false
    if (paymentId != null || packageCreditId != null) return false
    val policy = policySnapshot.orEmpty()
    return policy["selected_host_only"] == true && (policy["price_cents"] as? Number)?.toDouble() == 0.0
}

/** A candidate for a read, never authority to book. The server checks ownership, policy, roster and active visits. */
internal fun BookingDto.providerVisit(customer: String?): SameProviderVisit? {
    if (!choseHost(customer)) return null
    val event = eventTypeId
    val version = updatedAt
    val page = pageSlug.orEmpty()
    if (event.isNullOrBlank() || version.isNullOrBlank() || !publicSlug.matches(page)) return null
    return visitMinutes()?.let { SameProviderVisit(id, version, event, page, it) }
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
