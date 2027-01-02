@file:Suppress("PackageNaming", "TooManyFunctions", "MagicNumber", "LongMethod", "CyclomaticComplexMethod", "ReturnCount")

package app.pantopus.android.ui.screens.scheduling.invitee.discovery

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.scheduling.BookableHostDto
import app.pantopus.android.data.api.models.scheduling.PublicSlotsResponse
import app.pantopus.android.data.api.models.scheduling.SlotDto
import app.pantopus.android.data.api.models.scheduling.WaitlistOfferQuery
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.mailoffers.MailOffersRepository
import app.pantopus.android.data.scheduling.SchedulingError
import app.pantopus.android.data.scheduling.SchedulingErrorDecoder
import app.pantopus.android.data.scheduling.SchedulingRepository
import app.pantopus.android.ui.screens.businesses.ways.OtherWays
import app.pantopus.android.ui.screens.scheduling._shared.MoneyAndFlag
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingPillar
import app.pantopus.android.ui.screens.scheduling.bookings_extra.WaitlistJoinArgs
import app.pantopus.android.ui.screens.scheduling.bookings_extra.WaitlistProvider
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.YearMonth
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.time.temporal.ChronoUnit
import java.util.Locale
import javax.inject.Inject

/**
 * C6 Date + time slot picker. Fetches a **month window** of slots from the
 * public API (`GET …/slots?from&to&tz` for the slug flow, `GET /book/o/:token`
 * for one-off) with the invitee's timezone, renders the month grid + the
 * selected day's times grouped by daypart, and handles tz change (re-fetch),
 * month paging, and the C8 no-availability states (next-available / advance the
 * window). Selecting a slot is the **terminal A5 action** — A6 owns confirm.
 *
 * Per the wiring contract: always pass `tz`, render `startLocal`, store/compare
 * UTC `start`.
 */
