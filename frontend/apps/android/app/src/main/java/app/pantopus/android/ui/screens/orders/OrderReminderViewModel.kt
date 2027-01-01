@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.orders

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.orders.OrderReminderAnswerDto
import app.pantopus.android.data.api.models.orders.OrderReminderDto
import app.pantopus.android.data.api.models.orders.OrderReminderRequest
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.data.orders.commerceInstant
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import javax.inject.Inject

data class OrderReminderProblem(
    val words: String,
    val canRetry: Boolean = false,
    /** The server's code, when it was the one that said no. */
    val code: String? = null,
) {
    /** "Choose how often, a day, and an end within 90 days.": the end is what it is about. */
    val isAboutEnd: Boolean get() = code == "REMINDER_TERMS"
}

data class OrderReminderUi(
    /** Null until it was read; a read that failed shows nothing of this. */
    val answer: OrderReminderAnswerDto? = null,
    val choosing: Boolean = false,
    /** Keep the version seen at Choose, including null, when the order refreshes. */
    val editVersion: String? = null,
    val every: Int = 7,
    /** 1 is Monday. */
    val weekday: Int = 1,
    /** Null: as late as it may be. */
    val endsOn: String? = null,
    val busy: Boolean = false,
    val problem: OrderReminderProblem? = null,
    /** "That was the last one." */
    val ended: Boolean = false,
    /** The person's own reminders, shown with the refusal at five. */
    val five: List<OrderReminderDto> = emptyList(),
) {
    /** What the card shows: nothing unless the server says this order can have one. */
    val shown: OrderReminderAnswerDto? get() = answer?.takeIf { it.can && it.offer != null }

    private val reminder: OrderReminderDto? get() = shown?.reminder

    /** Changing only the end keeps the date that comes next. */
    private val keeps: Boolean get() = reminder?.let { it.everyDays == every && it.weekday == weekday } == true

    /** The first date this choice gives; null where a paused one keeps its own. */
    val firstDate: String? get() = if (keeps) reminder?.nextOn else shown?.offer?.firstOn?.get("$every")?.get("$weekday")

    val latestEnd: String get() = shown?.offer?.latestEnd.orEmpty()

    val chosenEnd: String get() = endsOn ?: latestEnd

    /** Under the choice: when the first notice would come. */
    val firstLine: String
        get() {
            val first = firstDate
            if (reminder?.isPaused == true || first == null) return "It stays paused until you resume it."
            return "${if (keeps) "Next" else "First"} notice: ${reminderDay(first)}"
        }
}

/** "Friday, January 8, 2027", as the server's own lines say it. */
fun reminderDay(day: String): String =
    runCatching { LocalDate.parse(day).format(DateTimeFormatter.ofPattern("EEEE, MMMM d, yyyy", Locale.US)) }.getOrDefault(day)

/**
 * "Remind me to order this again" (docs/product/order-again-reminder/api.md) on the page of a picked-up order: what was chosen,
 * one change at a time, and the refusals. Every answer is the whole state, so the card shows what came back. After a lost
 * answer the very same request is sent again: the server takes it as one.
 */
