@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.scheduling.bookings

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.scheduling.BookingDto
import app.pantopus.android.data.api.models.scheduling.GetBookingsResponse
import app.pantopus.android.data.api.models.scheduling.ReviewedBooking
import app.pantopus.android.data.api.models.scheduling.reviewed
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.businesses.BusinessTeamRepository
import app.pantopus.android.data.businesses.BusinessWaitingRepository
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.data.scheduling.SchedulingOwner
import app.pantopus.android.data.scheduling.SchedulingRepository
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingPillar
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
import app.pantopus.android.ui.screens.scheduling.bookings.moveday.AskedNewTimeWords
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.TimeSource

/**
 * E1 Bookings inbox. One owner-polymorphic lifecycle inbox: the scope pills
 * (All / Personal / Home / Business) re-resolve the owner via
 * [HomesRepository]/[AuthRepository]; the segment maps 1:1 to the backend
 * `?status=` filter (upcoming|pending|past|cancelled). "All" unions every
 * resolved owner. Event-type names are resolved from `GET /event-types` (the
 * list endpoint omits them). Quick approve/decline takes a pending row off at
 * once, and the list is read again when the server answers.
 */
@HiltViewModel
class BookingsInboxViewModel
    @Inject
    constructor(
        private val repo: SchedulingRepository,
        private val homes: HomesRepository,
        private val auth: AuthRepository,
        private val ownerRelay: BookingsOwnerRelay,
        savedStateHandle: SavedStateHandle = SavedStateHandle(),
        private val team: BusinessTeamRepository? = null,
        private val waiting: BusinessWaitingRepository? = null,
    ) : ViewModel() {
        /** The one business whose bookings these are, from its side menu; null is everyone's the person runs. */
        private val business: SchedulingOwner.Business? =
            SchedulingOwner.fromRoute(
                savedStateHandle[SchedulingRoutes.ARG_OWNER_KIND],
                savedStateHandle[SchedulingRoutes.ARG_OWNER_ID],
            ) as? SchedulingOwner.Business

        /** The search with filters looks through everyone's, so one business's bookings don't offer it. */
        val hasFilters: Boolean get() = business == null

        /** The person's own day at that business, for everybody on its team; null over everyone's bookings. */
        val myDayRoute: String? = business?.let { SchedulingRoutes.myDay(it.businessUserId) }

        /** The businesses whose bookings the person may approve and decline, by id: the server refuses anyone else. */
        private val runsBookings = mutableMapOf<String, Boolean>()

        /**
         * "Share booking link" opens the page's editor, which the server keeps to who runs the bookings: one business's
         * list offers it once the person's access was asked for, unless the answer was that they don't. A read that
         * fails leaves it shown, and the page decides. A person's own lists always offer it.
         */
        private val _mayShare = MutableStateFlow(business == null)
        val mayShare: StateFlow<Boolean> = _mayShare.asStateFlow()

        private val _moveDayRoute = MutableStateFlow<String?>(null)

        /** "Move a day's visits" in one business's list, once it is known that the person runs its bookings. */
        val moveDayRoute: StateFlow<String?> = _moveDayRoute.asStateFlow()

        private val _lineBusiness = MutableStateFlow<String?>(null)

        /** The one business of this list, once it is known that the person runs its bookings: its walk-in line can be offered. */
        val lineBusiness: StateFlow<String?> = _lineBusiness.asStateFlow()

        private val _scope = MutableStateFlow(if (business == null) ScopeId.All else ScopeId.Business)
        val scope: StateFlow<ScopeId> = _scope.asStateFlow()

        /** From "1 booking request" on Business Mode's Home: the requests first. */
        private val _segment =
            MutableStateFlow(
                if (savedStateHandle.get<String>(SchedulingRoutes.ARG_WAITING) != null) BookingSegment.Pending else BookingSegment.Upcoming,
            )
        val segment: StateFlow<BookingSegment> = _segment.asStateFlow()

        private val _scopes = MutableStateFlow<List<ScopeChip>>(emptyList())
        val scopes: StateFlow<List<ScopeChip>> = _scopes.asStateFlow()

        private val _pendingBadge = MutableStateFlow(0)
        val pendingBadge: StateFlow<Int> = _pendingBadge.asStateFlow()

        private val _state = MutableStateFlow<BookingsInboxUiState>(BookingsInboxUiState.Loading)
        val state: StateFlow<BookingsInboxUiState> = _state.asStateFlow()

        /** The request being turned down, asked about before it is. */
        private val _decline = MutableStateFlow<ApproveDeclineSheetState?>(null)
        val decline: StateFlow<ApproveDeclineSheetState?> = _decline.asStateFlow()
        private var decliningId: String? = null

        /** The request that sheet shows; the list may be read again behind it. */
        private var decliningReviewed: ReviewedBooking? = null
        private var approvedAt: TimeSource.Monotonic.ValueTimeMark? = null

        private val _toast = MutableStateFlow<String?>(null)
        val toast: StateFlow<String?> = _toast.asStateFlow()

        private val _searching = MutableStateFlow(false)
        val searching: StateFlow<Boolean> = _searching.asStateFlow()

        private val _query = MutableStateFlow("")
        val query: StateFlow<String> = _query.asStateFlow()

        private var searchJob: Job? = null
        private var readJob: Job? = null

        /** Requests being approved or declined: a list read meanwhile may still have them waiting. */
        private val answering = mutableSetOf<String>()
        private var started = false
        private var owners: List<OwnerContext> = emptyList()
        private var currentRows: List<Pair<BookingDto, OwnerContext>> = emptyList()
        private var nameMap: Map<String, String> = emptyMap()

        /** The owners [nameMap] has the event types of. */
        private var namesReadFor: Set<ScopeId> = emptySet()

        fun start() {
            if (started) {
                refresh()
            } else {
                started = true
                load()
            }
        }

        fun load() {
            _state.value = BookingsInboxUiState.Loading
            refresh()
        }

        /** Reads the list; an earlier read still on its way can't put what it says over this one's. */
        fun refresh() = read(typing = false)

        /** [typing] asks only for the list: the event types and the Pending number were read with the tab. */
        private fun read(typing: Boolean) {
            readJob?.cancel()
            readJob =
                viewModelScope.launch {
                    if (owners.isEmpty()) resolveOwners()
                    fetch(typing)
                }
        }

        fun selectScope(target: ScopeId) {
            if (target == _scope.value) return
            _scope.value = target
            load()
        }

        fun selectSegment(target: BookingSegment) {
            if (target == _segment.value) return
            _segment.value = target
            load()
        }

        fun toastConsumed() {
            _toast.value = null
        }

        fun toggleSearch() {
            val next = !_searching.value
            _searching.value = next
            if (!next && _query.value.isNotBlank()) {
                _query.value = ""
                searchJob?.cancel()
                load()
            }
        }

        fun setQuery(value: String) {
            val sameWords = value.trim() == _query.value.trim()
            _query.value = value
            if (sameWords) return
            searchJob?.cancel()
            searchJob =
                viewModelScope.launch {
                    delay(SEARCH_DEBOUNCE_MS)
                    read(typing = true)
                }
        }

        /** Empty-state CTA / FAB → the booking page (A4) of the currently selected scope's owner. */
        fun shareRoute(): String {
            val owner = owners.firstOrNull { it.id == _scope.value }?.owner ?: SchedulingOwner.Personal
            return SchedulingRoutes.bookingPageManage(owner.routeKind, owner.ownerRouteId)
        }

        /** Open a row's detail, stashing its resolved owner for the arg-less detail route. */
        fun detailRoute(id: String): String {
            ownerRelay.pending = currentRows.firstOrNull { it.first.id == id }?.second?.owner
            return SchedulingRoutes.bookingDetail(id)
        }

        // ─── Owner resolution ────────────────────────────────────────────────

        private suspend fun resolveOwners() {
            if (business != null) {
                owners = listOf(OwnerContext(ScopeId.Business, business, SchedulingPillar.Business, "Business"))
                return
            }
            val resolved = mutableListOf<OwnerContext>()
            resolved +=
                OwnerContext(
                    ScopeId.Personal,
                    SchedulingOwner.Personal,
                    SchedulingPillar.Personal,
                    "Personal",
                )
            (homes.myHomes() as? NetworkResult.Success)?.data?.livingIn?.let { home ->
                val label = home.name?.takeIf { it.isNotBlank() }?.let { "Home · $it" } ?: "Home"
                resolved +=
                    OwnerContext(
                        ScopeId.Home,
                        SchedulingOwner.Home(home.id),
                        SchedulingPillar.Home,
                        label,
                    )
            }
            (auth.state.value as? AuthRepository.State.SignedIn)?.user?.let { user ->
                val label = user.displayName?.takeIf { it.isNotBlank() }?.let { "Business · $it" } ?: "Business"
                resolved +=
                    OwnerContext(
                        ScopeId.Business,
                        SchedulingOwner.Business(user.id),
                        SchedulingPillar.Business,
                        label,
                    )
            }
            owners = resolved
            _scopes.value = buildScopeChips(resolved)
        }

        private fun buildScopeChips(resolved: List<OwnerContext>): List<ScopeChip> =
            buildList {
                add(ScopeChip(ScopeId.All, "All", ALL_SCOPE_ACCENT, showDot = false))
                resolved.forEach { ctx ->
                    add(ScopeChip(ctx.id, ctx.label, ctx.pillar.accent, showDot = true))
                }
            }

        private fun ownersForScope(): List<OwnerContext> =
            if (_scope.value == ScopeId.All) owners else owners.filter { it.id == _scope.value }

        // ─── Fetch ───────────────────────────────────────────────────────────

        /** Its requests belong to the read: one that is dropped for a newer one takes them with it. */
        private suspend fun fetch(typing: Boolean) = coroutineScope { fetch(reads = this, typing = typing) }

        private suspend fun fetch(
            reads: CoroutineScope,
            typing: Boolean,
        ) {
            val active = ownersForScope()
            if (active.isEmpty()) {
                _state.value = BookingsInboxUiState.Empty(emptyFor(_segment.value))
                return
            }
            val viewingPending = _segment.value == BookingSegment.Pending
            val q = _query.value.trim().ifBlank { null }
            val onlyList = typing && q != null && namesReadFor.containsAll(active.map { it.id })
            val names = mutableMapOf<String, String>()
            val data = mutableListOf<Pair<BookingDto, OwnerContext>>()
            var pendingCount = 0
            var anySuccess = false
            // Some of the list is missing: an owner's part failed that the person does have (a business they don't, 403 or 404).
            var missed = false
            // Only what waits for a yes has Approve and Decline on it; one business's list also needs it for its link.
            val access = reads.async { readAccess(active, viewingPending) }

            // Everyone's at once, not one after another.
            val read = active.map { ctx -> ctx to reads.async { readOwner(ctx.owner, q, viewingPending, onlyList) } }
            read.forEach { (ctx, deferred) ->
                val owner = deferred.await()
                names += owner.names
                pendingCount += owner.pending.count(::stillWaits)
                when (val shown = owner.shown) {
                    is NetworkResult.Success -> {
                        anySuccess = true
                        data += shown.data.bookings.filter { !viewingPending || stillWaits(it) }.map { it to ctx }
                    }
                    is NetworkResult.Failure -> missed = missed || shown.error.code !in NOT_THEIRS
                }
            }

            // Approve and Decline wait for it; the link's button doesn't hold the rows back.
            if (viewingPending) access.await()
            val rows = data
            currentRows = rows
            if (!onlyList) {
                nameMap = names
                namesReadFor = active.map { it.id }.toSet()
                showPending(pendingCount)
            }

            if (rows.isEmpty()) {
                _state.value =
                    // A search that couldn't look everywhere didn't find nobody.
                    if (!anySuccess || (missed && q != null)) {
                        BookingsInboxUiState.Error(
                            "We couldn't load your bookings. Check your connection and try again.",
                        )
                    } else {
                        BookingsInboxUiState.Empty(if (q == null) emptyFor(_segment.value) else noOneFound)
                    }
                return
            }
            _state.value = BookingsInboxUiState.Content(buildSections(rows))
        }

        /** One owner's part of the list: [names] of its event types and its [pending] requests, unless only the list is read. */
        private class OwnerRead(
            val names: Map<String, String>,
            val pending: List<BookingDto>,
            val shown: NetworkResult<GetBookingsResponse>,
        )

        private suspend fun readOwner(
            owner: SchedulingOwner,
            q: String?,
            viewingPending: Boolean,
            onlyList: Boolean,
        ): OwnerRead =
            coroutineScope {
                val names = if (onlyList) null else async { repo.getEventTypes(owner) }
                // Pending-badge count is always query-free so the badge stays accurate; with no search it is Pending's list.
                val pending = if (onlyList) null else async { repo.getBookings(owner, status = BookingSegment.Pending.query) }
                val list =
                    if (viewingPending && q == null) {
                        null
                    } else {
                        async { repo.getBookings(owner, status = _segment.value.query, query = q) }
                    }
                val waiting = pending?.await()
                OwnerRead(
                    names = (names?.await() as? NetworkResult.Success)?.data?.eventTypes.orEmpty().associate { it.id to it.name },
                    pending = (waiting as? NetworkResult.Success)?.data?.bookings.orEmpty(),
                    shown = list?.await() ?: checkNotNull(waiting),
                )
            }

        private fun stillWaits(booking: BookingDto): Boolean = booking.id !in answering

        /** The Pending tab's number, and in a business's own list the one its Home and its Bookings tab carry. */
        private fun showPending(count: Int) {
            _pendingBadge.value = count
            business?.let { waiting?.noteBookings(it.businessUserId, count) }
        }

        /** What the person may do for the businesses shown, read when the Pending tab or one business's link needs it. */
        private suspend fun readAccess(
            shown: List<OwnerContext>,
            viewingPending: Boolean,
        ) {
            // One business's link needs it once; the Pending tab reads it each time, as before.
            val linkKnown = business?.let { it.businessUserId in runsBookings } ?: true
            if (!viewingPending && linkKnown) return
            readRunsBookings(shown)
            business?.let {
                val runs = runsBookings[it.businessUserId]
                _mayShare.value = runs != false
                _moveDayRoute.value = if (runs == true) SchedulingRoutes.moveDay(it.businessUserId) else null
                _lineBusiness.value = it.businessUserId.takeIf { runs == true }
            }
        }

        /**
         * As the side menu reads a business: its owner holds every permission. Each business whose bookings show is read,
         * in the list of everyone's too. A failed read keeps what was known. The reads end with whoever asked.
         */
        private suspend fun readRunsBookings(shown: List<OwnerContext>) =
            coroutineScope {
                val reads =
                    shown.mapNotNull { (it.owner as? SchedulingOwner.Business)?.businessUserId }.distinct().map { businessId ->
                        businessId to async { team?.access(businessId) }
                    }
                reads.forEach { (businessId, read) ->
                    (read.await() as? NetworkResult.Success)?.let { runsBookings[businessId] = it.data.allows(BOOKINGS_MANAGE) }
                }
            }

        /** A person's or a home's request is theirs to answer; a business's is for who runs its bookings. */
        private fun mayAnswer(ctx: OwnerContext): Boolean =
            (ctx.owner as? SchedulingOwner.Business)?.let { runsBookings[it.businessUserId] == true } ?: true

        // ─── Section building ────────────────────────────────────────────────

        private fun buildSections(rows: List<Pair<BookingDto, OwnerContext>>): List<BookingSection> =
            when (_segment.value) {
                BookingSegment.Upcoming -> upcomingSections(rows)
                BookingSegment.Pending -> {
                    val answers = rows.any { (_, ctx) -> mayAnswer(ctx) }
                    listOf(
                        BookingSection(
                            id = "pending",
                            header = pendingHeader(answers, rows),
                            dot = answers,
                            rows = rows.map { (b, ctx) -> b.toRowUi(ctx, quickApprove = mayAnswer(ctx)) },
                        ),
                    )
                }
                BookingSegment.Past ->
                    listOf(
                        BookingSection(
                            "past",
                            "Past",
                            dot = false,
                            rows = rows.map { (b, ctx) -> b.toRowUi(ctx) },
                        ),
                    )
                BookingSegment.Cancelled ->
                    listOf(
                        BookingSection(
                            "cancelled",
                            "Cancelled",
                            dot = false,
                            rows = rows.map { (b, ctx) -> b.toRowUi(ctx) },
                        ),
                    )
            }

        /**
         * As the web says it: requests this person may answer need their approval; one only waits for someone else's (a
         * viewer's); while what they may do for a business isn't known yet, it's just pending.
         */
        private fun pendingHeader(
            answers: Boolean,
            rows: List<Pair<BookingDto, OwnerContext>>,
        ): String {
            if (answers) return "Needs your approval"
            val businesses = rows.mapNotNull { (_, ctx) -> (ctx.owner as? SchedulingOwner.Business)?.businessUserId }
            val unread = businesses.any { it !in runsBookings }
            return if (unread) "Pending" else "Waiting for approval"
        }

        private fun upcomingSections(rows: List<Pair<BookingDto, OwnerContext>>): List<BookingSection> {
            val sorted = rows.sortedBy { it.first.startAt.orEmpty() }
            return DateBucket.entries.mapNotNull { bucket ->
                val inBucket = sorted.filter { bucketOf(it.first.startAt) == bucket }
                if (inBucket.isEmpty()) {
                    null
                } else {
                    BookingSection(
                        bucket.name,
                        bucket.label,
                        dot = false,
                        rows = inBucket.map { (b, ctx) -> b.toRowUi(ctx) },
                    )
                }
            }
        }

        private fun BookingDto.toRowUi(
            ctx: OwnerContext,
            quickApprove: Boolean = false,
        ): BookingRowUi {
            val status = BookingStatus.fromRaw(status)
            val name = inviteeName?.takeIf { it.isNotBlank() } ?: "Guest"
            return BookingRowUi(
                id = id,
                pillar = ctx.pillar,
                ownerLabel = ctx.label,
                initials = initialsOf(name),
                inviteeName = name,
                // A visit made from a quote is of no service: only the server names it.
                eventName = serviceName?.takeIf { it.isNotBlank() } ?: eventTypeId?.let { nameMap[it] } ?: "Booking",
                whenLabel = rowWhenLabel(startAt),
                askedLine = AskedNewTimeWords.lineFor(this),
                pillStatus = status.toPillStatus(),
                showOwnerGlyph = true,
                // hostDisplayName is not in the list DTO. Keep this null (chip
                // hidden) rather than leaking a raw userId prefix into the UI as
                // if it were a name; wire it up once the list endpoint exposes a
                // display name.
                assigneeName = null,
                unread = status == BookingStatus.Pending,
                quickApprove = quickApprove && status == BookingStatus.Pending,
            )
        }

        // ─── Quick approve / decline (optimistic) ────────────────────────────

        fun approve(id: String) {
            // The row goes at once and the next one's Approve moves up under the finger: the rest of a double tap,
            // however long it goes on, would approve that person, and take their payment.
            val tappedBefore = approvedAt
            approvedAt = TimeSource.Monotonic.markNow()
            if (tappedBefore != null && tappedBefore.elapsedNow() < DOUBLE_TAP) return
            act(id, approve = true, reason = null, reviewed = currentRows.firstOrNull { it.first.id == id }?.first?.reviewed())
        }

        /** Asks first, with the sheet of the booking's own page: a request turned down can't be taken back. */
        fun openDecline(id: String) {
            val (booking, context) = currentRows.firstOrNull { it.first.id == id } ?: return
            val row = booking.toRowUi(context)
            decliningId = id
            decliningReviewed = booking.reviewed()
            _decline.value =
                ApproveDeclineSheetState(
                    pillar = context.pillar,
                    requesterName = row.inviteeName,
                    requesterInitials = row.initials,
                    requesterSub = row.eventName,
                    slotLabel = rangeLabel(booking.startAt, booking.endAt),
                    intakeCount = 0,
                    declineExpanded = true,
                )
        }

        fun selectDeclineReason(reason: String) = _decline.update { it?.copy(selectedReason = reason) }

        fun setDeclineNote(note: String) = _decline.update { it?.copy(note = note) }

        fun dismissDecline() {
            _decline.value = null
        }

        fun confirmDecline() {
            val sheet = _decline.value ?: return
            _decline.value = null
            val reason = sheet.note.ifBlank { sheet.selectedReason }
            decliningId?.let { act(it, approve = false, reason = reason, reviewed = decliningReviewed) }
        }

        private fun act(
            id: String,
            approve: Boolean,
            reason: String?,
            reviewed: ReviewedBooking?,
        ) {
            val target = currentRows.firstOrNull { it.first.id == id } ?: return
            val owner = target.second.owner
            // Optimistic: drop it from the pending list + badge.
            answering += id
            currentRows = currentRows.filterNot { it.first.id == id }
            showPending((_pendingBadge.value - 1).coerceAtLeast(0))
            rebuildOptimistic()
            viewModelScope.launch {
                val result =
                    if (approve) {
                        repo.approveBooking(owner, id, reviewed)
                    } else {
                        repo.declineBooking(owner, id, reason, reviewed)
                    }
                answering -= id
                if (result is NetworkResult.Failure) {
                    // Its row comes back and pushes the others down: a tap on its way would land on someone else's.
                    approvedAt = TimeSource.Monotonic.markNow()
                    _toast.value = answerErrorMessage(result.error, approve)
                }
                refresh()
            }
        }

        private fun rebuildOptimistic() {
            if (currentRows.isEmpty()) {
                _state.value = BookingsInboxUiState.Empty(emptyFor(_segment.value))
            } else {
                _state.value = BookingsInboxUiState.Content(buildSections(currentRows))
            }
        }

        private companion object {
            const val SEARCH_DEBOUNCE_MS = 300L
            const val BOOKINGS_MANAGE = "bookings.manage"
            val DOUBLE_TAP = 600.milliseconds
            val NOT_THEIRS = setOf(403, 404)
        }
    }
