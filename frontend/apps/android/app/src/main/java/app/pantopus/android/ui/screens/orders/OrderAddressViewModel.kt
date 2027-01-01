@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.orders

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.orders.DeliveryPhotoDto
import app.pantopus.android.data.api.models.orders.OrderAddressDto
import app.pantopus.android.data.api.models.orders.OrderAddressResponse
import app.pantopus.android.data.api.models.orders.SealPhotoDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.orders.OrderDeliveryRepository
import app.pantopus.android.data.orders.commerceProblem
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Where an order goes, on its buyer's page. In memory alone: not in the saved state, which the phone writes down. */
data class OrderAddressUi(
    val address: OrderAddressDto? = null,
    /** Erased, as it is for every order. */
    val removed: Boolean = false,
    val removedAt: String? = null,
    val failed: String? = null,
    /** "Change the address" is open, with what was typed. */
    val draft: OrderAddressDto? = null,
    /** It is read once more before it is changed. */
    val opening: Boolean = false,
    val saving: Boolean = false,
    val problem: String? = null,
    /** Which field [problem] is about, in the server's name for it. */
    val problemField: String? = null,
) {
    override fun toString(): String = "OrderAddressUi(shown=${address != null}, changing=${draft != null})"
}

@HiltViewModel
class OrderAddressViewModel
    @Inject
    constructor(
        private val deliveries: OrderDeliveryRepository,
        saved: SavedStateHandle,
    ) : ViewModel() {
        private val orderId: String = saved.get<String>(ORDER_TRACKER_ID_KEY).orEmpty()

        private val _ui = MutableStateFlow(OrderAddressUi())
        val ui: StateFlow<OrderAddressUi> = _ui.asStateFlow()

        private val _saves = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

        /** The server has a new address. */
        val saves: SharedFlow<Unit> = _saves.asSharedFlow()

        private var readJob: Job? = null

        fun read() {
            // "Change the address" reads it already.
            if (_ui.value.opening) return
            readJob?.cancel()
            readJob = viewModelScope.launch { readNow() }
        }

        private suspend fun readNow() =
            when (val result = deliveries.address(orderId)) {
                is NetworkResult.Success -> show(result.data)
                is NetworkResult.Failure ->
                    _ui.update {
                        val why = result.error.commerceProblem("Couldn't show the address. Try again.")
                        // One already on the screen stays there, unless the server says that it isn't theirs to see.
                        if (it.address != null && why.mayPassLater) it else it.copy(address = null, failed = why.message)
                    }
            }

        /** The page was put away: it doesn't wait on the phone. What they are typing stays. */
        fun leave() {
            if (_ui.value.draft == null) forget()
        }

        /** The photo it was left at the door with: a new link each time. */
        suspend fun photo(): NetworkResult<DeliveryPhotoDto> = deliveries.ownPhoto(orderId)

        /** Where it was to go says nothing any more. */
        fun forget() {
            readJob?.cancel()
            _ui.value = OrderAddressUi()
        }

        private fun show(answer: OrderAddressResponse) =
            _ui.update {
                it.copy(address = answer.address, removed = answer.address == null, removedAt = answer.removedAt, failed = null)
            }

        /** What was packed and its seal: a new link each time. */
        suspend fun seal(): NetworkResult<SealPhotoDto> = deliveries.ownSeal(orderId)

        /** With the address as it is now: it may have been put right on another device meanwhile. */
        fun change() {
            if (_ui.value.opening || _ui.value.draft != null) return
            _ui.update { it.copy(opening = true) }
            readJob?.cancel()
            readJob =
                viewModelScope.launch {
                    readNow()
                    _ui.update { it.copy(opening = false, draft = it.address, problem = null, problemField = null) }
                }
        }

        fun draft(address: OrderAddressDto) = _ui.update { it.copy(draft = address, problem = null, problemField = null) }

        fun close() = _ui.update { if (it.saving) it else it.copy(draft = null, problem = null, problemField = null) }

        fun save() {
            val address = _ui.value.draft ?: return
            if (_ui.value.saving) return
            _ui.update { it.copy(saving = true, problem = null, problemField = null) }
            viewModelScope.launch {
                when (val result = deliveries.changeAddress(orderId, address)) {
                    is NetworkResult.Success -> {
                        readJob?.cancel()
                        show(result.data)
                        _ui.update { it.copy(saving = false, draft = null) }
                        _saves.emit(Unit)
                    }
                    is NetworkResult.Failure -> {
                        val why = result.error.commerceProblem("That didn't go through. Try again.")
                        _ui.update { it.copy(saving = false, problem = why.message, problemField = why.field) }
                    }
                }
            }
        }
    }
