@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.scheduling.invitee.customer

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.scheduling.BookingDto
import app.pantopus.android.data.api.models.scheduling.BookingMoneyDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.reviews.ReviewsRepository
import app.pantopus.android.data.scheduling.SchedulingFeatureFlags
import app.pantopus.android.data.scheduling.SchedulingRepository
import app.pantopus.android.ui.screens.scheduling._shared.ManageTokenStore
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingPillar
import app.pantopus.android.ui.screens.scheduling.bookings.initialsOf
import app.pantopus.android.ui.screens.scheduling.invitee.edge.formatDate
import app.pantopus.android.ui.screens.scheduling.invitee.edge.formatWhenRange
import app.pantopus.android.ui.screens.scheduling.invitee.edge.parseInstant
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import javax.inject.Inject

/**
 * D11 — My bookings (booker-side). Lists every booking the signed-in user made
 * across all hosts via `GET /my-bookings` (authed, not owner-gated). What's to
 * pay is above both lists, wherever its visit is. Splits the rest into
 * Upcoming / Past, surfaces pending approvals under a "Needs attention" group,
 * and tints each row by the host's pillar. Tapping a row opens the manage
 * surface, with the `manageToken` persisted at booking time ([ManageTokenStore])
 * or, for a booking made elsewhere, the one the server answers.
 */
