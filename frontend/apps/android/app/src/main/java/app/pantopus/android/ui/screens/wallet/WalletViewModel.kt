@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.wallet

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.wallet.WalletWithdrawRequest
import app.pantopus.android.data.api.models.wallet.WalletWithdrawalRecoveryDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.connect.ConnectRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.wallet.WalletRepository
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.UUID
import javax.inject.Inject

/**
 * A10.10 / P1-F + Block 3C — backs the Wallet screen.
 *
 * P1-F hydrates the balance hero + Recent-activity feed from the READ
 * endpoints (`GET /api/wallet`, `/transactions`, `/pending-release`). Block 3C
 * adds the payout side: it reads Stripe Connect status (`GET /connect/account`)
 * to gate the Withdraw CTA, runs `POST /api/wallet/withdraw`, and drives the
 * Stripe-hosted onboarding / Express dashboard (opened by the screen). We never
 * mark anything paid client-side — the server is the source of truth and we
 * re-read on success. Previews / snapshots / tests seed deterministic
 * [WalletSampleData] through [setFixture], which bypasses the network.
 */
@HiltViewModel
class WalletViewModel
    @Inject
    constructor(
        private val repository: WalletRepository,
        private val connectRepository: ConnectRepository,
        networkMonitor: NetworkMonitor,
    ) : ViewModel() {
        private var fixture: WalletContent? = null

        private val _state = MutableStateFlow<WalletUiState>(WalletUiState.Loading)
        val state: StateFlow<WalletUiState> = _state.asStateFlow()

        private val _action = MutableStateFlow<WalletAction>(WalletAction.Idle)
        val action: StateFlow<WalletAction> = _action.asStateFlow()

        private val _events = MutableSharedFlow<WalletEvent>(extraBufferCapacity = 4)
        val events: SharedFlow<WalletEvent> = _events.asSharedFlow()

        /** Cached from the last live fetch: full available balance (cents) +
         *  whether the connected account can receive payouts. */
        private var availableCents = 0L
        private var payoutsEnabled = false

        /** The server's `Wallet.frozen` flag from the last read. */
        private var walletFrozen = false

        /**
         * Inline validation error for the withdraw amount field. Distinct from
         * [action] so a bad amount keeps the sheet open (RN re-alerts and
         * leaves the form up) instead of dismissing it with a toast.
         */
        private val _withdrawError = MutableStateFlow<String?>(null)
        val withdrawError: StateFlow<String?> = _withdrawError.asStateFlow()

        /** The withdrawal in progress (idempotency key, amount in cents), kept until a final outcome; see [withdraw]. */
        private var pendingWithdrawal: WalletWithdrawalRecoveryDto? = null
        private var recoveryChecked = false
        private var loadedWalletId: String? = null
        private var withdrawalRecoveryCount = 0

        /** Drives the pull-to-refresh indicator. */
        private val _refreshing = MutableStateFlow(false)
        val refreshing: StateFlow<Boolean> = _refreshing.asStateFlow()

        /** Drives the offline banner under the top bar. */
        val isOnline: StateFlow<Boolean> = networkMonitor.isOnline

        fun load() = loadInternal(showLoading = true)

        /**
         * Pull-to-refresh + the error frame's Retry. Keeps a loaded frame on
         * screen while re-reading (the pull indicator is the progress signal);
         * only an error frame falls back to the loading shell. Mirrors RN's
         * `RefreshControl` on the wallet route (`app/wallet.tsx:50`).
         */
        fun refresh() {
            if (fixture != null) {
                load()
                return
            }
            _refreshing.value = true
            viewModelScope.launch {
                fetch(showLoading = _state.value is WalletUiState.Error)
                _refreshing.value = false
            }
        }

        /** Test/preview seam — swap the stub fixture before calling [load]. */
        fun setFixture(content: WalletContent) {
            this.fixture = content
        }

        private fun loadInternal(showLoading: Boolean) {
            val seed = fixture
            if (seed != null) {
                _state.value = if (seed.isOnHold) WalletUiState.Hold(seed) else WalletUiState.Populated(seed)
                return
            }
            viewModelScope.launch { fetch(showLoading) }
        }

        private suspend fun fetch(showLoading: Boolean) {
            recoveryChecked = false
            if (showLoading) _state.value = WalletUiState.Loading
            when (val balance = repository.balance()) {
                is NetworkResult.Success -> {
                    if (loadedWalletId != null && loadedWalletId != balance.data.wallet.id) pendingWithdrawal = null
                    loadedWalletId = balance.data.wallet.id
                    // Activity and pending-release are money figures: a failed
                    // read takes the balance's error + Try again rather than
                    // showing "$0.00 this month" or "Nothing in escrow" (iOS
                    // already treats activity this way). Connect status stays
                    // supplementary — a failure there only offers "Set up payouts".
                    val transactions =
                        when (val result = repository.transactions()) {
                            is NetworkResult.Success -> result.data.transactions
                            is NetworkResult.Failure -> {
                                _state.value = WalletUiState.Error(result.error.message)
                                return
                            }
                        }
                    val recoveryError = readWithdrawalRecovery()
                    if (recoveryError != null) {
                        _state.value = WalletUiState.Error(recoveryError)
                        return
                    }
                    val pending =
                        when (val result = repository.pendingRelease()) {
                            is NetworkResult.Success -> result.data
                            is NetworkResult.Failure -> {
                                _state.value = WalletUiState.Error(result.error.message)
                                return
                            }
                        }
                    val connectAccount =
                        (connectRepository.accountStatus() as? NetworkResult.Success)?.data?.account
                    val enabled = connectAccount?.payoutsEnabled ?: false
                    availableCents = balance.data.wallet.balance
                    payoutsEnabled = enabled
                    walletFrozen = balance.data.wallet.frozen
                    recoveryChecked = true
                    _state.value =
                        WalletUiState.Populated(
                            WalletMapper.build(
                                balance = balance.data,
                                transactions = transactions,
                                pending = pending,
                                payoutsEnabled = enabled,
                                connectAccount = connectAccount,
                            ).copy(
                                withdrawalRecovery = pendingWithdrawal,
                                withdrawalRecoveryCount = withdrawalRecoveryCount,
                            ),
                        )
                }
                is NetworkResult.Failure -> {
                    _state.value = WalletUiState.Error(balance.error.message)
                }
            }
        }

        /** Only a successful owner read permits money; retain a request whose reply is unknown. */
        private suspend fun readWithdrawalRecovery(): String? =
            when (val result = repository.withdrawalRecovery()) {
                is NetworkResult.Success -> {
                    val recovery = result.data
                    val count = recovery.total ?: -1
                    val hasMatchingCount = (count > 0) == (recovery.withdrawalRecovery != null)
                    if (
                        count < 0 || recovery.transactions.isNotEmpty() || !hasMatchingCount
                    ) {
                        "Couldn't check previous withdrawals. Try again."
                    } else {
                        recovery.withdrawalRecovery?.let { pendingWithdrawal = it }
                        withdrawalRecoveryCount = maxOf(count, if (pendingWithdrawal != null) 1 else 0)
                        null
                    }
                }
                is NetworkResult.Failure -> result.error.message
            }

        // MARK: - Payout actions (Block 3C)

        /**
         * Withdraw to the seller's bank. [amountText] is the raw decimal-pad
         * string from the sheet — RN validates it against the available
         * balance and posts *that* amount
         * (`components/payments/WalletTab.tsx:65`). Passing `null` keeps the
         * original "whole balance" behaviour.
         */
        fun withdraw(amountText: String? = null) {
            if (fixture != null || _action.value is WalletAction.Withdrawing) return
            _withdrawError.value = null
            // A held debit can be retried even with no available funds; never replace its intent.
            val belowMinimum = availableCents < MIN_WITHDRAW_CENTS && pendingWithdrawal == null
            val gateMessage =
                when {
                    !recoveryChecked -> "Couldn't check previous withdrawals. Refresh your wallet and try again."
                    pendingWithdrawal?.canRetry == false -> WITHDRAWAL_REVIEW_MESSAGE
                    !payoutsEnabled || walletFrozen || belowMinimum -> withdrawGateMessage(payoutsEnabled, walletFrozen)
                    else -> null
                }
            if (gateMessage != null) {
                _action.value = WalletAction.WithdrawFailed(gateMessage)
                return
            }
            val amountCents = withdrawAmountCents(amountText) ?: return
            // One withdrawal, one idempotency key: a retry after a failed or lost reply resends the same key,
            // so the server settles on the first attempt and can't pay out twice. Replaced after a final
            // outcome (paid out, or refused). An unknown outcome cannot be replaced by another amount.
            val key = pendingWithdrawal?.idempotencyKey ?: UUID.randomUUID().toString()
            pendingWithdrawal = WalletWithdrawalRecoveryDto(amountCents, key, retryable = true)
            _action.value = WalletAction.Withdrawing
            viewModelScope.launch {
                val request = WalletWithdrawRequest(amount = amountCents, idempotencyKey = key)
                when (val result = repository.withdraw(request)) {
                    is NetworkResult.Success -> {
                        pendingWithdrawal = null
                        _action.value = WalletAction.WithdrawSucceeded(result.data.message ?: "Withdrawal initiated.")
                        loadInternal(showLoading = false)
                    }
                    is NetworkResult.Failure -> onWithdrawFailed(result.error)
                }
            }
        }

        /**
         * The amount to send, in cents: the whole available balance for `null` [amountText]. Returns `null`
         * after showing why the typed amount can't be sent.
         */
        private fun withdrawAmountCents(amountText: String?): Long? {
            val held = pendingWithdrawal?.amountCents
            if (amountText == null) return held ?: availableCents
            if (held != null) {
                if (parseWithdrawAmount(amountText, held) == WithdrawAmount.Valid(held)) return held
                _withdrawError.value =
                    "${WalletMapper.centsToCurrency(held)} has not been confirmed. Retry the same amount."
                return null
            }
            return when (val parsed = parseWithdrawAmount(amountText, availableCents)) {
                is WithdrawAmount.Valid -> parsed.cents
                is WithdrawAmount.Invalid -> {
                    _withdrawError.value = parsed.message
                    null
                }
            }
        }

        private fun onWithdrawFailed(error: NetworkError) {
            val unsettled = error.leavesWithdrawalUnsettled()
            if (!unsettled) pendingWithdrawal = null
            _action.value = WalletAction.WithdrawFailed(error.withdrawalPendingMessage() ?: error.message)
            // The server may have acted (no reply, a timeout, a 5xx, a held debit): re-read the balance and activity.
            loadInternal(showLoading = false)
        }

        /** Drop the inline amount error once the user edits the field. */
        fun clearWithdrawError() {
            _withdrawError.value = null
        }

        /** "Set up payouts" / "Re-verify" — ensure a connected account, then ask
         *  the screen to open the Stripe-hosted Account Link. */
        fun setupPayouts() {
            if (fixture != null) return
            _action.value = WalletAction.Connecting
            viewModelScope.launch {
                // Ensure the account exists; a 400 "already exists" is fine.
                connectRepository.createAccount()
                when (val link = connectRepository.onboarding()) {
                    is NetworkResult.Success -> {
                        _action.value = WalletAction.Idle
                        _events.emit(WalletEvent.OpenUrl(link.data.onboardingUrl, refreshOnReturn = true))
                    }
                    is NetworkResult.Failure -> {
                        _action.value = WalletAction.ActionFailed(link.error.message)
                    }
                }
            }
        }

        /** Open the Stripe Express dashboard for an onboarded seller. */
        fun openDashboard() {
            if (fixture != null) return
            viewModelScope.launch {
                when (val link = connectRepository.dashboard()) {
                    is NetworkResult.Success ->
                        _events.emit(WalletEvent.OpenUrl(link.data.dashboardUrl, refreshOnReturn = false))
                    is NetworkResult.Failure ->
                        _action.value = WalletAction.ActionFailed(link.error.message)
                }
            }
        }

        /** Re-read Connect status when the seller returns from hosted onboarding. */
        fun onReturnFromConnect() {
            if (fixture != null) return
            loadInternal(showLoading = false)
        }

        /** Clear the action toast once the screen has shown it. */
        fun clearAction() {
            _action.value = WalletAction.Idle
        }

        /** Outcome of parsing the withdraw amount field. */
        sealed interface WithdrawAmount {
            data class Valid(val cents: Long) : WithdrawAmount

            data class Invalid(val message: String) : WithdrawAmount
        }

        companion object {
            /** The server's floor — `backend/services/walletService.js:92`. */
            const val MIN_WITHDRAW_CENTS = 100L
            const val WITHDRAWAL_REVIEW_MESSAGE =
                "This withdrawal needs support review. Do not start a new withdrawal for this money."

            /**
             * Parse the decimal-pad string into integer cents, mirroring RN's
             * three guards: a positive number, at or under the available
             * balance, and the server's $1.00 floor. Pure — the unit-test
             * surface, and the mirror of iOS `parseWithdrawAmount`.
             */
            fun parseWithdrawAmount(
                raw: String,
                availableCents: Long,
            ): WithdrawAmount {
                // Read as text into whole cents, by the rule every money screen uses: "1,234.50" is thousands,
                // "12,50" (a comma-decimal keypad) is $12.50, and a third decimal is not an amount. Deleting every
                // comma and reading a float turned "12,50" into $1,250.00.
                val cents = MoneyText.centsFromDollars(raw)?.toLong()
                if (cents == null || cents <= 0L) {
                    return WithdrawAmount.Invalid("Please enter a valid amount to withdraw.")
                }
                if (cents < MIN_WITHDRAW_CENTS) {
                    return WithdrawAmount.Invalid("The minimum withdrawal is \$1.00.")
                }
                if (cents > availableCents) {
                    return WithdrawAmount.Invalid(
                        "Your available balance is ${WalletMapper.centsToCurrency(availableCents)}.",
                    )
                }
                return WithdrawAmount.Valid(cents)
            }

            /**
             * Why the withdraw gate refused, in RN's order: frozen wallets are
             * a support matter, a missing payout account is self-serve, and an
             * empty balance is simply nothing to move.
             */
            fun withdrawGateMessage(
                payoutsEnabled: Boolean,
                frozen: Boolean,
            ): String =
                when {
                    frozen -> "Your wallet is frozen. Please contact support."
                    !payoutsEnabled -> "Add your bank account before withdrawing."
                    else -> "No funds to withdraw."
                }
        }
    }

