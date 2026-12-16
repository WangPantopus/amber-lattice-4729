@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.scheduling.packages

import androidx.annotation.VisibleForTesting
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.scheduling.PackageCreditDto
import app.pantopus.android.data.api.models.scheduling.PackageDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.businesses.mayPassLater
import app.pantopus.android.data.paylinks.PendingCheckout
import app.pantopus.android.data.paylinks.PendingCheckoutStore
import app.pantopus.android.data.scheduling.SchedulingError
import app.pantopus.android.data.scheduling.SchedulingErrorDecoder
import app.pantopus.android.data.scheduling.SchedulingFeatureFlags
import app.pantopus.android.data.scheduling.SchedulingOwner
import app.pantopus.android.data.scheduling.SchedulingRepository
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingPillar
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
import app.pantopus.android.ui.screens.scheduling._shared.pillar
import app.pantopus.android.ui.screens.settings.payments.CheckoutOutcome
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

/** Payment progress for the G10 Pay CTA. */
sealed interface PayState {
    data object Idle : PayState

    data object Paying : PayState

    data object Paid : PayState

    data class Declined(val message: String) : PayState

    /** The business changed the price meanwhile: the new one is on screen and nothing was started. */
    data class PriceChanged(val message: String) : PayState

    /** The card went through, or may have, and the server hasn't said: nothing can be bought again meanwhile. */
    data object Unheard : PayState
}

/** G10 Buy Package UI state. */
sealed interface BuyPackageUiState {
    data object Loading : BuyPackageUiState

    data object ComingSoon : BuyPackageUiState

    data class Error(val message: String) : BuyPackageUiState

    data class Ready(
        val pkg: PackageDto?,
        val existingCredit: PackageCreditDto?,
        val isGuest: Boolean,
        val pillar: SchedulingPillar,
        val payState: PayState,
        /** Who sells it, as their booking page is called. */
        val sellerName: String? = null,
        /** What is left on every pack of it they hold. */
        val creditsLeft: Int = 0,
    ) : BuyPackageUiState {
        val totalLabel: String get() = PackagesMoney.format(pkg?.priceCents, pkg?.currency)
        val perSessionLabel: String get() =
            PackagesMoney.perSession(
                pkg?.priceCents,
                pkg?.sessionsCount,
                pkg?.currency,
            )
        val isPriced: Boolean get() = (pkg?.priceCents ?: 0) > 0

        val payButtonLabel: String
            get() =
                when {
                    payState is PayState.Unheard -> "Check again"
                    payState is PayState.Declined -> "Try payment again"
                    isPriced -> "Pay $totalLabel"
                    else -> "Get package"
                }
    }
}

/**
 * G10 Buy Package (customer) — Stream A15. Checkout for a session package: `POST /packages/:id/buy` creates the credit
 * and returns a Stripe `clientSecret` when priced (>0). The shared PaymentSheet takes the card, and only the server's
 * answer makes it paid. Behind [SchedulingFeatureFlags]. Mirrors iOS `BuyPackageViewModel`.
 *
 * What it is and costs comes from the booking page that sells it; opened without one, from the owner's own list. The
 * purchase is written on the phone before it is asked for ([PendingCheckoutStore]): two taps, a lost answer or an app
 * that is killed while paying come back to the same one.
 */
