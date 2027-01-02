@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.scheduling.bookings

import androidx.compose.runtime.Immutable
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.scheduling.SchedulingOwner
import app.pantopus.android.data.scheduling.SchedulingRepository
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import javax.inject.Inject

private fun SavedStateHandle.business(): SchedulingOwner.Business? =
    SchedulingOwner.fromRoute(
        get(SchedulingRoutes.ARG_OWNER_KIND),
        get(SchedulingRoutes.ARG_OWNER_ID),
    ) as? SchedulingOwner.Business

sealed interface MyDayPhase {
    data object Loading : MyDayPhase

    data class Loaded(val day: MyDay) : MyDayPhase

    data object Denied : MyDayPhase

    data object Failed : MyDayPhase
}

@Immutable
data class MyDayUiState(
    val now: Instant = Instant.now(),
    val zone: ZoneId = ZoneId.systemDefault(),
    /** The day picked; null follows today. */
    val picked: LocalDate? = null,
    val phase: MyDayPhase = MyDayPhase.Loading,
) {
    val today: LocalDate get() = now.atZone(zone).toLocalDate()
    val day: LocalDate get() = picked ?: today

    /** A day after today: its first visit is "First", not "Next". */
    val isLaterDay: Boolean get() = day > today
    val loaded: MyDay? get() = (phase as? MyDayPhase.Loaded)?.day
    val upcoming: MyDayRow? get() = loaded?.upcoming(now)
}

/**
 * My day: the signed-in person's own visits at one business, and the other time they are busy. It follows today until a
 * day is picked. A day that can't be read, or may not be any more, leaves nothing of itself on screen.
 */
@HiltViewModel
class MyDayViewModel
    @Inject
    constructor(
        repo: SchedulingRepository,
        auth: AuthRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val business = savedStateHandle.business()
        private val reader = MyDayReader(business, repo, auth)
        private val _state = MutableStateFlow(MyDayUiState())
        val state: StateFlow<MyDayUiState> = _state.asStateFlow()
        private var reads = 0

        init {
            viewModelScope.launch {
                auth.state.collect { if (!reader.isSamePerson()) end(MyDayPhase.Denied) }
            }
        }

        fun move(days: Long) = show(_state.value.day.plusDays(days))

        fun show(day: LocalDate) =
            _state.update { if (day == it.day) it else it.copy(picked = day, phase = MyDayPhase.Loading) }

        fun showToday() {
            tick()
            _state.update {
                it.copy(picked = null, phase = if (it.day == it.today) it.phase else MyDayPhase.Loading)
            }
        }

        /** Nothing of the day stays while the app is away: the seat may be gone by the time it is back. */
        fun clear() = end(MyDayPhase.Loading)

        private fun end(phase: MyDayPhase) {
            reads += 1
            _state.update { it.copy(phase = phase) }
        }

        /** The clock went on: "Next" moves, midnight brings the new day, and the phone may be in another time zone. */
        private fun tick() {
            val here = ZoneId.systemDefault()
            _state.update {
                it.copy(now = Instant.now(), zone = here, phase = if (here == it.zone) it.phase else MyDayPhase.Loading)
            }
        }

        /** Asked for by the person: a page that had nothing to show says that it is trying. */
        fun refresh() {
            _state.update { if (it.loaded == null) it.copy(phase = MyDayPhase.Loading) else it }
            viewModelScope.launch { read() }
        }

        /** The day on screen stays while it is read again. */
        suspend fun read() {
            tick()
            reads += 1
            val mine = reads
            val asked = _state.value
            if (asked.loaded != null && asked.loaded?.date != asked.day) _state.update { it.copy(phase = MyDayPhase.Loading) }
            val answer = reader.read(asked.day, asked.zone)
            _state.update {
                if (mine != reads || it.day != asked.day || it.zone != asked.zone) return@update it
                it.copy(
                    phase =
                        when (answer) {
                            is MyDayAnswer.Day -> MyDayPhase.Loaded(answer.day)
                            MyDayAnswer.Denied -> MyDayPhase.Denied
                            MyDayAnswer.Missing, MyDayAnswer.Failed -> MyDayPhase.Failed
                        },
                )
            }
        }

        fun visitRoute(row: MyDayRow): String? {
            val date = _state.value.loaded?.date ?: return null
            return business?.let { SchedulingRoutes.myDayVisit(it.businessUserId, row.id, date, row.start, row.end) }
        }

        fun busyRoute(): String = SchedulingRoutes.blockOffTime(_state.value.day)
    }

