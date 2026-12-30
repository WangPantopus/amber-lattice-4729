@file:Suppress("PackageNaming", "TooManyFunctions", "MagicNumber", "LongMethod", "CyclomaticComplexMethod")

package app.pantopus.android.ui.screens.scheduling.hub

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.scheduling.AvailabilityRuleDto
import app.pantopus.android.data.api.models.scheduling.BookingDto
import app.pantopus.android.data.api.models.scheduling.BookingPageDto
import app.pantopus.android.data.api.models.scheduling.BookingSummaryResponse
import app.pantopus.android.data.api.models.scheduling.ConnectedCalendarDto
import app.pantopus.android.data.api.models.scheduling.EventTypeDto
import app.pantopus.android.data.api.models.scheduling.SlotDto
import app.pantopus.android.data.api.models.scheduling.UpdateBookingPageRequest
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessTeamRepository
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.data.homes.HomeAdminRepository
import app.pantopus.android.data.homes.HomeMembersRepository
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.data.scheduling.SchedulingError
import app.pantopus.android.data.scheduling.SchedulingErrorDecoder
import app.pantopus.android.data.scheduling.SchedulingFeatureFlags
import app.pantopus.android.data.scheduling.SchedulingOwner
import app.pantopus.android.data.scheduling.SchedulingRepository
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingPillar
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
import app.pantopus.android.ui.screens.scheduling._shared.startSetupRoute
import app.pantopus.android.ui.screens.scheduling.insights.InsightsNavRelay
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import javax.inject.Inject

/**
 * A1 Scheduling Hub. One owner-polymorphic front door: the pillar pill row
 * re-scopes the whole screen (Personal default; Home/Business resolve the
 * owner id from [HomesRepository]/[BusinessesRepository] since the A0 route is
 * arg-less), the booking-link card is the hero, a master toggle pauses new
 * bookings, and the agenda + manage rows route onward via [onNavigate].
 */
