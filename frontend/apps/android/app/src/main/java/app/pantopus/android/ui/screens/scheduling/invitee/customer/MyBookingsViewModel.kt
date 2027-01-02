@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.scheduling.invitee.customer

import android.os.SystemClock
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.search.TypedWords
import app.pantopus.android.data.api.models.scheduling.BookingDto
import app.pantopus.android.data.api.models.scheduling.BookingMoneyDto
import app.pantopus.android.data.api.models.scheduling.MyWaitlistEntryDto
import app.pantopus.android.data.api.models.scheduling.SameProviderResponse
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.reviews.ReviewsRepository
import app.pantopus.android.data.scheduling.SchedulingFeatureFlags
import app.pantopus.android.data.scheduling.SchedulingRepository
import app.pantopus.android.ui.screens.scheduling._shared.ManageTokenStore
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingPillar
import app.pantopus.android.ui.screens.scheduling.bookings.initialsOf
import app.pantopus.android.ui.screens.scheduling.invitee.edge.formatDate
import app.pantopus.android.ui.screens.scheduling.invitee.edge.formatWhenRange
import app.pantopus.android.ui.screens.scheduling.invitee.edge.parseInstant
import app.pantopus.android.ui.screens.scheduling.invitee.edge.tzShortLabel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.net.HttpURLConnection.HTTP_CONFLICT
import java.net.HttpURLConnection.HTTP_FORBIDDEN
import java.net.HttpURLConnection.HTTP_NOT_FOUND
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
        network: NetworkMonitor? = null,
        private val auth: AuthRepository? = null,
    ) : ViewModel() {
        val online: StateFlow<Boolean> = network?.isOnline ?: MutableStateFlow(true)

        /** Times businesses suggested for bookings (`booking_new_time`), soonest booking first; none without the switch. */
        private val _newTimes = MutableStateFlow<List<NewTimeUi>>(emptyList())
        val newTimes: StateFlow<List<NewTimeUi>> = _newTimes.asStateFlow()

        /** The one whose new time was tapped elsewhere: it stands on top, the others below it, soonest first. */
        private var firstNewTime: String? = null

        /** The time each booking was answered for, until the list no longer has it: it isn't asked about twice. */
        private val answered = mutableMapOf<String, String>()
        private var changedAt = -REST_MS

        /** An answered card goes, and the next one takes its place under the finger. */
        fun justChanged(): Boolean = SystemClock.uptimeMillis() - changedAt < REST_MS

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

        private fun customerId(): String? = (auth?.state?.value as? AuthRepository.State.SignedIn)?.user?.id?.takeIf { it.isNotBlank() }

        private var customer = customerId()
        private var accountVersion = 0

        private fun stillCurrent(version: Int): Boolean = version == accountVersion && customer == customerId()

        private var waitlistRead: Job? = null
        private var refreshAfterLeave = false
        private val _waitlist = MutableStateFlow(customer?.let { MyWaitlistState() })
        internal val waitlist = _waitlist.asStateFlow()

        init {
            if (auth != null) {
                viewModelScope.launch {
                    auth.state.collect {
                        val next = customerId()
                        if (next != customer) changeCustomer(next)
                    }
                }
            }
        }

        private fun changeCustomer(next: String?) {
            accountVersion++
            readJob?.cancel()
            answered.clear()
            firstNewTime = null
            bookedAgain = false
            opensToPay = false
            customer = next
            refreshAfterLeave = false
            waitlistRead?.cancel()
            _waitlist.value = next?.let { MyWaitlistState() }
            reviewsJob?.cancel()
            openJob?.cancel()
            reviewable = emptyMap()
            _openManage.value = null
            _toast.value = null
            _tab.value = MyBookingsTab.Upcoming
            _query.value = ""
            _newTimes.value = emptyList()
            all = null
            if (started) load()
        }

        fun start() {
            NewTimeFirst.take()?.let { firstNewTime = it }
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
            if (_tab.value == MyBookingsTab.Waiting) refreshWaitlist()
        }

        internal fun refreshWaitlist() {
            val owner = customer ?: return
            if (owner != customerId() || _tab.value != MyBookingsTab.Waiting) return
            // A resume or a pull during Leave may follow a join on another screen.
            if (_waitlist.value?.leaving == true) {
                refreshAfterLeave = true
                return
            }
            waitlistRead?.cancel()
            if (!online.value) {
                _waitlist.value = MyWaitlistState(needsRefresh = true)
                return
            }
            _waitlist.value = MyWaitlistState(loading = true)
            waitlistRead =
                viewModelScope.launch {
                    val result = repo.getMyWaitlist()
                    ensureActive()
                    if (owner != customerId() || owner != customer || _tab.value != MyBookingsTab.Waiting) return@launch
                    val rows = (result as? NetworkResult.Success)?.data?.waitlist
                    _waitlist.value =
                        when {
                            rows != null && rows.none { it.id.isBlank() } && rows.distinctBy { it.id }.size == rows.size ->
                                MyWaitlistState(rows = rows)
                            (result as? NetworkResult.Failure)?.error?.code == HTTP_FORBIDDEN ->
                                MyWaitlistState(message = "Waitlists are unavailable right now.", needsRefresh = true)
                            else -> MyWaitlistState(message = "Couldn't check your waitlist.", needsRefresh = true)
                        }
                }
        }

        internal fun reviewWaitlist(row: MyWaitlistEntryDto?) {
            val shown = _waitlist.value ?: return
            if (customer != customerId() || shown.leaving || _tab.value != MyBookingsTab.Waiting) return
            if (row != null && shown.rows.none { it === row }) return
            _waitlist.value = shown.copy(selected = row)
        }

        /** The only write. A missed reply or a missing row is never a receipt for this customer's request. */
        internal fun leaveWaitlist(row: MyWaitlistEntryDto) {
            val owner = customer ?: return
            val shown = _waitlist.value ?: return
            if (shown.selected !== row || shown.leaving || !online.value) return
            if (owner != customerId() || _tab.value != MyBookingsTab.Waiting) return
            if (row.desiredTo != null && parseInstant(row.desiredTo)?.isAfter(Instant.now()) != true) {
                _waitlist.value = MyWaitlistState(message = "This time window may have ended. Check again.", needsRefresh = true)
            } else {
                sendLeave(owner, shown, row)
            }
        }

        private fun sendLeave(
            owner: String,
            shown: MyWaitlistState,
            row: MyWaitlistEntryDto,
        ) {
            val sending = shown.copy(leaving = true)
            _waitlist.value = sending
            viewModelScope.launch {
                val result = repo.leaveMyWaitlist(row.id)
                if (owner != customerId() || _waitlist.value !== sending) return@launch
                if (refreshAfterLeave) {
                    refreshAfterLeave = false
                    _waitlist.value = MyWaitlistState()
                    refreshWaitlist()
                    return@launch
                }
                val receipt = (result as? NetworkResult.Success)?.data?.waitlist
                if (receipt?.id == row.id && receipt.status == "cancelled") {
                    _waitlist.value = MyWaitlistState(rows = shown.rows.filterNot { it.id == row.id }, message = "You left the waitlist.")
                } else {
                    val message =
                        when ((result as? NetworkResult.Failure)?.error?.code) {
                            HTTP_CONFLICT -> "This request changed. An opening notice may already be on its way."
                            HTTP_NOT_FOUND -> "That waitlist request isn't available."
                            else -> "We couldn't confirm whether you left. Check your waitlist again."
                        }
                    _waitlist.value = MyWaitlistState(message = message, needsRefresh = true)
                }
            }
        }

        private suspend fun fetch() {
            val version = accountVersion
            val r = repo.getMyBookings()
            currentCoroutineContext().ensureActive()
            if (!stillCurrent(version)) return
            when (r) {
                is NetworkResult.Success -> {
                    if (bookedAgain) {
                        bookedAgain = false
                        showIfNew(r.data.bookings)
                    }
                    all = r.data.bookings
                    showNewTimes(r.data.bookings)
                    rebuild()
                    readReviewable()
                }
                // What is on screen stays there when it can't be read again.
                is NetworkResult.Failure -> if (all == null) _state.value = MyBookingsUiState.Error("Couldn't load your bookings.")
            }
        }

        private fun showNewTimes(bookings: List<BookingDto>) {
            answered.entries.removeAll { (id, time) -> bookings.firstOrNull { it.id == id }?.newTime?.startAt != time }
            val sending = _newTimes.value.associate { it.bookingId to it.sending }
            val inOrder = bookings.sortedWith(compareBy<BookingDto>({ it.id != firstNewTime }, { parseInstant(it.startAt) ?: Instant.MAX }))
            val next =
                inOrder.mapNotNull { booking ->
                    val time = booking.newTime?.takeIf { it.startAt != answered[booking.id] } ?: return@mapNotNull null
                    NewTimeUi(booking.id, time, sending[booking.id])
                }
            if (next.map { it.bookingId to it.time.startAt } != _newTimes.value.map { it.bookingId to it.time.startAt }) {
                changedAt = SystemClock.uptimeMillis()
            }
            _newTimes.value = next
        }

        /** Yes or no to the time that was on the screen; the list, read again, says how the booking stands. */
        fun answerNewTime(
            shown: NewTimeUi,
            accept: Boolean,
        ) {
            val version = accountVersion
            if (!stillCurrent(version) || shown !in _newTimes.value) return
            if (justChanged() || _newTimes.value.any { it.sending != null }) return
            _newTimes.update { all -> all.map { if (it.bookingId == shown.bookingId) it.copy(sending = accept) else it } }
            viewModelScope.launch {
                // Once pressed it is sent, also when the page is left meanwhile.
                val result = withContext(NonCancellable) { repo.answerNewTime(shown.bookingId, shown.time.startAt, accept) }
                if (!stillCurrent(version)) return@launch
                val error = (result as? NetworkResult.Failure)?.error
                if (error == null) answered[shown.bookingId] = shown.time.startAt
                _toast.value = newTimeWords(error, "Changed to ${shown.time.line}".takeIf { accept } ?: "Your booking stays as it was")
                readJob?.cancelAndJoin()
                if (!stillCurrent(version)) return@launch
                fetch()
                if (!stillCurrent(version)) return@launch
                _newTimes.update { all -> all.map { it.copy(sending = null) }.filter { it.time.startAt != answered[it.bookingId] } }
                changedAt = SystemClock.uptimeMillis()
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

        private fun isCurrent(visit: SameProviderVisit): Boolean {
            val owner = customer ?: return false
            if (customerId() != owner || !online.value) return false
            val list = _state.value as? MyBookingsUiState.Loaded ?: return false
            return list.groups.any { group -> group.rows.any { (it.footer as? BookingRowFooter.BookAgain)?.visit == visit } }
        }

        /** Runs in the visible row's scope. A second tap or a late answer cannot open a different row or account. */
        internal suspend fun sameProvider(
            visit: SameProviderVisit,
            recheck: Boolean = false,
        ): NetworkResult<SameProviderResponse>? {
            if (!isCurrent(visit)) return null
            if (recheck) {
                if (openJob?.isActive == true || _openManage.value != null) return null
                openJob = currentCoroutineContext().job
            }
            try {
                val result = repo.sameProviderFor(visit.bookingId)
                currentCoroutineContext().ensureActive()
                return result.takeIf { isCurrent(visit) }
            } finally {
                if (recheck && openJob === currentCoroutineContext().job) openJob = null
            }
        }

        /** Book again, on Past: they are off to the booking page, and the read on their way back looks for what they booked. */
        fun bookingAgain() {
            // A read from before the tap can't be the one that finds it.
            readJob?.cancel()
            openJob?.cancel()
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
            if (tab == MyBookingsTab.Waiting && _waitlist.value == null) return
            _tab.value = tab
            if (tab == MyBookingsTab.Waiting) {
                refreshWaitlist()
            } else {
                waitlistRead?.cancel()
                if (_waitlist.value?.leaving == false) _waitlist.value = MyWaitlistState()
            }
            rebuild()
        }

        /** Opens with what this phone kept when it booked, or else asks: the booking may have been made on another. */
        fun onRowTap(
            bookingId: String,
            toPay: Boolean = false,
        ) {
            val version = accountVersion
            if (!stillCurrent(version) || openJob?.isActive == true) return
            opensToPay = toPay
            openJob =
                viewModelScope.launch {
                    val kept = runCatching { manageTokens.manageToken(bookingId).first() }.getOrNull()
                    ensureActive()
                    if (!stillCurrent(version)) return@launch
                    if (kept != null) {
                        _openManage.value = kept
                        return@launch
                    }
                    val result = repo.openMyBooking(bookingId)
                    ensureActive()
                    if (!stillCurrent(version)) return@launch
                    when (result) {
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
            if (bookings.isEmpty() && _tab.value != MyBookingsTab.Waiting) {
                _state.value = MyBookingsUiState.Empty
                return
            }
            val now = Instant.now()
            val zone = ZoneId.systemDefault()
            // Every word of the search is in the row: the service, the business or the day.
            val wanted = TypedWords(_query.value)
            if (!wanted.isEmpty) {
                val (upcoming, past) = bookings.partition { it.isUpcoming(now) }
                val found =
                    listOf(
                        "Upcoming" to upcoming.sortedBy { parseInstant(it.startAt) }.map { it.toRow(zone) },
                        "Past" to past.map { it.toRow(zone, true) },
                    )
                        .map { (name, rows) -> MyBookingGroup(name, rows.filter { wanted.foundIn(it.title, it.subtitle) }) }
                        .filter { it.rows.isNotEmpty() }
                _state.value = MyBookingsUiState.Loaded(_tab.value, found, searching = true)
                return
            }
            val (toPay, rest) = bookings.partition { it.money?.payFooter() != null }
            val (upcoming, past) = rest.partition { it.isUpcoming(now) }
            val groups =
                when (_tab.value) {
                    MyBookingsTab.Upcoming -> upcomingGroups(upcoming, now, zone)
                    MyBookingsTab.Waiting -> upcomingGroups(upcoming, now, zone).filter { it.attention }
                    MyBookingsTab.Past -> pastGroups(past, now, zone)
                }
            _state.value = MyBookingsUiState.Loaded(_tab.value, groups, toPay.map { it.toRow(zone) })
        }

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
            here: ZoneId,
            dimmed: Boolean = false,
        ): MyBookingRow {
            val pillar = pillarFor(ownerType)
            // By the clock it was booked with; where that isn't the phone's clock now, the row says whose.
            val zone = inviteeTimezone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: here
            val start = parseInstant(startAt)
            val elsewhere = start != null && zone.rules.getOffset(start) != here.rules.getOffset(start)
            val whenRange = formatWhenRange(startAt, endAt, zone)
            val date = formatDate(startAt, zone)
            val time =
                whenRange.substringAfter("· ", whenRange) +
                    if (start != null && elsewhere) " ${tzShortLabel(zone, start)}" else ""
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
                        ?: pageSlug?.takeIf { dimmed && it.isNotBlank() }?.let { BookingRowFooter.BookAgain(it, providerVisit(customer)) },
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
            const val REST_MS = 500L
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

/** What to say after an answer to a suggested time: [done], or why not; a lost answer isn't called a failure. */
internal fun newTimeWords(
    error: NetworkError?,
    done: String?,
): String? =
    when {
        error == null -> done
        (error.code ?: 0) in 400..499 -> error.message
        else -> "We couldn't tell if that went through. This is how it stands now."
    }
