@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.compose.gig

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.payments.AddCardSheetParamsDto
import app.pantopus.android.data.api.models.payments.PaymentMethodDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.payments.PaymentsRepository
import app.pantopus.android.data.payments.PendingCardSetupStore
import app.pantopus.android.ui.screens.settings.payments.AddCardOutcome
import app.pantopus.android.ui.screens.settings.payments.AddCardPhase
import app.pantopus.android.ui.screens.settings.payments.PaymentMethod
import app.pantopus.android.ui.screens.settings.payments.PaymentsCardSetup
import app.pantopus.android.ui.screens.settings.payments.PaymentsEvent
import app.pantopus.android.ui.screens.settings.payments.PaymentsMapper
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.YearMonth
import javax.inject.Inject

data class GigHoldCardState(
    /** The person's saved cards, their default one first; null until they are read. */
    val cards: List<PaymentMethod>? = null,
    val failed: Boolean = false,
    /** The card just added, to be chosen once. */
    val addedId: String? = null,
    /** What adding a card says when it doesn't finish. */
    val message: String? = null,
)

/**
 * The card a Need now task is held on: the saved cards of Settings → Payments, and its add-card sheet
 * ([PaymentsCardSetup]), without the rest of that screen.
 */
@HiltViewModel
class GigHoldCardViewModel
    @Inject
    constructor(
        private val payments: PaymentsRepository,
        pendingSetups: PendingCardSetupStore,
    ) : ViewModel() {
        private val _state = MutableStateFlow(GigHoldCardState())
        val state: StateFlow<GigHoldCardState> = _state.asStateFlow()

        private val _events = Channel<PaymentsEvent>(Channel.BUFFERED)
        val events: Flow<PaymentsEvent> = _events.receiveAsFlow()

        private var loading = false

        private val cardSetup =
            PaymentsCardSetup(
                repository = payments,
                pendingSetups = pendingSetups,
                scope = viewModelScope,
                events = _events,
                canStart = { !loading },
                onFreshMethods = { _, methods -> show(methods, added = true) },
                onSavedReceipt = { _, saved ->
                    val card = PaymentsMapper.toUiMethod(saved)
                    _state.update {
                        it.copy(
                            cards =
                                listOf(card) +
                                    it.cards.orEmpty().filter {
                                            old ->
                                        old.id != card.id
                                    },
                            addedId = card.id,
                        )
                    }
                },
            )
        val addCardPhase: StateFlow<AddCardPhase> = cardSetup.phase

        fun load() {
            if (loading || addCardPhase.value.isBusy) return
            loading = true
            _state.update { it.copy(failed = false) }
            viewModelScope.launch {
                cardSetup.restorePendingSetup()
                when (val result = payments.paymentMethods()) {
                    is NetworkResult.Success -> show(result.data.paymentMethods, added = false)
                    is NetworkResult.Failure -> _state.update { it.copy(failed = it.cards == null) }
                }
                loading = false
            }
        }

        /** Only a card that is still good can be held on; the default one leads. */
        private fun show(
            methods: List<PaymentMethodDto>,
            added: Boolean,
        ) {
            val good = methods.filter { it.paymentMethodType == "card" && !it.isExpired }
            val cards = good.sortedByDescending { it.isDefault }.map(PaymentsMapper::toUiMethod)
            _state.update { old ->
                val known = old.cards.orEmpty().map { it.id }
                val new = if (added) cards.firstOrNull { it.id !in known }?.id else null
                old.copy(cards = cards, failed = false, addedId = new ?: old.addedId)
            }
        }

        fun acknowledgeAdded() = _state.update { it.copy(addedId = null) }

        fun showMessage(text: String) = _state.update { it.copy(message = text) }

        fun addCard() {
            _state.update { it.copy(message = null) }
            cardSetup.tapAddMethod()
        }

        suspend fun canPresentAddCardSheet(params: AddCardSheetParamsDto): Boolean = cardSetup.canPresentAddCardSheet(params)

        fun onAddCardOutcome(outcome: AddCardOutcome) = cardSetup.onAddCardOutcome(outcome)
    }

/** A card is good through the last day of the month it names. */
private val PaymentMethodDto.isExpired: Boolean
    get() {
        val year = cardExpYear ?: return false
        val month = cardExpMonth ?: return false
        return YearMonth.of(year, month) < YearMonth.now()
    }

/** "Visa ···· 4242", as the price step names it. */
internal fun PaymentMethod.holdCard(): GigHoldCard = GigHoldCard(id = id, label = label.replace("•• ", "···· "))
