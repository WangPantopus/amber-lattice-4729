@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.rewards

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.orders.OrderPaymentSheetDto
import app.pantopus.android.data.api.models.rewards.BuyGiftCardRequest
import app.pantopus.android.data.api.models.rewards.GiftCardDto
import app.pantopus.android.data.api.models.rewards.GiftCardOfferDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.orders.commerceProblem
import app.pantopus.android.data.paylinks.PendingCheckout
import app.pantopus.android.data.paylinks.PendingCheckoutStore
import app.pantopus.android.data.rewards.RewardsRepository
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.settings.payments.CheckoutOutcome
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

data class GiftCardPurchaseUi(
    val offer: GiftCardOfferDto = GiftCardOfferDto(),
    /** One of the amounts offered; null while another is typed. */
    val presetCents: Int? = null,
    val customText: String = "",
    val forSomeone: Boolean = false,
    val recipientName: String = "",
    val recipientEmail: String = "",
    val note: String = "",
    val working: Boolean = false,
    val error: String? = null,
    /** The card sheet to bring up; it waits here until the screen has shown it. */
    val sheet: OrderPaymentSheetDto? = null,
    /** Paid for, or as good as: the card went through and the server hasn't said so yet. */
    val bought: GiftCardDto? = null,
    val unheard: Boolean = false,
) {
    val presets: List<Int> get() = offer.presetCents?.filter { it in offer.minCents..offer.maxCents }.orEmpty()

    val cents: Int? get() = presetCents ?: MoneyText.centsFromDollars(customText)?.takeIf { it in offer.minCents..offer.maxCents }

    val amountWrong: Boolean get() = presetCents == null && customText.isNotBlank() && cents == null

    val emailWrong: Boolean get() = forSomeone && recipientEmail.isNotBlank() && !EMAIL.matches(recipientEmail.trim())

    val canBuy: Boolean get() = cents != null && !working && !unheard && (!forSomeone || (recipientEmail.isNotBlank() && !emailWrong))

    private companion object {
        val EMAIL = Regex("[^@\\s]+@[^@\\s]+\\.[^@\\s]+")
    }
}

/**
 * Buying a gift card. One purchase is one `client_request_id`, kept on the phone until it is paid, so a lost answer or a
 * closed card sheet comes back to the same one. Only Stripe's word makes the gift card good; its code goes out by email.
 */
