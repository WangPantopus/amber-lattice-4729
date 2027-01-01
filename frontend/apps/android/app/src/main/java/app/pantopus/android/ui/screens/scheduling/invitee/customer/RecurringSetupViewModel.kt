@file:Suppress("PackageNaming", "TooManyFunctions", "MagicNumber")

package app.pantopus.android.ui.screens.scheduling.invitee.customer

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.scheduling.CreateRecurringRequest
import app.pantopus.android.data.api.models.scheduling.RecurringBookingsResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.scheduling.SchedulingOwner
import app.pantopus.android.data.scheduling.SchedulingRepository
import app.pantopus.android.ui.screens.scheduling.invitee.edge.parseInstant
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.time.DayOfWeek
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.TemporalAdjusters
import java.util.Locale
import java.util.UUID
import javax.inject.Inject

/**
 * D12 — Recurring / multi-session setup (host-side). One decision lays down many
 * linked bookings via `POST /bookings/recurring` (1–52 sessions). The arg-less
 * A0 route means the screen resolves the user's event type itself (Personal
 * owner), generates the session start times from the chosen pattern, and on
 * confirm reports the booked vs. conflicted sessions — the partial-series path
 * the design calls out ("we can book 4 of 6").
 */
@HiltViewModel
class RecurringSetupViewModel
    @Inject
    constructor(
        private val repo: SchedulingRepository,
    ) : ViewModel() {
        private val zone: ZoneId = ZoneId.systemDefault()

        private val _load = MutableStateFlow<RecurringLoadState>(RecurringLoadState.Loading)
        val load: StateFlow<RecurringLoadState> = _load.asStateFlow()

        private val _config = MutableStateFlow(RecurringConfig())
        val config: StateFlow<RecurringConfig> = _config.asStateFlow()

        private val _occurrences = MutableStateFlow<List<RecurrenceOccurrence>>(emptyList())
        val occurrences: StateFlow<List<RecurrenceOccurrence>> = _occurrences.asStateFlow()

        private val _submit = MutableStateFlow<RecurringSubmitState>(RecurringSubmitState.Idle)
        val submit: StateFlow<RecurringSubmitState> = _submit.asStateFlow()

        private var started = false

        fun start() {
            if (started) return
            started = true
            loadEventType()
        }

        fun loadEventType() {
            viewModelScope.launch {
                _load.value = RecurringLoadState.Loading
                when (val r = repo.getEventTypes(SchedulingOwner.Personal)) {
                    is NetworkResult.Success -> {
                        val services =
                            r.data.eventTypes.mapNotNull { event ->
                                val duration = event.defaultDuration ?: return@mapNotNull null
                                if (event.isActive != true || duration <= 0) return@mapNotNull null
                                RecurringService(event.id, "${event.name} · $duration min")
                            }
                        if (services.isEmpty()) {
                            _load.value = RecurringLoadState.Empty
                        } else {
                            _load.value = RecurringLoadState.Loaded(services, services.singleOrNull())
                            recompute()
                        }
                    }
                    is NetworkResult.Failure -> _load.value = RecurringLoadState.Error("Couldn't load your event types.")
                }
            }
        }

        fun selectService(service: RecurringService) {
            val current = _load.value as? RecurringLoadState.Loaded ?: return
            if (service !in current.services) return
            resetSubmit()
            if (_submit.value == RecurringSubmitState.Idle) _load.value = current.copy(selected = service)
        }

        fun setRepeat(repeat: RecurrenceRepeat) = update { it.copy(repeat = repeat) }

        /** Advance from configure step → Frame 4 review state. */
        fun review() {
            if (_submit.value != RecurringSubmitState.Idle) return
            if ((_load.value as? RecurringLoadState.Loaded)?.selected == null) return
            val occs = _occurrences.value
            if (occs.isEmpty()) return
            _submit.value = RecurringSubmitState.Reviewing(reviewOccurrences = occs)
        }

        /** Remove one occurrence from the Frame 4 recap before confirming. */
        fun removeOccurrence(occ: RecurrenceOccurrence) {
            val reviewing = _submit.value as? RecurringSubmitState.Reviewing ?: return
            val updated = reviewing.reviewOccurrences.filter { it != occ }
            if (updated.isEmpty()) {
                // Removing all items goes back to configure
                _submit.value = RecurringSubmitState.Idle
            } else {
                _submit.value = RecurringSubmitState.Reviewing(reviewOccurrences = updated)
            }
        }

        /** Go back from Frame 4 review to the configure step. */
        fun backFromReview() {
            if (_submit.value !is RecurringSubmitState.Reviewing) return
            _submit.value = RecurringSubmitState.Idle
        }

        fun setWeekday(index: Int) = update { it.copy(weekdayIndex = index) }

        fun setCount(count: Int) = update { it.copy(count = count.coerceIn(MIN_SESSIONS, MAX_SESSIONS)) }

        fun stepCount(delta: Int) = setCount(_config.value.count + delta)

        fun stepTime(deltaMinutes: Int) =
            update {
                val raw = it.startMinutes + deltaMinutes
                val wrapped = ((raw % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES
                it.copy(startMinutes = wrapped)
            }

        private fun update(transform: (RecurringConfig) -> RecurringConfig) {
            // A refused series is editable immediately. Saving and uncertain receipts stay locked.
            resetSubmit()
            if (_submit.value != RecurringSubmitState.Idle) return
            _config.value = transform(_config.value)
            recompute()
        }

        private fun recompute() {
            val cfg = _config.value
            val time = LocalTime.of(cfg.startMinutes / 60, cfg.startMinutes % 60)
            val now = LocalDateTime.now(zone)
            val chosen = now.toLocalDate().with(TemporalAdjusters.nextOrSame(dayOfWeek(cfg.weekdayIndex)))
            val first = if (chosen.atTime(time).isAfter(now)) chosen else chosen.plusWeeks(1)
            val visits = mutableListOf<RecurrenceOccurrence>()
            for (step in 0L until cfg.count.toLong()) {
                val date =
                    when (cfg.repeat) {
                        RecurrenceRepeat.Weekly -> first.plusWeeks(step)
                        RecurrenceRepeat.Biweekly -> first.plusWeeks(2 * step)
                        RecurrenceRepeat.Monthly -> first.plusMonths(step)
                    }
                if (cfg.repeat == RecurrenceRepeat.Monthly && date.dayOfMonth != first.dayOfMonth) {
                    return dateProblem("That date is missing in a shorter month. Choose another first day or repeat interval.")
                }
                val local = date.atTime(time)
                val offset =
                    zone.rules.getValidOffsets(local).singleOrNull()
                        ?: return dateProblem("The clocks change on ${date.format(DATE_FORMAT)}. Choose another day or time.")
                visits +=
                    RecurrenceOccurrence(
                        startUtc = local.toInstant(offset).toString(),
                        dateLabel = date.format(DATE_FORMAT),
                        timeLabel = time.format(TIME_FORMAT),
                    )
            }
            _config.value = cfg.copy(dateProblem = null)
            _occurrences.value = visits
        }

        private fun dateProblem(message: String) {
            _config.value = _config.value.copy(dateProblem = message)
            _occurrences.value = emptyList()
        }

        fun confirm() {
            val service = (_load.value as? RecurringLoadState.Loaded)?.selected ?: return
            val submitted = (_submit.value as? RecurringSubmitState.Reviewing)?.reviewOccurrences ?: return
            val sessions = submitted.map { it.startUtc }
            if (sessions.isEmpty()) return
            _submit.value = RecurringSubmitState.Saving
            viewModelScope.launch {
                val body =
                    CreateRecurringRequest(
                        eventTypeId = service.id,
                        sessions = sessions,
                        clientRequestId = UUID.randomUUID().toString(),
                        inviteeTimezone = zone.id,
                    )
                _submit.value =
                    when (val r = repo.createRecurringBookings(SchedulingOwner.Personal, body)) {
                        is NetworkResult.Success -> receipt(submitted, r.data)
                        is NetworkResult.Failure -> {
                            val status = r.error.code
                            if (status == null || status >= 500 || status == 408) {
                                receipt(submitted, null)
                            } else {
                                RecurringSubmitState.Error("Check the dates and your calendar before trying again.")
                            }
                        }
                    }
            }
        }

        // Only the submitted dates belong on the receipt, including after a skip.
        private fun receipt(
            submitted: List<RecurrenceOccurrence>,
            response: RecurringBookingsResponse?,
        ): RecurringSubmitState.Result {
            val visits = submitted.map { it.copy(status = outcome(it.startUtc, response)) }
            _occurrences.value = visits
            return RecurringSubmitState.Result(
                created = visits.count { it.status == OccurrenceStatus.Confirmed },
                requested = visits.size,
                failed = visits.filter { it.status == OccurrenceStatus.Failed },
            )
        }

        private fun outcome(
            start: String,
            response: RecurringBookingsResponse?,
        ): OccurrenceStatus {
            val booking = response?.created?.firstOrNull { it.startAt?.let { at -> sameInstant(at, start) } == true }
            val failure = response?.failed?.firstOrNull { it.start?.let { at -> sameInstant(at, start) } == true }
            if (failure != null) {
                val taken = setOf("SLOT_UNAVAILABLE", "SLOT_CONFLICT", "SLOT_TAKEN", "SLOT_FULL", "HOST_UNAVAILABLE")
                return if (booking == null && failure.error in taken) OccurrenceStatus.Failed else OccurrenceStatus.Unknown
            }
            return when (booking?.status) {
                "confirmed" -> OccurrenceStatus.Confirmed
                "pending" -> OccurrenceStatus.Pending
                else -> OccurrenceStatus.Unknown
            }
        }

        fun resetSubmit() {
            if (_submit.value is RecurringSubmitState.Error) _submit.value = RecurringSubmitState.Idle
        }

        private fun sameInstant(
            a: String,
            b: String,
        ): Boolean {
            val ia = parseInstant(a) ?: return a == b
            val ib = parseInstant(b) ?: return a == b
            return ia == ib
        }

        private fun dayOfWeek(index: Int): DayOfWeek =
            // 0 = Sunday … 6 = Saturday
            when (index) {
                0 -> DayOfWeek.SUNDAY
                else -> DayOfWeek.of(index)
            }

        /** First / last date label for the summary range. */
        fun rangeLabel(): String {
            val occ = _occurrences.value
            val first = occ.firstOrNull()?.let { parseInstant(it.startUtc)?.atZone(zone)?.format(DATE_FORMAT) }
            val last = occ.lastOrNull()?.let { parseInstant(it.startUtc)?.atZone(zone)?.format(DATE_FORMAT) }
            return if (first != null && last != null) "$first – $last" else ""
        }

        fun patternLabel(): String {
            val cfg = _config.value
            if (cfg.repeat == RecurrenceRepeat.Monthly) return cfg.repeat.label
            val day = dayOfWeek(cfg.weekdayIndex).getDisplayName(java.time.format.TextStyle.SHORT, Locale.US)
            return "${cfg.repeat.label} · $day"
        }

        val zoneLabel: String get() = zone.id

        fun timeLabel(): String = LocalTime.of(_config.value.startMinutes / 60, _config.value.startMinutes % 60).format(TIME_FORMAT)

        private companion object {
            const val MIN_SESSIONS = 1
            const val MAX_SESSIONS = 52
            const val DAY_MINUTES = 24 * 60
            val DATE_FORMAT: DateTimeFormatter = DateTimeFormatter.ofPattern("EEE, MMM d, yyyy", Locale.US)
            val TIME_FORMAT: DateTimeFormatter = DateTimeFormatter.ofPattern("h:mm a", Locale.US)
        }
    }