@HiltViewModel
class BuyPackageViewModel
    @Inject
    constructor(
        savedStateHandle: SavedStateHandle,
        private val repo: SchedulingRepository,
        private val auth: AuthRepository,
        private val errors: SchedulingErrorDecoder,
        private val flags: SchedulingFeatureFlags,
        private val ownerRelay: PackagesOwnerRelay,
        private val pending: PendingCheckoutStore,
    ) : ViewModel() {
        private val packageId: String =
            savedStateHandle.get<String>(
                SchedulingRoutes.ARG_PACKAGE_ID,
            ).orEmpty()

        private val pageSlug: String? = savedStateHandle.get<String>(SchedulingRoutes.ARG_SLUG)?.takeIf { it.isNotBlank() }
        private val accountId: String get() = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id.orEmpty()
        private val subject = "package:$packageId"

        private val _state = MutableStateFlow<BuyPackageUiState>(BuyPackageUiState.Loading)
        val state: StateFlow<BuyPackageUiState> = _state.asStateFlow()

        /** One-shot: a Stripe client secret the screen should present, then clear. */
        private val _presentSecret = MutableStateFlow<String?>(null)
        val presentSecret: StateFlow<String?> = _presentSecret.asStateFlow()

        private var owner: SchedulingOwner = SchedulingOwner.Personal
        private var pkg: PackageDto? = null
        private var sellerName: String? = null
        private var existingCredit: PackageCreditDto? = null
        private var creditsLeft = 0
        private var isGuest = false
        private var payState: PayState = PayState.Idle
        private var started = false

        /** Where the purchase is written down: saving it waits for the disk, so never on the main thread. */
        @VisibleForTesting
        internal var disk: CoroutineDispatcher = Dispatchers.IO

        /** The sheet said the card went through: "not complete yet" isn't a no. */
        private var cardTaken = false

        fun start() {
            if (started) return
            started = true
            owner = ownerRelay.consume() ?: resolveOwner()
            load()
        }

        fun load() {
            viewModelScope.launch {
                if (!flags.paidSchedulingEnabled) {
                    _state.value = BuyPackageUiState.ComingSoon
                    return@launch
                }
                _state.value = BuyPackageUiState.Loading
                isGuest = auth.state.value !is AuthRepository.State.SignedIn
                val problem = readPackage()
                val mine = (repo.getMyPackages() as? NetworkResult.Success)?.data?.credits.orEmpty()
                val live = mine.filter { it.packageId == packageId && (it.remaining ?: 0) > 0 && it.usable != false }
                existingCredit = live.firstOrNull()
                creditsLeft = live.sumOf { it.remaining ?: 0 }
                // What was started here last comes first: it may have gone through.
                val before = startedCredit()
                if (before != null) settleOnce(before, notPaid = PayState.Idle)
                // Nobody pays without seeing what it costs.
                if (problem != null && payState !is PayState.Paid && payState !is PayState.Unheard) {
                    _state.value = BuyPackageUiState.Error(problem)
                } else {
                    pushReady()
                }
            }
        }

        /** What it is and costs. Null when it was read, else why it wasn't, in words. */
        private suspend fun readPackage(): String? {
            val failed: NetworkError?
            val found: PackageDto?
            if (pageSlug != null) {
                val answer = repo.publicGetPage(pageSlug)
                val page = (answer as? NetworkResult.Success)?.data
                failed = (answer as? NetworkResult.Failure)?.error
                found = page?.packages?.firstOrNull { it.id == packageId }
                page?.page?.let {
                    sellerName = it.title?.takeIf(String::isNotBlank)
                    owner = if (it.ownerId != null) SchedulingOwner.Business(it.ownerId) else SchedulingOwner.Personal
                }
            } else {
                val answer = repo.getPackages(owner)
                failed = (answer as? NetworkResult.Failure)?.error
                found = (answer as? NetworkResult.Success)?.data?.packages?.firstOrNull { it.id == packageId }
            }
            if (found != null) pkg = found
            return when {
                found != null -> null
                failed == null || failed is NetworkError.NotFound -> "This package isn't for sale right now."
                else -> "Couldn't open this package. Check your connection and try again."
            }
        }

        // ─── Purchase ────────────────────────────────────────────────────────────

        /** One purchase at a time; while the server hasn't said what became of the last one, this asks it. */
        fun pay() {
            if (payState is PayState.Paying) return
            if (payState is PayState.Unheard) return checkAgain()
            val price = pkg?.priceCents ?: return
            payState = PayState.Paying
            pushReady()
            viewModelScope.launch {
                val purchase = record(price)
                when (val result = repo.buyPackage(owner, packageId, purchase.requestId, price)) {
                    is NetworkResult.Success -> {
                        withContext(disk) { pending.save(accountId, subject, purchase.copy(invoiceId = result.data.credit.id)) }
                        val secret = result.data.clientSecret
                        // No card needed: it is free, or an earlier try of this purchase went through.
                        if (secret.isNullOrEmpty()) bought() else _presentSecret.value = secret
                    }
                    is NetworkResult.Failure -> notStarted(errors.decode(result.error))
                }
            }
        }

        /** The purchase as it is kept: the one already started at this price, else a new one. */
        private suspend fun record(price: Int): PendingCheckout =
            withContext(disk) {
                val before = pending.read(accountId, subject)?.takeIf { it.amountCents == price }
                (before ?: PendingCheckout(amountCents = price)).also { pending.save(accountId, subject, it) }
            }

        /** The credit of the purchase started here last, once the server made it. */
        private suspend fun startedCredit(): String? = withContext(disk) { pending.read(accountId, subject)?.invoiceId }

        private suspend fun notStarted(error: SchedulingError) {
            val code = (error as? SchedulingError.Generic)?.code
            // Over, or never this one: the next tap is a new purchase.
            if (code in NEW_PURCHASE_CODES) pending.clear(accountId, subject)
            payState =
                if (code == PRICE_CHANGED) {
                    readPackage()
                    PayState.PriceChanged(error.declineMessage())
                } else {
                    PayState.Declined(error.declineMessage())
                }
            pushReady()
        }

        /** Result reported back from the Stripe PaymentSheet (mapped in the screen). Only the server's answer makes it paid. */
        fun onPaymentResult(outcome: CheckoutOutcome) {
            when (outcome) {
                is CheckoutOutcome.Paid -> {
                    cardTaken = true
                    viewModelScope.launch { settle(startedCredit()) }
                }
                is CheckoutOutcome.Canceled -> show(PayState.Idle)
                is CheckoutOutcome.Declined ->
                    viewModelScope.launch {
                        val declined = PayState.Declined(outcome.message ?: "That payment didn't go through. Try another card.")
                        // A lost answer reads as an error too: the server is asked before it can be tried again.
                        val credit = startedCredit()
                        if (credit == null) payState = declined else settleOnce(credit, notPaid = declined)
                        pushReady()
                    }
            }
        }

        /** Asks a few times whether the payment is in; then the buyer can ask again. */
        private suspend fun settle(credit: String?) {
            repeat(CONFIRM_TRIES) { attempt ->
                if (attempt > 0) delay(CONFIRM_EVERY_MS)
                settleOnce(credit.orEmpty(), notPaid = PayState.Unheard)
                if (payState is PayState.Paid) return
                show(PayState.Paying)
            }
            show(PayState.Unheard)
        }

        private suspend fun settleOnce(
            credit: String,
            notPaid: PayState,
        ) {
            when (val result = repo.confirmPackage(credit)) {
                is NetworkResult.Success -> if (result.data.paid) bought() else payState = notPaid
                is NetworkResult.Failure -> payState = if (result.error.mayPassLater) PayState.Unheard else notPaid
            }
        }

        private fun checkAgain() {
            show(PayState.Paying)
            viewModelScope.launch {
                settleOnce(startedCredit().orEmpty(), notPaid = if (cardTaken) PayState.Unheard else PayState.Idle)
                if (payState is PayState.Idle && pkg == null) load() else pushReady()
            }
        }

        private fun bought() {
            pending.clear(accountId, subject)
            cardTaken = false
            show(PayState.Paid)
        }

        private fun show(next: PayState) {
            payState = next
            pushReady()
        }

        fun secretConsumed() {
            _presentSecret.value = null
        }

        /** Upsell action — go manage existing credits instead of buying more. */
        fun myPackagesRoute(): String = SchedulingRoutes.MY_PACKAGES

        // ─── Helpers ───────────────────────────────────────────────────────────────

        private fun pushReady() {
            _state.value =
                BuyPackageUiState.Ready(
                    pkg = pkg,
                    existingCredit = existingCredit,
                    isGuest = isGuest,
                    pillar = owner.pillar(),
                    payState = payState,
                    sellerName = sellerName,
                    creditsLeft = creditsLeft,
                )
        }

        private fun resolveOwner(): SchedulingOwner =
            (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id
                ?.let { SchedulingOwner.Business(it) }
                ?: SchedulingOwner.Personal

        private fun SchedulingError.declineMessage(): String =
            when (this) {
                is SchedulingError.Generic -> message
                else -> "That payment didn't go through. Try another card."
            }

        private companion object {
            const val PRICE_CHANGED = "PRICE_CHANGED"
            val NEW_PURCHASE_CODES = setOf(PRICE_CHANGED, "PURCHASE_CLOSED", "PURCHASE_REQUEST_REUSED")
            const val CONFIRM_TRIES = 3
            const val CONFIRM_EVERY_MS = 2_000L
        }
    }