@HiltViewModel
class OrderReminderViewModel
    @Inject
    constructor(
        private val orders: StorefrontOrdersRepository,
        saved: SavedStateHandle,
    ) : ViewModel() {
        private val orderId: String = saved.get<String>(ORDER_TRACKER_ID_KEY).orEmpty()

        private val _ui = MutableStateFlow(OrderReminderUi())
        val ui: StateFlow<OrderReminderUi> = _ui.asStateFlow()

        private var lastTry: (suspend () -> NetworkResult<OrderReminderAnswerDto>)? = null
        private var hasDay = false

        /** Counts the changes sent, so a read that started before one is dropped. */
        private var changes = 0

        /** The day of the week they picked it up, where the shop is: the day they are likely to want again. */
        fun pickedUp(
            completedAt: String?,
            zone: String?,
        ) {
            if (hasDay) return
            hasDay = true
            val where = zone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()
            val day = (commerceInstant(completedAt) ?: Instant.now()).atZone(where).dayOfWeek.value
            _ui.update { it.copy(weekday = day) }
        }

        fun read() {
            if (_ui.value.busy) return
            val before = changes
            viewModelScope.launch {
                val result = orders.reorderReminder(orderId)
                if (_ui.value.busy || changes != before) return@launch
                if (result is NetworkResult.Success) {
                    _ui.update { it.copy(answer = result.data) }
                } else if (result is NetworkResult.Failure && result.error.code == NOT_FOUND) {
                    // The order isn't theirs to see any more.
                    _ui.update { it.copy(answer = null, choosing = false) }
                }
            }
        }

        fun choose() =
            _ui.update {
                val now = it.shown?.reminder
                it.copy(
                    choosing = true,
                    editVersion = it.answer?.version,
                    every = now?.everyDays ?: it.every,
                    weekday = now?.weekday ?: it.weekday,
                    // Without one, the end starts as late as it may be again: an old one is often before the first date.
                    endsOn = now?.endsOn,
                    problem = null,
                    ended = false,
                    five = emptyList(),
                )
            }

        fun cancel() = _ui.update { it.copy(choosing = false, problem = null, five = emptyList()) }

        fun every(days: Int) = _ui.update { it.copy(every = days, problem = it.problemAfterAnEdit(days != it.every)) }

        fun day(weekday: Int) = _ui.update { it.copy(weekday = weekday, problem = it.problemAfterAnEdit(weekday != it.weekday)) }

        fun until(day: String) =
            _ui.update {
                val another = day != it.chosenEnd
                it.copy(endsOn = day, problem = it.problemAfterAnEdit(another)?.takeUnless { p -> another && p.isAboutEnd })
            }

        /** "Try again" sends what was asked before, so it goes once the choice is another. */
        private fun OrderReminderUi.problemAfterAnEdit(another: Boolean) = problem?.takeUnless { another && it.canRetry }

        fun remind() {
            val ui = _ui.value
            val request = OrderReminderRequest(ui.every, ui.weekday, ui.chosenEnd, ui.editVersion)
            act { orders.setReorderReminder(orderId, request) }
        }

        fun skip() {
            val next = _ui.value.shown?.reminder?.nextOn ?: return
            act { orders.skipReorderReminder(orderId, next) }
        }

        fun pause() = act { orders.pauseReorderReminder(orderId) }

        fun resume() = act { orders.resumeReorderReminder(orderId) }

        fun end() = act { orders.endReorderReminder(orderId) }

        /** "Try again": the very same request. */
        fun tryAgain() {
            lastTry?.let(::act)
        }

        private fun act(send: suspend () -> NetworkResult<OrderReminderAnswerDto>) {
            if (_ui.value.busy) return
            lastTry = send
            changes++
            _ui.update { it.copy(busy = true, problem = null, ended = false, five = emptyList()) }
            viewModelScope.launch {
                // Once pressed it is sent, also when the page is left meanwhile.
                when (val result = withContext(NonCancellable) { send() }) {
                    is NetworkResult.Success ->
                        _ui.update { it.copy(answer = result.data, busy = false, choosing = false, ended = result.data.ended) }

                    is NetworkResult.Failure -> refused(result.error)
                }
            }
        }

        private suspend fun refused(error: NetworkError) {
            val status = error.code
            if (status == null || status !in REFUSALS || status == TIMED_OUT) {
                _ui.update { it.copy(busy = false, problem = OrderReminderProblem(AGAIN, canRetry = true)) }
                return
            }
            if (status == NOT_FOUND) {
                _ui.update { it.copy(busy = false, answer = null, choosing = false) }
                read()
                return
            }
            // Changed somewhere else: show how it stands, and keep what was chosen.
            val (code, now) = orders.reminderRefusal(error)
            val problem = OrderReminderProblem(error.message, code = code)
            _ui.update {
                val conflict = it.choosing && code == "REMINDER_CHANGED" && now != null
                it.copy(
                    busy = false,
                    answer = now ?: it.answer,
                    editVersion = if (conflict) now?.version else it.editVersion,
                    problem = problem,
                )
            }
            if (code == LIMIT) {
                val five = (orders.reorderReminders() as? NetworkResult.Success)?.data?.reminders.orEmpty()
                // Not if they have closed the choice meanwhile: the list never stands without its refusal.
                _ui.update { if (it.problem?.code == LIMIT) it.copy(five = five) else it }
            }
        }

        private companion object {
            const val NOT_FOUND = 404
            const val TIMED_OUT = 408
            const val LIMIT = "REMINDER_LIMIT"
            val REFUSALS = 400..499
            const val AGAIN = "We couldn’t do that right now. Please try again."
        }
    }