@HiltViewModel
class SchedulingHubViewModel
    @Suppress("LongParameterList")
    @Inject
    constructor(
        private val repo: SchedulingRepository,
        private val homes: HomesRepository,
        private val homeMembers: HomeMembersRepository,
        private val businessTeam: BusinessTeamRepository,
        private val businesses: BusinessesRepository,
        private val errors: SchedulingErrorDecoder,
        private val homeAdmin: HomeAdminRepository,
        savedStateHandle: SavedStateHandle = SavedStateHandle(),
        private val flags: SchedulingFeatureFlags = SchedulingFeatureFlags(),
        private val insights: InsightsNavRelay = InsightsNavRelay(),
    ) : ViewModel() {
        private var owner: SchedulingOwner =
            SchedulingOwner.fromRoute(
                savedStateHandle[SchedulingRoutes.ARG_OWNER_KIND],
                savedStateHandle[SchedulingRoutes.ARG_OWNER_ID],
            )
        private val _pillar =
            MutableStateFlow(
                when (owner) {
                    is SchedulingOwner.Home -> SchedulingPillar.Home
                    is SchedulingOwner.Business -> SchedulingPillar.Business
                    SchedulingOwner.Personal -> SchedulingPillar.Personal
                },
            )
        val pillar: StateFlow<SchedulingPillar> = _pillar.asStateFlow()

        private val _state = MutableStateFlow<SchedulingHubUiState>(SchedulingHubUiState.Loading)
        val state: StateFlow<SchedulingHubUiState> = _state.asStateFlow()

        /** One-shot: the share URL to hand to the system share sheet, then cleared. */
        private val _shareRequest = MutableStateFlow<String?>(null)
        val shareRequest: StateFlow<String?> = _shareRequest.asStateFlow()

        /** One-shot: true briefly after Copy link, drives the toast. */
        private val _copied = MutableStateFlow(false)
        val copied: StateFlow<Boolean> = _copied.asStateFlow()

        /**
         * The Business pill shows only for a user who runs a business: the first
         * one from `GET /api/businesses/my-businesses`, the source web's hub uses.
         */
        private val _hasBusiness = MutableStateFlow(false)
        val hasBusiness: StateFlow<Boolean> = _hasBusiness.asStateFlow()

        /** The business the hub was opened for (its side menu or dashboard); without one, the person's first. */
        private var businessOwnerId: String? = (owner as? SchedulingOwner.Business)?.businessUserId

        private var started = false
        private var fetchJob: Job? = null
        private var pauseJob: Job? = null
        private var ownerGeneration = 0
        private var summaryJob: Job? = null

        // Cached for actions that don't re-fetch the whole screen.
        private var page: BookingPageDto? = null
        private var canEdit: Boolean = true
        private var eventTypes: List<EventTypeDto> = emptyList()

        fun start() {
            if (started) {
                refresh()
            } else {
                started = true
                load()
            }
        }

        fun load() {
            invalidatePause()
            fetchJob?.cancel()
            fetchJob =
                viewModelScope.launch {
                    _state.value = SchedulingHubUiState.Loading
                    val business = async { resolveFirstBusinessId() }
                    fetch()
                    business.await()?.let {
                        businessOwnerId = businessOwnerId ?: it
                        _hasBusiness.value = true
                    }
                }
        }

        fun refresh() {
            invalidatePause()
            fetchJob?.cancel()
            fetchJob = viewModelScope.launch { fetch() }
        }

        fun selectPillar(target: SchedulingPillar) {
            if (target == _pillar.value) return
            invalidatePause()
            _pillar.value = target
            fetchJob?.cancel()
            fetchJob =
                viewModelScope.launch {
                    _state.value = SchedulingHubUiState.Loading
                    val resolved = resolveOwner(target)
                    if (resolved == null) {
                        _state.value =
                            SchedulingHubUiState.Error(
                                when (target) {
                                    SchedulingPillar.Home -> "No household yet. Create one to share a family booking link."
                                    SchedulingPillar.Business -> "Couldn't load your business scheduling."
                                    SchedulingPillar.Personal -> "Couldn't load your scheduling hub."
                                },
                            )
                        return@launch
                    }
                    owner = resolved
                    fetch()
                }
        }

        private suspend fun resolveOwner(target: SchedulingPillar): SchedulingOwner? =
            when (target) {
                SchedulingPillar.Personal -> SchedulingOwner.Personal
                SchedulingPillar.Home ->
                    when (val r = homes.myHomes()) {
                        is NetworkResult.Success -> r.data.livingIn?.takeIf { it.hasSharedAccess }?.id?.let { SchedulingOwner.Home(it) }
                        is NetworkResult.Failure -> null
                    }
                // A business the user can manage, never the signed-in user's own id.
                SchedulingPillar.Business ->
                    (businessOwnerId ?: resolveFirstBusinessId())?.let {
                        businessOwnerId = it
                        SchedulingOwner.Business(it)
                    }
            }

        private suspend fun resolveFirstBusinessId(): String? =
            businesses.myBusinesses().dataOrNull()?.businesses?.firstOrNull()?.businessUserId?.takeIf { it.isNotBlank() }

        // Early exits keep failed reads and obsolete owners from falling through to an empty or stale hub.
        @Suppress("LongMethod", "CyclomaticComplexMethod", "ReturnCount")
        private suspend fun fetch() {
            canEdit = false
            val fetchOwner = owner
            val pageResult = repo.getBookingPage(fetchOwner)
            val loadedPage =
                when (pageResult) {
                    is NetworkResult.Success -> pageResult.data.page
                    is NetworkResult.Failure -> {
                        val decoded = errors.decode(pageResult.error)
                        canEdit = decoded !is SchedulingError.Secret
                        _state.value = SchedulingHubUiState.Error(decoded.hubMessage(), accessDenied = !canEdit)
                        return
                    }
                }
            if (owner != fetchOwner) return
            canEdit =
                when (fetchOwner) {
                    is SchedulingOwner.Home ->
                        when (val access = homeAdmin.myAccess(fetchOwner.homeId)) {
                            is NetworkResult.Success -> access.data.can("calendar.edit")
                            is NetworkResult.Failure -> {
                                if (owner != fetchOwner) return
                                _state.value = SchedulingHubUiState.Error("Couldn't check your Home scheduling access. Try again.")
                                return
                            }
                        }
                    else -> true
                }
            if (owner != fetchOwner) return
            page = loadedPage

            val pillar = _pillar.value
            val isPersonal = owner is SchedulingOwner.Personal

            // Structured concurrency: these reads are children of this fetch coroutine, so a
            // pillar switch / refresh that cancels fetchJob cancels them too.
            val data =
                coroutineScope {
                    val eventTypesDef = async { repo.getEventTypes(owner).dataOrNull()?.eventTypes }
                    val summaryDef = async { repo.getBookingsSummary(owner) }
                    val upcomingDef = async { repo.getBookings(owner, status = "upcoming").dataOrNull()?.bookings }
                    val pendingDef = async { repo.getBookings(owner, status = "pending").dataOrNull()?.bookings }
                    val availabilityDef = async { if (isPersonal) repo.getAvailability().dataOrNull()?.rules.orEmpty() else emptyList() }
                    val calendarsDef =
                        async { if (isPersonal) repo.getConnectedCalendars().dataOrNull()?.calendars.orEmpty() else emptyList() }
                    val memberNamesDef = async { resolveMemberNames() }
                    HubFetchData(
                        eventTypes = eventTypesDef.await(),
                        summaryResult = summaryDef.await(),
                        upcoming = upcomingDef.await(),
                        pending = pendingDef.await(),
                        availability = availabilityDef.await(),
                        calendars = calendarsDef.await(),
                        memberNames = memberNamesDef.await(),
                    )
                }
            val eventTypes = data.eventTypes
            if (eventTypes == null) {
                _state.value = SchedulingHubUiState.Error("Couldn't load event types. Try again.")
                return
            }
            val upcoming = data.upcoming
            val pending = data.pending
            if (upcoming == null || pending == null) {
                _state.value = SchedulingHubUiState.Error("Couldn't load your bookings. Try again.")
                return
            }
            this.eventTypes = eventTypes
            val summaryResult = data.summaryResult
            val availability = data.availability
            val calendars = data.calendars

            val summary = (summaryResult as? NetworkResult.Success)?.data
            val summaryUi = summary?.let { HubSummaryUi.from(it, eventTypes) }
            val summaryFailed = summaryResult is NetworkResult.Failure

            if (eventTypes.isEmpty()) {
                _state.value = SchedulingHubUiState.Empty(pillar = pillar, canEdit = canEdit)
                return
            }

            val zone = loadedPage.timezone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()
            val typesById = eventTypes.associateBy { it.id }

            _state.value =
                SchedulingHubUiState.Loaded(
                    pillar = pillar,
                    canEdit = canEdit,
                    isPaused = loadedPage.isPaused,
                    handle = bookingHandle(loadedPage),
                    shareUrl = shareUrl(loadedPage),
                    displayName = displayName(loadedPage, pillar),
                    displayRole = displayRole(loadedPage, pillar, eventTypes),
                    isComposed = !isPersonal,
                    summary = summaryUi,
                    summaryFailed = summaryFailed,
                    agenda = buildAgenda(upcoming, pending, typesById, zone, data.memberNames),
                    manageRows = buildManageRows(isPersonal, eventTypes, availability, calendars, pending),
                    memberInitials = data.memberNames.values.sorted().take(2).map(::initials),
                )
            refreshPreviewTimes(loadedPage, eventTypes, zone)
        }

        /**
         * The link preview's chips: the first day's next open start times (up to
         * three) of the first active event type, from the public slots read over
         * the next 14 days in the page's zone. Empty when none; null when unread.
         */
        private suspend fun refreshPreviewTimes(
            page: BookingPageDto,
            eventTypes: List<EventTypeDto>,
            zone: ZoneId,
        ) {
            val slug = page.slug?.takeIf { it.isNotBlank() }
            val type = eventTypes.firstOrNull { it.isActive != false }
            val times: List<String>? =
                if (slug == null || type == null) {
                    emptyList()
                } else {
                    val today = LocalDate.now(java.time.ZoneOffset.UTC)
                    repo.publicGetSlots(slug, type.slug, today.toString(), today.plusDays(14).toString(), zone.id)
                        .dataOrNull()
                        ?.let { previewTimesFrom(it.slots, zone) }
                }
            val live = _state.value as? SchedulingHubUiState.Loaded ?: return
            _state.value = live.copy(previewTimes = times)
        }

        /**
         * Host attribution for composed hubs — resolves the owner's member roster
         * (home occupants / business team) into a user-id → name map so agenda
         * rows can render the design's `user` glyph + host first name
         * (scheduling-hub-frames.jsx FrameHome `crossOwner`). Personal hubs skip
         * the fetch; failures degrade to no attribution. Mirrors iOS
         * `SchedulingHubModel.resolveMemberNames()`.
         */
        private suspend fun resolveMemberNames(): Map<String, String> =
            when (val current = owner) {
                is SchedulingOwner.Personal -> emptyMap()
                is SchedulingOwner.Home ->
                    homeMembers
                        .listOccupants(current.homeId)
                        .dataOrNull()
                        ?.occupants
                        .orEmpty()
                        .filter { it.isActive }
                        .mapNotNull { occupant -> (occupant.displayName ?: occupant.username)?.let { occupant.userId to it } }
                        .toMap()
                is SchedulingOwner.Business ->
                    businessTeam
                        .members(current.businessUserId)
                        .dataOrNull()
                        ?.members
                        .orEmpty()
                        .mapNotNull { member -> member.user?.let { user -> (user.name ?: user.username)?.let { user.id to it } } }
                        .toMap()
            }

        // ─── Actions ────────────────────────────────────────────────────────

        /**
         * Refetch just the summary after a summary-card Retry tap — the rest of
         * the hub is already loaded, so no full-screen reload. The card's own
         * shimmer covers the in-flight state (mirrors iOS `retrySummary()`).
         */
        fun retrySummary() {
            val live = _state.value as? SchedulingHubUiState.Loaded ?: return
            if (live.summary != null || live.summaryRetrying) return
            _state.value = live.copy(summaryRetrying = true)
            summaryJob?.cancel()
            summaryJob =
                viewModelScope.launch {
                    val result = repo.getBookingsSummary(owner)
                    val current = _state.value as? SchedulingHubUiState.Loaded ?: return@launch
                    val summaryUi = (result as? NetworkResult.Success)?.data?.let { HubSummaryUi.from(it, eventTypes) }
                    _state.value =
                        current.copy(
                            summary = summaryUi,
                            summaryFailed = summaryUi == null,
                            summaryRetrying = false,
                        )
                }
        }

        private fun invalidatePause() {
            ownerGeneration += 1
            pauseJob?.cancel()
            val live = _state.value as? SchedulingHubUiState.Loaded ?: return
            _state.value = live.copy(pauseError = null)
        }

        fun setPaused(paused: Boolean) {
            if (!canEdit) return
            val current = _state.value as? SchedulingHubUiState.Loaded ?: return
            val requestOwner = owner
            val requestPillar = _pillar.value
            val requestGeneration = ownerGeneration
            _state.value = current.copy(isPaused = paused, pauseError = null)
            pauseJob?.cancel()
            pauseJob =
                viewModelScope.launch {
                    val r = repo.updateBookingPage(requestOwner, UpdateBookingPageRequest(isPaused = paused))
                    if (!isActive) return@launch
                    if (ownerGeneration != requestGeneration || owner != requestOwner || _pillar.value != requestPillar) {
                        return@launch
                    }
                    when (r) {
                        is NetworkResult.Success -> {
                            page = r.data.page
                            val live = _state.value as? SchedulingHubUiState.Loaded ?: return@launch
                            _state.value = live.copy(isPaused = r.data.page.isPaused)
                        }
                        is NetworkResult.Failure -> {
                            val decoded = errors.decode(r.error)
                            if (decoded is SchedulingError.Secret) canEdit = false
                            val live = _state.value as? SchedulingHubUiState.Loaded ?: return@launch
                            // Only revert if our optimistic value still stands (no newer toggle won the race).
                            if (live.isPaused == paused) {
                                val message =
                                    if (decoded is SchedulingError.Secret) {
                                        "Your access changed. Ask an owner to update bookings."
                                    } else {
                                        "Couldn't ${if (paused) "pause" else "resume"} bookings. Try again."
                                    }
                                _state.value = live.copy(isPaused = !paused, canEdit = canEdit, pauseError = message)
                            }
                        }
                    }
                }
        }

        fun copyLink() {
            _copied.value = true
        }

        fun copyToastShown() {
            _copied.value = false
        }

        fun shareLink() {
            val live = _state.value as? SchedulingHubUiState.Loaded ?: return
            if (live.shareUrl.isNotEmpty()) _shareRequest.value = live.shareUrl
        }

        fun shareRequestConsumed() {
            _shareRequest.value = null
        }

        fun footerTapped() {
            val live = _state.value as? SchedulingHubUiState.Loaded ?: return
            if (live.isPaused) setPaused(false) else shareLink()
        }

        // ─── Derived display strings ──────────────────────────────────────────

        private fun bookingHandle(p: BookingPageDto): String =
            if (p.slug.isNullOrBlank()) "pantopus.com/book/…" else "pantopus.com/book/${p.slug}"

        private fun shareUrl(p: BookingPageDto): String = if (p.slug.isNullOrBlank()) "" else "https://pantopus.com/book/${p.slug}"

        private fun displayName(
            p: BookingPageDto,
            pillar: SchedulingPillar,
        ): String =
            p.title?.takeIf { it.isNotBlank() } ?: when (pillar) {
                SchedulingPillar.Personal -> "Your booking page"
                SchedulingPillar.Home -> "Household"
                SchedulingPillar.Business -> "Your business"
            }

        private fun displayRole(
            p: BookingPageDto,
            pillar: SchedulingPillar,
            eventTypes: List<EventTypeDto>,
        ): String {
            p.tagline?.takeIf { it.isNotBlank() }?.let { return it }
            return when (pillar) {
                SchedulingPillar.Home -> "Household booking"
                SchedulingPillar.Business -> if (eventTypes.size == 1) "1 service" else "${eventTypes.size} services"
                SchedulingPillar.Personal -> {
                    val first = eventTypes.firstOrNull()
                    val mins = first?.defaultDuration ?: first?.durations?.firstOrNull()
                    if (mins != null) "$mins min" else "Booking page"
                }
            }
        }

        // ─── Agenda projection ────────────────────────────────────────────────

        private fun buildAgenda(
            upcoming: List<BookingDto>,
            pending: List<BookingDto>,
            typesById: Map<String, EventTypeDto>,
            zone: ZoneId,
            memberNames: Map<String, String>,
        ): List<HubAgendaSection> {
            val merged = (upcoming + pending).associateBy { it.id }.values
            val rows =
                merged
                    .mapNotNull { booking ->
                        val start = parseInstant(booking.startAt) ?: return@mapNotNull null
                        booking to start
                    }.sortedBy { it.second }

            if (rows.isEmpty()) return emptyList()

            val today = ZonedDateTime.now(zone).toLocalDate()
            val timeFmt = DateTimeFormatter.ofPattern("h:mm a", Locale.US)
            val subFmt = DateTimeFormatter.ofPattern("EEE MMM d", Locale.US)

            val grouped = LinkedHashMap<String, MutableList<HubBookingRowUi>>()
            val headers = LinkedHashMap<String, Pair<String, String>>()

            rows.forEach { (booking, instant) ->
                val zdt = instant.atZone(zone)
                val date = zdt.toLocalDate()
                val key: String
                val header: String
                val sub: String
                when {
                    date.isBefore(today) -> {
                        key = "past"
                        header = "Earlier"
                        sub = zdt.format(subFmt)
                    }
                    date == today -> {
                        key = "today"
                        header = "Today"
                        sub = zdt.format(subFmt)
                    }
                    date == today.plusDays(1) -> {
                        key = "tomorrow"
                        header = "Tomorrow"
                        sub = zdt.format(subFmt)
                    }
                    else -> {
                        // Days past tomorrow render one "THU AUG 7"-style line: the header
                        // carries the full short date (renderer uppercases) and the sub is
                        // dropped — iOS `SchedulingHubModel.dayBucket` parity.
                        key = date.toString()
                        header = zdt.format(subFmt)
                        sub = ""
                    }
                }
                headers.getOrPut(key) { header to sub }
                val type = booking.eventTypeId?.let { typesById[it] }
                grouped.getOrPut(key) { mutableListOf() }.add(
                    HubBookingRowUi(
                        id = booking.id,
                        kind = locationKind(type?.locationMode),
                        title = type?.name ?: "Booking",
                        timeLabel = zdt.format(timeFmt),
                        metaLabel = durationMeta(booking, type),
                        bookerName = booking.inviteeName ?: booking.inviteeEmail ?: "Invitee",
                        bookerInitials = initials(booking.inviteeName ?: booking.inviteeEmail ?: "?"),
                        bookerTone = toneFor(booking.id),
                        status = booking.status ?: "confirmed",
                        hostName = hostNameFor(booking, memberNames),
                    ),
                )
            }
            return grouped.map { (key, rowList) ->
                val (header, sub) = headers.getValue(key)
                HubAgendaSection(key = key, header = header, sub = sub, rows = rowList)
            }
        }

        /**
         * Cross-owner host attribution — first name of the booking's assigned
         * member, composed (non-personal) hubs only. Null when unresolvable.
         */
        private fun hostNameFor(
            booking: BookingDto,
            memberNames: Map<String, String>,
        ): String? {
            if (owner is SchedulingOwner.Personal) return null
            return booking.hostUserId?.let { memberNames[it] }?.let(::firstName)
        }

        private fun durationMeta(
            booking: BookingDto,
            type: EventTypeDto?,
        ): String {
            // Prefer THIS booking's real length (start→end): a booking may use a non-default
            // duration, or a rescheduled/off-default one, and the event type's default_duration
            // would mislabel it. Fall back to the type only when the row lacks both instants.
            val mins = bookingDurationMinutes(booking) ?: type?.defaultDuration ?: type?.durations?.firstOrNull()
            val location = locationLabel(type?.locationMode)
            return listOfNotNull(mins?.let { "$it min" }, location.takeIf { it.isNotEmpty() }).joinToString(" · ")
        }

        private fun bookingDurationMinutes(booking: BookingDto): Int? {
            val start = booking.startAt ?: return null
            val end = booking.endAt ?: return null
            return runCatching {
                java.time.Duration.between(
                    java.time.OffsetDateTime.parse(start),
                    java.time.OffsetDateTime.parse(end),
                ).toMinutes().toInt().takeIf { it > 0 }
            }.getOrNull()
        }

        // ─── Manage rows ──────────────────────────────────────────────────────

        private fun buildManageRows(
            isPersonal: Boolean,
            eventTypes: List<EventTypeDto>,
            availability: List<AvailabilityRuleDto>,
            calendars: List<ConnectedCalendarDto>,
            pending: List<BookingDto>,
        ): List<HubManageItem> {
            val activeCount = eventTypes.count { it.isActive != false }
            val rows = mutableListOf<HubManageItem>()
            rows +=
                HubManageItem(
                    id = "eventTypes",
                    icon = PantopusIcon.LayoutGrid,
                    label = "Event types",
                    value = if (activeCount == 1) "1 active" else "$activeCount active",
                    // Carry the hub's owner so the catalog opens scoped to the
                    // pillar the user is looking at (not the Personal default).
                    route = SchedulingRoutes.eventTypeList(owner.routeKind, owner.ownerRouteId),
                )
            rows +=
                if (isPersonal) {
                    HubManageItem(
                        id = "availability",
                        icon = PantopusIcon.Clock,
                        label = "Availability",
                        value = availabilitySummary(availability) ?: "Set hours",
                        route = SchedulingRoutes.AVAILABILITY_LIST,
                    )
                } else {
                    HubManageItem(
                        id = "memberAvailability",
                        icon = PantopusIcon.Users,
                        label = if (owner is SchedulingOwner.Business) "Team availability" else "Member availability",
                        value = null,
                        // A business's is its team's week; a household's is each member's own.
                        route =
                            (owner as? SchedulingOwner.Business)?.let { SchedulingRoutes.teamAvailability(it.businessUserId) }
                                ?: SchedulingRoutes.AVAILABILITY_LIST,
                    )
                }
            rows +=
                HubManageItem(
                    id = "calendars",
                    icon = PantopusIcon.CalendarSync,
                    label = "Connected calendars",
                    value = connectedCalendarsValue(calendars),
                    route = SchedulingRoutes.CONNECTED_CALENDARS,
                )
            if (pending.isNotEmpty()) {
                rows +=
                    HubManageItem(
                        id = "bookings",
                        icon = PantopusIcon.Inbox,
                        label = "Bookings",
                        value = if (pending.size == 1) "1 needs approval" else "${pending.size} need approval",
                        alert = true,
                        route = bookingsRoute(),
                    )
            }
            (owner as? SchedulingOwner.Business)?.takeIf { canEdit }?.let { rows += businessRows(it) }
            if (canEdit) {
                rows += bookingLinkRows(owner, eventTypes)
                rows +=
                    HubManageItem(
                        id = "settings",
                        icon = PantopusIcon.Settings,
                        label = "Settings",
                        value = null,
                        // Carry the hub's owner so Settings acts on the page the user is
                        // actually looking at — its danger zone resets the booking link.
                        route = SchedulingRoutes.settings(owner.routeKind, owner.ownerRouteId),
                    )
            }
            return rows
        }

        /** What only a business has: a booking taken by phone, session packages (while bookings are paid for) and its own rules. */
        private fun businessRows(business: SchedulingOwner.Business): List<HubManageItem> =
            listOfNotNull(
                HubManageItem(
                    id = "manualBooking",
                    icon = PantopusIcon.CalendarPlus,
                    label = "Add a booking",
                    value = null,
                    route = SchedulingRoutes.manualBooking(business.routeKind, business.ownerRouteId),
                ),
                HubManageItem(
                    id = "packages",
                    icon = PantopusIcon.Package,
                    label = "Session packages",
                    value = null,
                    route = SchedulingRoutes.packagesList(business.businessUserId),
                ).takeIf { flags.paidSchedulingEnabled },
                HubManageItem(
                    id = "businessSettings",
                    icon = PantopusIcon.SlidersHorizontal,
                    label = "Booking rules",
                    value = null,
                    route = SchedulingRoutes.businessSettings(business.businessUserId),
                ),
            )

        // Mirrors iOS SchedulingHubModel.summarizeRules: real day label + earliest–latest hours
        // from the actual rules, not the hardcoded "Mon–Fri, 9–5" / "N days set" that ignored
        // the host's configured times.
        private fun availabilitySummary(rules: List<AvailabilityRuleDto>): String? {
            if (rules.isEmpty()) return null
            val weekdays = rules.map { it.weekday }.toSet()
            val monFri = setOf(1, 2, 3, 4, 5)
            val dayLabel =
                if (weekdays.containsAll(monFri) && weekdays.none { it == 0 || it == 6 }) {
                    "Mon–Fri"
                } else {
                    val order = listOf(1, 2, 3, 4, 5, 6, 0)
                    val names = listOf("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")
                    order.filter { it in weekdays }.joinToString(", ") { names[it] }.ifEmpty { "Custom" }
                }
            val earliest = rules.minByOrNull { it.startTime } ?: return dayLabel
            val latest = rules.maxByOrNull { it.endTime } ?: return dayLabel
            return "$dayLabel, ${shortTime(earliest.startTime)}–${shortTime(latest.endTime)}"
        }

        /** "09:00:00" → "9", "13:30" → "1:30" (12-hour, no meridiem — matches iOS shortTime). */
        private fun shortTime(hms: String): String {
            val parts = hms.split(":")
            val h = parts.getOrNull(0)?.toIntOrNull() ?: return hms
            val m = parts.getOrNull(1)?.toIntOrNull() ?: 0
            val hour12 = if (h % 12 == 0) 12 else h % 12
            return if (m == 0) "$hour12" else "$hour12:${m.toString().padStart(2, '0')}"
        }

        private fun connectedCalendarsValue(calendars: List<ConnectedCalendarDto>): String {
            val live = calendars.filter { it.status != "disabled" }.mapNotNull { it.provider }
            if (live.isEmpty()) return "Not connected"
            return live.joinToString(" · ") { it.replaceFirstChar { c -> c.uppercase(Locale.US) } }
        }

        // ─── Navigation route helpers (the screen calls onNavigate with these) ──

        fun setupRoute(): String = SchedulingRoutes.SETUP_WIZARD

        fun onboardingRoute(): String = SchedulingRoutes.onboarding(null)

        fun startSetupRoute(): String = owner.startSetupRoute()

        fun bookingsRoute(): String =
            (owner as? SchedulingOwner.Business)?.let { SchedulingRoutes.businessBookings(it.businessUserId) }
                ?: SchedulingRoutes.BOOKINGS_INBOX

        /** Top-bar overflow → Settings, carrying the current owner (its danger zone is owner-scoped). */
        fun settingsRoute(): String = SchedulingRoutes.settings(owner.routeKind, owner.ownerRouteId)

        /** Summary card "See insights" → A15 insights dashboard, about this owner's bookings (mirrors iOS `openInsights`). */
        fun insightsRoute(): String {
            insights.pendingOwner = owner
            return SchedulingRoutes.INSIGHTS_DASHBOARD
        }

        private fun parseInstant(raw: String?): Instant? {
            if (raw.isNullOrBlank()) return null
            return runCatching { Instant.parse(raw) }
                .recoverCatching { OffsetDateTime.parse(raw).toInstant() }
                .getOrNull()
        }

        private fun SchedulingError.hubMessage(): String =
            when (this) {
                is SchedulingError.Secret -> "You don't have access to this scheduling hub. Ask an owner for access."
                is SchedulingError.Generic -> message
                else -> "Couldn't load your scheduling hub."
            }

        private fun <T> NetworkResult<T>.dataOrNull(): T? = (this as? NetworkResult.Success)?.data
    }