@HiltViewModel
class SlotPickerViewModel
    @Inject
    constructor(
        private val repo: SchedulingRepository,
        private val errors: SchedulingErrorDecoder,
        private val savedStateHandle: SavedStateHandle = SavedStateHandle(),
        private val offers: MailOffersRepository? = null,
    ) : ViewModel() {
        private val _state = MutableStateFlow<SlotPickerUiState>(SlotPickerUiState.Loading)
        val state: StateFlow<SlotPickerUiState> = _state.asStateFlow()

        private lateinit var args: SlotPickerArgs
        private var tzId: String = "UTC"
        private var visibleMonth: YearMonth = YearMonth.now()
        private var selectedDay: Int? = null
        private var selectedSlotStart: String? = null
        private var selectedEnd: String? = null
        private var monthSlots: List<SlotDto> = emptyList()
        private var fetchJob: Job? = null
        private var started = false

        /** The first read says a customer's page opened (`asked`, [SchedulingRepository.publicGetSlots]). */
        private var opened = false
        private var takenSlotStart: String? = null
        private var hosts: List<BookableHostDto> = emptyList()
        private var selectedHostId: String? = null
        private var waitlistAvailable = false

        fun start(pickerArgs: SlotPickerArgs) {
            if (started && this::args.isInitialized && args == pickerArgs) {
                val cannotBook = _state.value is SlotPickerUiState.CannotBook
                if (args.opening != null || args.oneOffToken != null || cannotBook) fetchMonth()
                return
            }
            started = true
            opened = false
            args = pickerArgs
            waitlistAvailable = false
            tzId = pickerArgs.placeTimezone?.takeIf { place -> runCatching { ZoneId.of(place) }.isSuccess } ?: pickerArgs.detectedTimezone
            val preferred = pickerArgs.preferredDay
            visibleMonth = preferred?.let { YearMonth.from(it) } ?: YearMonth.now(zone())
            selectedDay = preferred?.dayOfMonth
            selectedSlotStart = null
            hosts = emptyList()
            // Restore the customer's own later choice, including an explicit switch to Anyone.
            selectedHostId =
                args.opening?.initialHostId?.let { initial ->
                    (savedStateHandle.get<String>("providerChoice.$initial") ?: initial).takeIf { it.isNotEmpty() }
                }
            monthSlots = emptyList()
            takenSlotStart = null
            val wanted = pickerArgs.wantedStart?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() }
            // A time already gone, or further off than anybody books, is no time to look up: this month as usual.
            val now = Instant.now()
            val near = wanted != null && wanted.isAfter(now) && wanted.isBefore(now.plus(WANTED_WITHIN_DAYS, ChronoUnit.DAYS))
            if (args.opening != null) takenSlotStart = args.wantedStart.takeUnless { near }
            if (wanted != null && near) fetchWanted(wanted) else fetchMonth()
        }

        /** The month a link's time is in, with that time picked; this month as usual when it can't be had any more. */
        private fun fetchWanted(wanted: Instant) {
            val thisMonth = visibleMonth
            visibleMonth = YearMonth.from(wanted.atZone(zone()))
            fetchJob?.cancel()
            fetchJob =
                viewModelScope.launch {
                    emitContent(slotsLoading = true)
                    val slots = loadSlots(visibleMonth) ?: return@launch
                    val available = offered(slots)
                    val slot = available.firstOrNull { startOf(it) == wanted }
                    if (slot == null && args.opening != null) {
                        takenSlotStart = args.wantedStart
                    } else if (slot == null && visibleMonth != thisMonth) {
                        visibleMonth = thisMonth
                        fetchMonth()
                        return@launch
                    }
                    monthSlots = slots
                    selectedDay = slot?.let(::localDateOf)?.dayOfMonth ?: availableDaysIn(visibleMonth, available).minOrNull()
                    selectedSlotStart = slot?.start
                    emitContent(slotsLoading = false)
                }
        }

        private fun startOf(slot: SlotDto): Instant? = runCatching { OffsetDateTime.parse(slot.start).toInstant() }.getOrNull()

        /** Only the times this person is free; null for anyone. The day and time picked stay when they still can. */
        fun selectHost(hostId: String?) {
            val visible = _state.value as? SlotPickerUiState.Content ?: return
            if (visible.slotsLoading || hostId == selectedHostId) return
            // Changing a returning customer's named choice needs a fresh tap on a time.
            args.opening?.initialHostId?.let { initial ->
                if (hostId != null && hosts.none { it.id == hostId }) return
                savedStateHandle["providerChoice.$initial"] = hostId.orEmpty()
                selectedSlotStart = null
            }
            val keepDay = args.waitlistService != null && hostId == null && selectedDay != null
            selectedHostId = hostId
            val available = availableDaysIn(visibleMonth, offered(monthSlots))
            if (!keepDay && selectedDay !in available) selectedDay = available.minOrNull()
            if (offered(monthSlots).none { it.start == selectedSlotStart }) selectedSlotStart = null
            emitContent(slotsLoading = false)
        }

        private fun offered(slots: List<SlotDto>): List<SlotDto> =
            selectedHostId?.let { id ->
                if (args.waitlistService != null && hosts.none { it.id == id }) emptyList() else slots.filter { id in it.hostIds.orEmpty() }
            } ?: slots

        fun retry() {
            if (this::args.isInitialized) fetchMonth()
        }

        fun selectDay(day: Int) {
            if (args.waitlistService != null && (_state.value as? SlotPickerUiState.Content)?.slotsLoading != false) return
            val repeated = day == selectedDay
            selectedDay = day
            selectedSlotStart = null
            emitContent(slotsLoading = false)
            if (!repeated && day !in availableDaysIn(visibleMonth, offered(monthSlots))) askFor(visibleMonth.atDay(day))
        }

        /**
         * A day with no time was tapped: the business learns which days people want, never who asked. Only a count, so
         * nothing here waits for it or fails with it.
         */
        private fun askFor(day: LocalDate) {
            if (args.oneOffToken != null) return
            viewModelScope.launch {
                repo.publicGetSlots(
                    slug = args.slug.orEmpty(),
                    eventTypeSlug = args.eventTypeSlug.orEmpty(),
                    from = day.minusDays(1).toString(),
                    to = day.plusDays(2).toString(),
                    tz = tzId,
                    asked = day.toString(),
                    durationMin = args.opening?.minutes,
                )
            }
        }

        fun selectSlot(slot: SlotDto) {
            if ((args.opening != null || args.oneOffToken != null) && !canChoose(slot)) return
            selectedEnd = slot.end.takeIf { args.oneOffToken != null }
            selectedSlotStart = slot.start
            takenSlotStart = null // selecting a new slot dismisses any prior taken-badge
            emitContent(slotsLoading = false)
        }

        /**
         * Frame 6: called when the 409 conflict response indicates the just-tapped
         * slot was taken by a race condition. Marks the slot with a "Just taken"
         * WARN badge + bottom toast, and clears the pending selection so the user
         * must pick again.
         */
        fun notifySlotTaken(startUtc: String) {
            takenSlotStart = startUtc
            selectedSlotStart = null
            emitContent(slotsLoading = false)
        }

        /** Clears the taken-slot badge (e.g. user navigated away or picked another slot). */
        fun clearTakenSlot() {
            takenSlotStart = null
            emitContent(slotsLoading = false)
        }

        fun selectTimezone(id: String) {
            if (id == tzId) return
            tzId = id
            selectedSlotStart = null
            fetchMonth()
        }

        fun showPreviousMonth() {
            if (!canGoPrevious()) return
            visibleMonth = visibleMonth.minusMonths(1)
            selectedDay = null
            selectedSlotStart = null
            fetchMonth()
        }

        fun showNextMonth() {
            visibleMonth = visibleMonth.plusMonths(1)
            selectedDay = null
            selectedSlotStart = null
            fetchMonth()
        }

        /** C8: scan forward up to a year for the first month with availability and jump to it. */
        fun seeNextAvailable() {
            fetchJob?.cancel()
            fetchJob =
                viewModelScope.launch {
                    emitContent(slotsLoading = true)
                    var month = visibleMonth.plusMonths(1)
                    repeat(MAX_FORWARD_MONTHS) {
                        val slots = loadSlots(month)
                        if (slots == null) {
                            // hard failure mid-scan — surface it and stop.
                            return@launch
                        }
                        val days = availableDaysIn(month, offered(slots))
                        if (days.isNotEmpty()) {
                            visibleMonth = month
                            monthSlots = slots
                            selectedDay = days.min()
                            selectedSlotStart = null
                            emitContent(slotsLoading = false)
                            return@launch
                        }
                        month = month.plusMonths(1)
                    }
                    // nothing in range — land on the next month so the empty card shows there.
                    visibleMonth = visibleMonth.plusMonths(1)
                    monthSlots = emptyList()
                    selectedDay = null
                    emitContent(slotsLoading = false)
                }
        }

        private fun keepPreferredDay(): Boolean {
            val day = args.preferredDay ?: return false
            return tzId == args.placeTimezone && visibleMonth == YearMonth.from(day) && selectedDay == day.dayOfMonth
        }

        private fun fetchMonth() {
            fetchJob?.cancel()
            fetchJob =
                viewModelScope.launch {
                    emitContent(slotsLoading = true)
                    val slots = loadSlots(visibleMonth)
                    if (slots == null) return@launch
                    monthSlots = slots
                    val available = availableDaysIn(visibleMonth, offered(slots))
                    if (args.oneOffToken != null && offered(slots).none { isSelected(it) }) {
                        selectedSlotStart = null
                    }
                    if (args.opening != null && selectedSlotStart != null && offered(slots).none { it.start == selectedSlotStart }) {
                        takenSlotStart = selectedSlotStart
                        selectedSlotStart = null
                    }
                    selectedDay =
                        when {
                            keepPreferredDay() -> selectedDay
                            selectedDay != null && selectedDay in available -> selectedDay
                            available.isNotEmpty() -> available.min()
                            else -> null
                        }
                    emitContent(slotsLoading = false)
                }
        }

        /**
         * Fetch a month's slots. Returns the slot list, or null on a hard failure
         * (after emitting [SlotPickerUiState.Error]). A `status:'paused'` page
         * resolves to an empty list (rendered as a calm no-availability state).
         */
        private suspend fun loadSlots(month: YearMonth): List<SlotDto>? {
            // Back from an unpaid checkout: its time is free again before the times are read.
            offers?.awaitReleases()
            val from = maxOf(month.atDay(1), LocalDate.now(zone())).toString()
            // Exclusive end: a date-only `to` parses server-side as UTC midnight, so the
            // last calendar day must be covered by sending the next day.
            val to = month.atEndOfMonth().plusDays(1).toString()
            val oneOff = args.oneOffToken
            return if (oneOff != null) {
                when (val r = repo.publicGetOneOff(oneOff, tzId, from, to)) {
                    is NetworkResult.Success -> {
                        currentCoroutineContext().ensureActive()
                        val service = args.oneOffService
                        if (service == null || service != r.data.eventType) {
                            _state.value = SlotPickerUiState.Error(LinkedOpening.OPENING_CHANGED)
                            return null
                        }
                        readHosts(r.data.hosts)
                        r.data.slots.filter { service.allowsLength(it.offeredMinutes()) }.distinctBy { it.start to it.end }
                    }
                    is NetworkResult.Failure -> {
                        _state.value = SlotPickerUiState.Error(decodeMessage(r.error))
                        null
                    }
                }
            } else {
                val asked = "page".takeUnless { opened }
                opened = true
                val service = args.eventTypeSlug.orEmpty()
                val result = repo.publicGetSlots(args.slug.orEmpty(), service, from, to, tzId, asked, args.opening?.minutes)
                currentCoroutineContext().ensureActive()
                otherWays(result, service)?.let { other ->
                    // Nobody was counted: the next read asks as the page opening again.
                    opened = false
                    _state.value = SlotPickerUiState.CannotBook(other)
                    return null
                }
                // The business can replace or reprice a listed service while its calendar is open.
                // Offer notices only for the active service and terms the customer actually saw.
                waitlistAvailable =
                    result is NetworkResult.Success && result.data.status == "active" &&
                    args.waitlistService != null && result.data.eventType == args.waitlistService
                val link = args.opening
                if (link != null && result is NetworkResult.Success) {
                    val slots = link.slots(result.data, service, selectedHostId)
                    if (slots == null) {
                        _state.value = link.changedState()
                    } else {
                        readHosts(result.data.hosts)
                    }
                    return slots
                }
                when (val r = result) {
                    is NetworkResult.Success -> {
                        readHosts(r.data.hosts)
                        if (r.data.status == STATUS_PAUSED) emptyList() else r.data.slots
                    }
                    is NetworkResult.Failure -> {
                        _state.value = SlotPickerUiState.Error(decodeMessage(r.error))
                        null
                    }
                }
            }
        }

        /** The service, or the page, was switched off or paused meanwhile: what else its business offers for it. */
        private suspend fun otherWays(
            answer: NetworkResult<PublicSlotsResponse>,
            service: String,
        ): OtherWays? =
            when (answer) {
                is NetworkResult.Success -> OtherWays.from(answer.data.otherWays)
                is NetworkResult.Failure ->
                    if (answer.error == NetworkError.NotFound) {
                        OtherWays.from(repo.publicOtherWays(args.slug.orEmpty(), service))
                    } else {
                        null
                    }
            }

        /** A changed roster must never turn a named request into consent to hear about anyone. */
        private fun readHosts(answered: List<BookableHostDto>) {
            hosts = answered
            if (args.waitlistService == null && answered.none { it.id == selectedHostId }) selectedHostId = null
        }

        private fun waitlistFor(day: LocalDate): WaitlistJoinArgs? {
            val service = args.waitlistService ?: return null
            val page = args.slug?.takeIf { it.isNotBlank() } ?: return null
            val slug = service.slug?.takeIf { it.isNotBlank() && it == args.eventTypeSlug } ?: return null
            val minutes = service.durations.ifEmpty { listOfNotNull(service.defaultDuration) }.filter { it > 0 }.minOrNull() ?: return null
            val price =
                service.priceText?.takeIf { it.isNotBlank() }
                    ?: service.priceCents?.takeIf { it > 0 && !service.currency.isNullOrBlank() }?.let {
                        MoneyAndFlag.formatPrice(it, service.currency)
                    }
            val provider = selectedHostId?.let { id -> providerChoice(args, id, hosts) ?: return null }
            return WaitlistJoinArgs(
                provider = provider,
                slug = page,
                eventTypeSlug = slug,
                serviceName = args.eventTypeName,
                hostName = args.hostName.orEmpty(),
                listedPrice = price,
                day = day,
                timezone = tzId,
                minimumMinutes = provider?.minutes ?: minutes,
                expectedEventTypeId = service.id?.takeIf { it.isNotBlank() } ?: return null,
                termsRevision = service.termsRevision,
            )
        }

        private fun emitContent(slotsLoading: Boolean) {
            if (!this::args.isInitialized) return
            val slots = offered(monthSlots)
            val available = availableDaysIn(visibleMonth, slots)
            val daySlots =
                selectedDay?.let { day ->
                    val date = visibleMonth.atDay(day)
                    slots.filter { localDateOf(it) == date }.sortedBy { it.start }
                }.orEmpty()
            // A notice that named a provider belongs to somebody on that list already. A plain link with a time doesn't.
            val named = args.waitsForProvider && args.opening?.openingRevision != null
            val canWaitlist = waitlistAvailable && !named && args.oneOffToken == null && !slotsLoading
            _state.value =
                SlotPickerUiState.Content(
                    eventTypeName = args.eventTypeName,
                    subLabel = subLabel(),
                    locationIcon = args.locationIcon,
                    pillar = args.pillar,
                    tzId = tzId,
                    tzLabel = tzLabel(),
                    detectedTimezone = args.detectedTimezone,
                    monthLabel = visibleMonth.format(MONTH_FORMAT),
                    daysInMonth = visibleMonth.lengthOfMonth(),
                    firstWeekdayIndex = visibleMonth.atDay(1).dayOfWeek.value % DAYS_IN_WEEK,
                    today = todayInVisibleMonth(),
                    availableDays = available,
                    selectedDay = selectedDay,
                    selectedDayHeading = selectedDay?.let { visibleMonth.atDay(it).format(DAY_HEADING_FORMAT) },
                    daySlots = daySlots,
                    selectedSlotStart = selectedSlotStart,
                    showLengths = args.oneOffToken != null,
                    selectedEnd = selectedEnd.takeIf { args.oneOffToken != null && selectedSlotStart != null },
                    monthHasAvailability = available.isNotEmpty(),
                    nextMonthLabel = visibleMonth.plusMonths(1).month.getDisplayName(TextStyle.FULL, Locale.US),
                    canGoPreviousMonth = canGoPrevious(),
                    slotsLoading = slotsLoading,
                    takenSlotStart = takenSlotStart,
                    hosts = hosts,
                    selectedHostId = selectedHostId,
                    showsPlaceTimes = showsPlaceTimes(),
                    canWaitlist = canWaitlist,
                    waitsForProvider = args.waitsForProvider,
                    openingGone = args.openingGone,
                    offer = if (slotsLoading) null else args.waitlistOffer(selectedHostId, selectedSlotStart ?: takenSlotStart),
                    waitlist =
                        if (canWaitlist && daySlots.none { it.start != takenSlotStart }) {
                            selectedDay?.let { waitlistFor(visibleMonth.atDay(it)) }
                        } else {
                            null
                        },
                )
        }

        /** The times stand in the place's clock, and it isn't the one here. */
        private fun showsPlaceTimes(): Boolean {
            if (tzId != args.placeTimezone) return false
            val at = Instant.now()
            val here = runCatching { ZoneId.of(args.detectedTimezone) }.getOrDefault(ZoneId.systemDefault())
            return zone().rules.getOffset(at) != here.rules.getOffset(at)
        }

        /** The chosen slot object (for the hand-off), resolved from the stored UTC start. */
        fun selectedSlot(): SlotDto? =
            monthSlots.firstOrNull { isSelected(it) && ((args.opening == null && args.oneOffToken == null) || canChoose(it)) }

        private fun isSelected(slot: SlotDto): Boolean =
            slot.start == selectedSlotStart && (args.oneOffToken == null || slot.end == selectedEnd)

        private fun canChoose(slot: SlotDto): Boolean {
            val content = _state.value as? SlotPickerUiState.Content ?: return false
            if (selectedHostId != null && hosts.none { it.id == selectedHostId }) return false
            return !content.slotsLoading && slot in content.daySlots && startOf(slot)?.isAfter(Instant.now()) == true
        }

        private fun zone(): ZoneId = runCatching { ZoneId.of(tzId) }.getOrDefault(ZoneId.systemDefault())

        private fun canGoPrevious(): Boolean = visibleMonth.isAfter(YearMonth.now(zone()))

        private fun todayInVisibleMonth(): Int? {
            val now = LocalDate.now(zone())
            return if (YearMonth.from(now) == visibleMonth) now.dayOfMonth else null
        }

        private fun availableDaysIn(
            month: YearMonth,
            slots: List<SlotDto>,
        ): Set<Int> = slots.mapNotNull { localDateOf(it)?.takeIf { d -> YearMonth.from(d) == month }?.dayOfMonth }.toSet()

        private fun localDateOf(slot: SlotDto): LocalDate? = localDateTimeOf(slot)?.toLocalDate()

        private fun localDateTimeOf(slot: SlotDto): LocalDateTime? {
            val raw = slot.startLocal ?: slot.start
            return runCatching { LocalDateTime.parse(raw) }
                .recoverCatching { OffsetDateTime.parse(raw).toLocalDateTime() }
                .recoverCatching { Instant.parse(raw).atZone(zone()).toLocalDateTime() }
                .getOrNull()
        }

        private fun subLabel(): String {
            if (args.oneOffToken != null) {
                val minutes =
                    monthSlots.firstOrNull { isSelected(it) }?.offeredMinutes()
                        ?: monthSlots.mapNotNull { it.offeredMinutes() }.distinct().singleOrNull()
                return minutes?.let(::durationLabel) ?: "Choose an offered time"
            }
            val duration = durationLabel(args.durationMin)
            val host = args.hostName?.takeIf { it.isNotBlank() }
            val detail = if (host != null) "$duration · with $host" else duration
            val terms = args.opening?.providerTerms
            return if (terms?.price != null) "$detail\n${terms.price} · ${terms.pay}" else detail
        }

        private fun tzLabel(): String =
            runCatching {
                ZonedDateTime.now(zone()).format(TZ_ABBREV_FORMAT).takeIf { it.isNotBlank() && !it.startsWith("GMT") }
            }.getOrNull() ?: tzId.substringAfterLast('/').replace('_', ' ')

        private fun decodeMessage(error: NetworkError): String =
            (errors.decode(error) as? SchedulingError.Generic)?.message
                ?: "We couldn't load times right now. Check your connection and try again."

        private companion object {
            const val STATUS_PAUSED = "paused"

            /** A link's time further off than this is not looked up: nobody books past a year ahead. */
            const val WANTED_WITHIN_DAYS = 366L
            const val DAYS_IN_WEEK = 7
            const val MAX_FORWARD_MONTHS = 12
            val MONTH_FORMAT: DateTimeFormatter = DateTimeFormatter.ofPattern("MMMM yyyy", Locale.US)
            val DAY_HEADING_FORMAT: DateTimeFormatter = DateTimeFormatter.ofPattern("EEEE, MMM d", Locale.US)
            val TZ_ABBREV_FORMAT: DateTimeFormatter = DateTimeFormatter.ofPattern("zzz", Locale.US)
        }
    }