private const val HTTP_REQUEST_TIMEOUT = 408
private const val HTTP_TOO_MANY_REQUESTS = 429
private const val HTTP_SERVICE_UNAVAILABLE = 503

/** No reply, a timeout, rate limiting or a server error: the first attempt's outcome is unknown, so a retry keeps its key. */
private fun NetworkError.leavesWithdrawalUnsettled(): Boolean =
    when (this) {
        is NetworkError.Server, is NetworkError.Transport, is NetworkError.Decoding, NetworkError.RetriesExhausted -> true
        is NetworkError.ClientError -> code == HTTP_REQUEST_TIMEOUT || code == HTTP_TOO_MANY_REQUESTS
        else -> false
    }

/**
 * The server's sentence for a withdrawal it's still settling (503 `withdrawal_pending`): the debit is held
 * and the next request with the same key settles it, so it isn't a failure. Null for anything else.
 */
private fun NetworkError.withdrawalPendingMessage(): String? {
    val body = (this as? NetworkError.Server)?.takeIf { it.code == HTTP_SERVICE_UNAVAILABLE }?.body ?: return null
    val json = runCatching { JSONObject(body) }.getOrNull() ?: return null
    return json.optString("error").takeIf { json.optString("code") == "withdrawal_pending" && it.isNotBlank() }
}