private fun locationLabel(mode: String?): String =
    when (mode) {
        "video" -> "Video call"
        "phone" -> "Phone"
        "in_person" -> "In person"
        "custom" -> "Custom"
        "ask" -> "Ask invitee"
        else -> ""
    }

private fun locationKind(mode: String?): HubBookingKind =
    when (mode) {
        "video" -> HubBookingKind.Video
        "phone" -> HubBookingKind.Phone
        "in_person" -> HubBookingKind.InPerson
        else -> HubBookingKind.Consult
    }

/**
 * First token of a display name — the design's cross-owner chip labels hosts
 * by first name only ("John", "Maria"). Mirrors iOS `SchedulingHubModel.firstName`.
 */
private fun firstName(name: String): String = name.trim().split(" ").firstOrNull { it.isNotBlank() } ?: name

/** The first day's next open start times, up to three, as short local times in [zone]. */
private fun previewTimesFrom(
    slots: List<SlotDto>,
    zone: ZoneId,
): List<String> {
    val now = Instant.now()
    val future = slots.mapNotNull { runCatching { Instant.parse(it.start) }.getOrNull() }.filter { it.isAfter(now) }
    val firstDay = future.firstOrNull()?.atZone(zone)?.toLocalDate() ?: return emptyList()
    val format = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(Locale.getDefault())
    return future.filter { it.atZone(zone).toLocalDate() == firstDay }.take(3).map { it.atZone(zone).format(format) }
}