/**
 * C6 render state. [Content] keeps the summary header + month calendar visible
 * across loading (skeleton slots) / loaded / paused / no-availability — the
 * design never blanks the chrome. [Error] is the retryable hard-failure
 * fallback.
 */
sealed interface SlotPickerUiState {
    data object Loading : SlotPickerUiState

    /** It can't be booked now, and its business offers something else for it. */
    data class CannotBook(
        val other: OtherWays,
    ) : SlotPickerUiState

    @Suppress("LongParameterList")
    data class Content(
        val eventTypeName: String,
        val subLabel: String,
        val locationIcon: PantopusIcon,
        val pillar: SchedulingPillar,
        val tzId: String,
        val tzLabel: String,
        val detectedTimezone: String,
        val monthLabel: String,
        val daysInMonth: Int,
        val firstWeekdayIndex: Int,
        val today: Int?,
        val availableDays: Set<Int>,
        val selectedDay: Int?,
        val selectedDayHeading: String?,
        val daySlots: List<SlotDto>,
        val selectedSlotStart: String?,
        val monthHasAvailability: Boolean,
        val nextMonthLabel: String,
        val canGoPreviousMonth: Boolean,
        val slotsLoading: Boolean,
        /**
         * Frame 2 (Composing): true while a collective-intersect fetch is in
         * progress and the Business/Home pillar composes member availability.
         * Renders the avatar-cluster caption + ComposedPill above the skeleton.
         */
        val isComposing: Boolean = false,
        val selectedEnd: String? = null,
        val showLengths: Boolean = false,
        /**
         * Frame 5 (ComposedEmpty): true when this is a Home/Business collective
         * booking and the intersection of member calendars yields no overlap in
         * the selected window. Renders a framed EmptyCard with the member
         * free/busy cluster.
         */
        val isComposedEmpty: Boolean = false,
        /**
         * Frame 5 (DST hint): non-null when a DST transition falls within the
         * current visible month and the user should be informed that shown times
         * are adjusted. Displayed as an INFO banner below the timezone chip.
         */
        val dstHint: String? = null,
        /** A visit's times in its place's clock, seen from another one: the page says so. */
        val showsPlaceTimes: Boolean = false,
        /**
         * Frame 6 (Slot just taken): the UTC start string of a slot that was
         * selected but taken by a race condition. Renders a strikethrough +
         * "Just taken" WARN pill on that slot row and a floating bottom toast.
         */
        val takenSlotStart: String? = null,
        /** Who the customer may ask for; empty when there is nobody to choose between. */
        val hosts: List<BookableHostDto> = emptyList(),
        /** Null: anyone. */
        val selectedHostId: String? = null,
        val canWaitlist: Boolean = false,
        val waitsForProvider: Boolean = false,
        val openingGone: Boolean = false,
        val waitlist: WaitlistJoinArgs? = null,
        val offer: WaitlistOfferQuery? = null,
    ) : SlotPickerUiState

