@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.orders.PickupDayCountDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.data.orders.commerceProblem
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.LocalDate
import javax.inject.Inject

/** One pickup day counted, as it stands on the screen. */
data class BusinessDayCountUi(
    val open: Boolean = false,
    /** The day picked; null until one is, and the server opens on the latest with pickups. */
    val picked: LocalDate? = null,
    val answer: PickupDayCountDto? = null,
    val failure: String? = null,
    /** The shop's today, from the last answer. */
    val today: LocalDate? = null,
) {
    /** The day in the field: the one picked, else the one answered. */
    val day: LocalDate? get() = picked ?: answer?.day?.let(::dayOf)
}

private fun dayOf(words: String): LocalDate? = runCatching { LocalDate.parse(words) }.getOrNull()

/**
 * The count under Completed (`orders.manage`). It is read each time it is opened or the day is changed, with nothing
 * of an earlier day shown meanwhile. Nothing is added up or worded here.
 */
@HiltViewModel
class BusinessDayCountViewModel
    @Inject
    constructor(
        private val orders: StorefrontOrdersRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(BUSINESS_ORDERS_ID_KEY).orEmpty()

        private val _ui = MutableStateFlow(BusinessDayCountUi())
        val ui: StateFlow<BusinessDayCountUi> = _ui.asStateFlow()

        private var reading: Job? = null

        fun toggle() {
            if (_ui.value.open) return close()
            _ui.value = BusinessDayCountUi(open = true)
            read()
        }

        fun close() {
            reading?.cancel()
            _ui.value = BusinessDayCountUi()
        }

        fun pick(day: LocalDate) {
            if (day == _ui.value.day) return
            _ui.update { it.copy(picked = day) }
            read()
        }

        /** The same day again, an order having changed: what is shown stays up until the answer is in. */
        fun readAgain() {
            if (_ui.value.open) read(keeping = true)
        }

        fun read(keeping: Boolean = false) {
            reading?.cancel()
            if (!keeping) _ui.update { it.copy(answer = null, failure = null) }
            reading =
                viewModelScope.launch {
                    when (val result = orders.pickupDay(businessId, _ui.value.picked?.toString())) {
                        is NetworkResult.Success ->
                            _ui.update { it.copy(answer = result.data, failure = null, today = dayOf(result.data.today)) }
                        is NetworkResult.Failure ->
                            _ui.update { it.copy(answer = null, failure = result.error.commerceProblem(DAY_NOT_READ).message) }
                    }
                }
        }
    }

private const val DAY_NOT_READ = "We couldn't read that just now. Please try again."