private fun initials(name: String): String {
    val parts = name.trim().split(" ", "@").filter { it.isNotBlank() }
    if (parts.isEmpty()) return "?"
    return parts.take(2).joinToString("") { it.first().uppercase() }
}

private fun toneFor(seed: String): HubAvatarTone {
    val tones = HubAvatarTone.entries
    val idx = (seed.hashCode() and Int.MAX_VALUE) % tones.size
    return tones[idx]
}

/** Bundle of the hub's parallel reads, awaited together inside a [coroutineScope]. */
private data class HubFetchData(
    val eventTypes: List<EventTypeDto>?,
    val summaryResult: NetworkResult<BookingSummaryResponse>,
    val upcoming: List<BookingDto>?,
    val pending: List<BookingDto>?,
    val availability: List<AvailabilityRuleDto>,
    val calendars: List<ConnectedCalendarDto>,
    /** Member user-id → display name for cross-owner host attribution (empty on personal hubs). */
    val memberNames: Map<String, String>,
)

private fun bookingLinkRows(
    owner: SchedulingOwner,
    eventTypes: List<EventTypeDto>,
): List<HubManageItem> =
    buildList {
        if (owner is SchedulingOwner.Personal && eventTypes.any { it.isActive == true && (it.defaultDuration ?: 0) > 0 }) {
            add(
                HubManageItem(
                    id = "recurringSetup",
                    icon = PantopusIcon.ArrowsRepeat,
                    label = "Plan repeat visits",
                    value = null,
                    route = SchedulingRoutes.RECURRING_SETUP,
                ),
            )
        }
        add(oneOffLinkRow(owner))
    }