    /** A notice's person or service is no longer offered; the page opens the ordinary times instead. */
    data object OpeningGone : SlotPickerUiState

    data class Error(
        val message: String,
    ) : SlotPickerUiState
}

private fun LinkedOpening.changedState(): SlotPickerUiState =
    if (openingRevision == null) SlotPickerUiState.Error(changedMessage) else SlotPickerUiState.OpeningGone

private fun providerChoice(
    args: SlotPickerArgs,
    id: String,
    hosts: List<BookableHostDto>,
): WaitlistProvider? {
    val service = args.waitlistService?.takeIf { args.waitsForProvider } ?: return null
    val person = hosts.singleOrNull { it.id == id }?.takeIf { it.name.isNotBlank() }
    val actor = args.waitlistActor
    val minutes = args.durationMin
    val offered = service.durations.ifEmpty { listOfNotNull(service.defaultDuration) }
    val reviewed = !service.priceText.isNullOrBlank() && !service.termsRevision.isNullOrBlank()
    if (person == null || actor.isNullOrBlank() || id.isBlank()) return null
    if (!reviewed || minutes == null || minutes !in offered) return null
    return WaitlistProvider(actor, id, person.name, minutes)
}

private fun SlotPickerArgs.waitlistOffer(
    selected: String?,
    selectedTime: String?,
): WaitlistOfferQuery? {
    val linked = opening?.takeIf { waitsForProvider } ?: return null
    val revision = linked.openingRevision ?: return null
    if (selected == null || selected != linked.initialHostId || waitlistActor.isNullOrBlank()) return null
    val sameTime = runCatching { Instant.parse(selectedTime) == Instant.parse(wantedStart) }.getOrDefault(false)
    return if (sameTime) {
        WaitlistOfferQuery(waitlistActor, linked.serviceId, selected, wantedStart.orEmpty(), linked.minutes, revision)
    } else {
        null
    }
}