@HiltViewModel
class GiftCardPurchaseViewModel
    @Inject
    constructor(
        private val rewards: RewardsRepository,
        private val pending: PendingCheckoutStore,
        private val auth: AuthRepository,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(GiftCardPurchaseUi())
        val ui: StateFlow<GiftCardPurchaseUi> = _ui.asStateFlow()

        private var businessId = ""

        /** Where the buyer found the business. */
        private var wayIn: String? = null
        private val accountId: String get() = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id.orEmpty()
        private val subject: String get() = "gift:$businessId"

        fun open(
            businessId: String,
            offer: GiftCardOfferDto,
            wayIn: String? = null,
        ) {
            this.wayIn = wayIn
            if (this.businessId == businessId && _ui.value.offer == offer && _ui.value.bought == null) return
            this.businessId = businessId
            val fresh = GiftCardPurchaseUi(offer = offer)
            _ui.value = fresh.copy(presetCents = fresh.presets.getOrNull(1) ?: fresh.presets.firstOrNull())
        }

        /** The sheet went after a purchase: the next one starts clean. */
        fun closed() {
            if (_ui.value.bought != null) _ui.value = GiftCardPurchaseUi()
        }

        fun edit(change: (GiftCardPurchaseUi) -> GiftCardPurchaseUi) {
            if (_ui.value.working) return
            _ui.update { change(it).copy(error = null) }
        }

        fun buy() {
            val ui = _ui.value
            val cents = ui.cents ?: return
            if (!ui.canBuy) return
            _ui.update { it.copy(working = true, error = null) }
            viewModelScope.launch {
                val started = withContext(Dispatchers.IO) { record(ui, cents) }
                val someone = ui.forSomeone
                val request =
                    BuyGiftCardRequest(
                        amountCents = cents,
                        clientRequestId = started.requestId,
                        recipientEmail = ui.recipientEmail.trim().takeIf { someone && it.isNotEmpty() },
                        recipientName = ui.recipientName.trim().takeIf { someone && it.isNotEmpty() },
                        personalNote = ui.note.trim().takeIf { someone && it.isNotEmpty() },
                        wayIn = wayIn,
                    )
                when (val result = rewards.buyGiftCard(businessId, request)) {
                    is NetworkResult.Failure -> {
                        val problem = result.error.commerceProblem(FAILED)
                        // A 4xx refusal (such as GIFT_CARD_REQUEST_REUSED) ended that request: the next tap gets a new id.
                        if (!problem.mayPassLater) withContext(Dispatchers.IO) { pending.clear(accountId, subject) }
                        failed(if (result.error == NetworkError.NotFound) OFF else problem.message)
                    }
                    is NetworkResult.Success -> {
                        val card = result.data.giftCard
                        withContext(Dispatchers.IO) { pending.save(accountId, subject, started.copy(invoiceId = card.id)) }
                        val payment = result.data.payment
                        when {
                            card.status == ACTIVE -> done(card)
                            payment?.clientSecret != null -> _ui.update { it.copy(sheet = payment) }
                            else -> failed("Couldn't open the card form. Try again.")
                        }
                    }
                }
            }
        }

        /** The purchase as it is kept: the one already started while everything about it is the same, else a new one. */
        private fun record(
            ui: GiftCardPurchaseUi,
            cents: Int,
        ): PendingCheckout {
            val memo = listOf(ui.forSomeone, ui.recipientName.trim(), ui.recipientEmail.trim(), ui.note.trim()).hashCode().toString()
            val before = pending.read(accountId, subject)
            if (before != null && before.memo == memo && before.amountCents == cents) return before
            return PendingCheckout(amountCents = cents, memo = memo).also { pending.save(accountId, subject, it) }
        }

        private fun failed(message: String) = _ui.update { it.copy(working = false, sheet = null, unheard = false, error = message) }

        private suspend fun done(card: GiftCardDto) {
            withContext(Dispatchers.IO) { pending.clear(accountId, subject) }
            _ui.update { it.copy(working = false, sheet = null, unheard = false, bought = card) }
        }

        fun sheetShown() = _ui.update { it.copy(sheet = null) }

        fun onOutcome(outcome: CheckoutOutcome) {
            when (outcome) {
                CheckoutOutcome.Paid -> viewModelScope.launch { settle() }
                CheckoutOutcome.Canceled -> failed("Your card wasn't charged.")
                is CheckoutOutcome.Declined -> failed(outcome.message ?: "Your card was declined. Try another one.")
            }
        }

        /** Asked again from the "we're checking" words, which stay up meanwhile: the form doesn't come back under them. */
        fun checkAgain() {
            if (_ui.value.working) return
            _ui.update { it.copy(working = true) }
            viewModelScope.launch { settle() }
        }

        private suspend fun settle() {
            val id = withContext(Dispatchers.IO) { pending.read(accountId, subject) }?.invoiceId ?: return failed(FAILED)
            repeat(CONFIRM_TRIES) { attempt ->
                when (val result = rewards.confirmGiftCard(id)) {
                    is NetworkResult.Success ->
                        when (result.data.status) {
                            ACTIVE -> return done(result.data)
                            PENDING -> Unit
                            // Any other answer is the purchase's last word: asking again won't change it.
                            else -> return ended(ENDED)
                        }
                    // The purchase is gone (its time ran out, or it was called off): there is nothing to wait for.
                    is NetworkResult.Failure -> if (result.error == NetworkError.NotFound) return ended(RAN_OUT)
                }
                delay(CONFIRM_WAIT_MS * (attempt + 1))
            }
            _ui.update { it.copy(working = false, unheard = true) }
        }

        /** The purchase came to nothing: the next tap is one of its own. */
        private suspend fun ended(message: String) {
            withContext(Dispatchers.IO) { pending.clear(accountId, subject) }
            failed(message)
        }

        private companion object {
            const val ACTIVE = "active"
            const val PENDING = "pending_payment"
            const val RAN_OUT = "That purchase ran out of time and your card wasn't charged. You can buy it again."
            const val ENDED = "That gift card purchase didn't go through. You can try again."
            const val CONFIRM_TRIES = 4
            const val CONFIRM_WAIT_MS = 900L
            const val FAILED = "That didn't go through. Try again."
            const val OFF = "This business isn't selling gift cards right now."
        }
    }