sealed interface MyDayVisitPhase {
    data object Checking : MyDayVisitPhase

    /** [checked] is when the server last said so; [isOld] once a read after that failed. */
    data class Shown(val row: MyDayRow, val checked: Instant, val isOld: Boolean) : MyDayVisitPhase

    /** Moved, canceled, or somebody else's now. */
    data object Changed : MyDayVisitPhase

    data object Denied : MyDayVisitPhase

    data object Failed : MyDayVisitPhase
}

/**
 * One visit, asked for again and again while its page is open. Once it was read, its place stays through a lost signal or a
 * failed read, in memory alone: somebody on the way loses the signal all the time. A clear no takes it away at once.
 */
@HiltViewModel
class MyDayVisitViewModel
    @Inject
    constructor(
        repo: SchedulingRepository,
        auth: AuthRepository,
        network: NetworkMonitor,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val reader = MyDayReader(savedStateHandle.business(), repo, auth)
        private val id: String = savedStateHandle.get<String>(SchedulingRoutes.ARG_BOOKING_ID).orEmpty()
        private val start: Instant = savedStateHandle.instant(SchedulingRoutes.ARG_START)
        val end: Instant = savedStateHandle.instant(SchedulingRoutes.ARG_END)
        val zone: ZoneId = ZoneId.systemDefault()

        /** The day it was opened from. */
        val date: LocalDate =
            savedStateHandle
                .get<String>(SchedulingRoutes.ARG_DATE)
                ?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: start.atZone(zone).toLocalDate()

        private val _phase = MutableStateFlow<MyDayVisitPhase>(MyDayVisitPhase.Checking)
        val phase: StateFlow<MyDayVisitPhase> = _phase.asStateFlow()
        private var reads = 0

        init {
            viewModelScope.launch {
                auth.state.collect { if (!reader.isSamePerson()) end(MyDayVisitPhase.Denied) }
            }
            // Back with the signal: the first good answer decides again.
            viewModelScope.launch {
                network.isOnline.drop(1).collect { online -> if (online) read() }
            }
        }

        /** The address goes as soon as the page is left. */
        fun clear() = end(MyDayVisitPhase.Checking)

        private fun end(phase: MyDayVisitPhase) {
            reads += 1
            _phase.value = phase
        }

        /** Asked for by the person: a page that had nothing to show says that it is trying. */
        fun refresh() {
            if (_phase.value !is MyDayVisitPhase.Shown) _phase.value = MyDayVisitPhase.Checking
            viewModelScope.launch { read() }
        }

        suspend fun read() {
            reads += 1
            val mine = reads
            val answer = reader.read(date, zone, id)
            if (mine != reads) return
            _phase.update { shown ->
                when (answer) {
                    is MyDayAnswer.Day ->
                        answer.day.rows
                            .firstOrNull { it.id == id && it.visit != null && it.start == start && it.end == end }
                            ?.let { MyDayVisitPhase.Shown(it, checked = Instant.now(), isOld = false) } ?: MyDayVisitPhase.Changed
                    MyDayAnswer.Denied -> MyDayVisitPhase.Denied
                    MyDayAnswer.Missing -> MyDayVisitPhase.Changed
                    MyDayAnswer.Failed -> (shown as? MyDayVisitPhase.Shown)?.copy(isOld = true) ?: MyDayVisitPhase.Failed
                }
            }
        }

        private fun SavedStateHandle.instant(key: String): Instant = Instant.ofEpochMilli(get<String>(key)?.toLongOrNull() ?: 0L)
    }