@HiltViewModel
class MyBookingsViewModel
    @Inject
    constructor(
        private val repo: SchedulingRepository,
        private val manageTokens: ManageTokenStore,
        private val flags: SchedulingFeatureFlags = SchedulingFeatureFlags(),
        /** Which finished visits can be reviewed now; without it none is offered. */
        private val reviews: ReviewsRepository? = null,
    ) : ViewModel() {
        private val _tab = MutableStateFlow(MyBookingsTab.Upcoming)
        val tab: StateFlow<MyBookingsTab> = _tab.asStateFlow()

        private val _state = MutableStateFlow<MyBookingsUiState>(MyBookingsUiState.Loading)
        val state: StateFlow<MyBookingsUiState> = _state.asStateFlow()

        /** One-shot: a manage token to open the manage surface for. */
        private val _openManage = MutableStateFlow<String?>(null)
        val openManage: StateFlow<String?> = _openManage.asStateFlow()

        private val _toast = MutableStateFlow<String?>(null)
        val toast: StateFlow<String?> = _toast.asStateFlow()

        /** Null until they were read, which isn't having none. */
        private var all: List<BookingDto>? = null
        private var started = false
        private var readJob: Job? = null
        private var reviewsJob: Job? = null

        /** What can be reviewed, by booking; filled in behind the list. */
        private var reviewable: Map<String, BookingReview> = emptyMap()

        private val _query = MutableStateFlow("")

        /** What the search field holds; blank lists the tabs as they are. */
        val query: StateFlow<String> = _query.asStateFlow()
        private var openJob: Job? = null

        /** Book again was tapped: the next read is the one that may find the booking it made. */
        private var bookedAgain = false

        /** The booking that is opening was opened by its Pay button: said by the tap that opened it, not a later one. */
        var opensToPay = false
            private set

        fun start() {
            if (started) {
                refresh()
            } else {
                started = true
                load()
            }
        }

        fun load() {
            _state.value = MyBookingsUiState.Loading
            refresh()
        }

        /** Reads them; an earlier read still on its way can't put what it says over this one's. */
        fun refresh() {
            readJob?.cancel()
            readJob = viewModelScope.launch { fetch() }
        }

        private suspend fun fetch() {
            when (val r = repo.getMyBookings()) {
                is NetworkResult.Success -> {
                    if (bookedAgain) {
                        bookedAgain = false
                        showIfNew(r.data.bookings)
                    }
                    all = r.data.bookings
                    rebuild()
                    readReviewable()
                }
                // What is on screen stays there when it can't be read again.
                is NetworkResult.Failure -> if (all == null) _state.value = MyBookingsUiState.Error("Couldn't load your bookings.")
            }
        }

        fun search(text: String) {
            _query.value = text
            rebuild()
        }

        /**
         * Asks, per business, which of the finished visits can still be reviewed (a review is taken for 60 days, and only
         * the server knows what was reviewed already). Behind the list: until it answers, or if it doesn't, nothing is offered.
         */
        fun readReviewable() {
            val repo = reviews ?: return
            val since = Instant.now().minus(REVIEW_DAYS, ChronoUnit.DAYS)
            val businesses =
                all
                    .orEmpty()
                    .filter { b ->
                        b.ownerType?.lowercase() == "business" && b.status?.lowercase() == STATUS_COMPLETED &&
                            parseInstant(b.endAt ?: b.startAt)?.isAfter(since) == true
                    }.mapNotNull { it.ownerId }
                    .distinct()
                    .take(REVIEW_BUSINESSES)
            reviewsJob?.cancel()
            if (businesses.isEmpty()) {
                reviewable = emptyMap()
                rebuild()
                return
            }
            reviewsJob =
                viewModelScope.launch {
                    // All at once: one after another, ten businesses took as long as ten answers.
                    val answers = businesses.map { id -> async { id to repo.eligible(id) } }.awaitAll()
                    val found = mutableMapOf<String, BookingReview>()
                    for ((id, answer) in answers) {
                        for (about in (answer as? NetworkResult.Success)?.data?.eligible.orEmpty()) {
                            (about.post?.get("booking_id") as? String)?.let { found[it] = BookingReview(id, about) }
                        }
                    }
                    reviewable = found
                    rebuild()
                }
        }

        /** Book again, on Past: they are off to the booking page, and the read on their way back looks for what they booked. */
        fun bookingAgain() {
            // A read from before the tap can't be the one that finds it.
            readJob?.cancel()
            bookedAgain = true
        }

        /** Someone who booked again from Past comes back to the booking they made. */
        private fun showIfNew(bookings: List<BookingDto>) {
            val known = all?.mapTo(mutableSetOf()) { it.id } ?: return
            val now = Instant.now()
            if (bookings.any { it.id !in known && it.isUpcoming(now) }) _tab.value = MyBookingsTab.Upcoming
        }

        fun selectTab(tab: MyBookingsTab) {
            if (tab == _tab.value) return
            _tab.value = tab
            rebuild()
        }

        /** Opens with what this phone kept when it booked, or else asks: the booking may have been made on another. */
        fun onRowTap(
            bookingId: String,
            toPay: Boolean = false,
        ) {
            if (openJob?.isActive == true) return
            opensToPay = toPay
            openJob =
                viewModelScope.launch {
                    val kept = runCatching { manageTokens.manageToken(bookingId).first() }.getOrNull()
                    if (kept != null) {
                        _openManage.value = kept
                        return@launch
                    }
                    when (val result = repo.openMyBooking(bookingId)) {
                        is NetworkResult.Success -> _openManage.value = result.data
                        is NetworkResult.Failure ->
                            _toast.value = if (result.error is NetworkError.NotFound) NOT_FOUND else result.error.message
                    }
                }
        }

        fun openManageConsumed() {
            _openManage.value = null
        }

        fun toastConsumed() {
            _toast.value = null
        }

        private fun rebuild() {
            val bookings = all ?: return
            if (bookings.isEmpty()) {
                _state.value = MyBookingsUiState.Empty
                return
            }
            val now = Instant.now()
            val zone = ZoneId.systemDefault()
            val wanted = _query.value.trim()
            if (wanted.isNotEmpty()) {
                val (upcoming, past) = bookings.partition { it.isUpcoming(now) }
                val found =
                    listOf(
                        "Upcoming" to upcoming.sortedBy { parseInstant(it.startAt) }.map { it.toRow(zone) },
                        "Past" to past.map { it.toRow(zone, true) },
                    )
                        .map { (name, rows) -> MyBookingGroup(name, rows.filter { it.matches(wanted) }) }
                        .filter { it.rows.isNotEmpty() }
                _state.value = MyBookingsUiState.Loaded(_tab.value, found, searching = true)
                return
            }
            val (toPay, rest) = bookings.partition { it.money?.payFooter() != null }
            val (upcoming, past) = rest.partition { it.isUpcoming(now) }
            val groups =
                when (_tab.value) {
                    MyBookingsTab.Upcoming -> upcomingGroups(upcoming, now, zone)
                    MyBookingsTab.Past -> pastGroups(past, now, zone)
                }
            _state.value = MyBookingsUiState.Loaded(_tab.value, groups, toPay.map { it.toRow(zone) })
        }

        /** Every word of the search is in the row: the service, the business or the day. */
        private fun MyBookingRow.matches(text: String): Boolean =
            text.split(' ').filter { it.isNotBlank() }.all { word -> listOf(title, subtitle).any { it.contains(word, ignoreCase = true) } }

        private fun upcomingGroups(
            bookings: List<BookingDto>,
            now: Instant,
            zone: ZoneId,
        ): List<MyBookingGroup> {
            val sorted = bookings.sortedBy { parseInstant(it.startAt) ?: Instant.MAX }
            val attention = sorted.filter { it.status?.lowercase() == STATUS_PENDING }
            val rest = sorted.filterNot { it.status?.lowercase() == STATUS_PENDING }
            val thisWeek = rest.filter { withinDays(it, now, THIS_WEEK_DAYS) }
            val nextWeek = rest.filter { withinDays(it, now, NEXT_WEEK_DAYS) && !withinDays(it, now, THIS_WEEK_DAYS) }
            val later = rest.filterNot { withinDays(it, now, NEXT_WEEK_DAYS) }
            return buildList {
                if (attention.isNotEmpty()) {
                    add(
                        MyBookingGroup("Needs attention", attention.map { it.toRow(zone, dimmed = false) }, attention = true),
                    )
                }
                if (thisWeek.isNotEmpty()) add(MyBookingGroup("This week", thisWeek.map { it.toRow(zone) }))
                if (nextWeek.isNotEmpty()) add(MyBookingGroup("Next week", nextWeek.map { it.toRow(zone) }))
                if (later.isNotEmpty()) add(MyBookingGroup("Later", later.map { it.toRow(zone) }))
            }
        }

        private fun pastGroups(
            bookings: List<BookingDto>,
            now: Instant,
            zone: ZoneId,
        ): List<MyBookingGroup> {
            val sorted = bookings.sortedByDescending { parseInstant(it.startAt) ?: Instant.MIN }
            val thisMonth = sorted.filter { withinDaysPast(it, now, THIS_MONTH_DAYS) }
            val earlier = sorted.filterNot { withinDaysPast(it, now, THIS_MONTH_DAYS) }
            return buildList {
                if (thisMonth.isNotEmpty()) add(MyBookingGroup("This month", thisMonth.map { it.toRow(zone, dimmed = true) }))
                if (earlier.isNotEmpty()) add(MyBookingGroup("Earlier", earlier.map { it.toRow(zone, dimmed = true) }))
            }
        }

        private fun BookingDto.isUpcoming(now: Instant): Boolean {
            if (status?.lowercase() in TERMINAL_STATUSES) return false
            val start = parseInstant(startAt) ?: return false
            return !start.isBefore(now)
        }

        private fun withinDays(
            b: BookingDto,
            now: Instant,
            days: Long,
        ): Boolean {
            val start = parseInstant(b.startAt) ?: return false
            return ChronoUnit.DAYS.between(now, start) in 0..days
        }

        private fun withinDaysPast(
            b: BookingDto,
            now: Instant,
            days: Long,
        ): Boolean {
            val start = parseInstant(b.startAt) ?: return false
            return ChronoUnit.DAYS.between(start, now) in 0..days
        }

        private fun BookingDto.toRow(
            zone: ZoneId,
            dimmed: Boolean = false,
        ): MyBookingRow {
            val pillar = pillarFor(ownerType)
            val whenRange = formatWhenRange(startAt, endAt, zone)
            val date = formatDate(startAt, zone)
            val time = whenRange.substringAfter("· ", whenRange)
            val service = serviceName?.takeIf { it.isNotBlank() }
            val business = withName?.takeIf { it.isNotBlank() }
            return MyBookingRow(
                id = id,
                // Only a business's row names what it is and who it's with (Wave C); the others lead with the date
                // and carry the host pillar + status.
                title = service ?: business ?: date ?: "Booking",
                subtitle =
                    if (service == null && business == null) {
                        time
                    } else {
                        val day = listOfNotNull(date, time).filter { it.isNotBlank() }.joinToString(" · ")
                        listOfNotNull(business.takeIf { service != null }, day).joinToString("\n")
                    },
                pillar = pillar,
                pill = pillFor(status),
                // Lean payload omits the host name; the avatar mirrors iOS by
                // deriving initials from the booker's own name (falling back to "·").
                initials = initialsOf(business ?: inviteeName),
                dimmed = dimmed,
                manageable = status?.lowercase() !in TERMINAL_STATUSES,
                // Design FramePast: past rows carry a "Book again" link to the booking
                // page, which /my-bookings names only while the page is live.
                footer =
                    money?.payFooter()
                        ?: pageSlug?.takeIf { dimmed && it.isNotBlank() }?.let { BookingRowFooter.BookAgain(it) },
                review = reviewable[id],
            )
        }

        private fun BookingMoneyDto.payFooter(): BookingRowFooter.Pay? {
            // While paying to book isn't in the app, a booking left unpaid isn't paid for here either.
            val now = payNowText?.takeIf { it.isNotBlank() && flags.paidSchedulingEnabled }
            val bill = payableBill
            if (now == null && bill == null) return null
            return BookingRowFooter.Pay(
                text = text?.takeIf { it.isNotBlank() } ?: "To pay",
                label = listOfNotNull("Pay", now ?: balanceText).joinToString(" "),
                bill = bill.takeIf { now == null },
            )
        }

        private fun pillarFor(ownerType: String?): SchedulingPillar =
            when (ownerType?.lowercase()) {
                "business" -> SchedulingPillar.Business
                "home" -> SchedulingPillar.Home
                else -> SchedulingPillar.Personal
            }

        private fun pillFor(status: String?): BookingPillKind =
            when (status?.lowercase()) {
                STATUS_PENDING -> BookingPillKind.Pending
                "cancelled", "canceled" -> BookingPillKind.Cancelled
                "declined" -> BookingPillKind.Declined
                "no_show" -> BookingPillKind.NoShow
                "completed", "past" -> BookingPillKind.Past
                else -> BookingPillKind.Confirmed
            }

        private companion object {
            const val STATUS_PENDING = "pending"
            const val STATUS_COMPLETED = "completed"

            /** How long after a visit the server takes a review of it (`reviewable_jobs`). */
            const val REVIEW_DAYS = 60L

            /** Asked one business at a time, the most recent first. */
            const val REVIEW_BUSINESSES = 10
            const val NOT_FOUND = "We couldn't find that booking."
            const val THIS_WEEK_DAYS = 7L
            const val NEXT_WEEK_DAYS = 14L
            const val THIS_MONTH_DAYS = 31L
            val TERMINAL_STATUSES = setOf("cancelled", "canceled", "declined")
        }
    }
