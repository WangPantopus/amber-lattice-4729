package app.pantopus.android.ui.screens.wallet.components

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.connect.PayoutSetupDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.connect.ConnectRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Stripe's page for the bank account, and how things stand once somebody is back from it. */
@HiltViewModel
class PayoutSetupViewModel
    @Inject
    constructor(
        private val connect: ConnectRepository,
    ) : ViewModel() {
        data class Ui(
            val opening: Boolean = false,
            /** Stripe's page, to be opened once. */
            val url: String? = null,
            val error: String? = null,
            /** What Stripe said on the way back, until the page around is read again. */
            val fresh: PayoutSetupDto? = null,
        )

        private val _ui = MutableStateFlow(Ui())
        val ui: StateFlow<Ui> = _ui.asStateFlow()
        private var isAway = false

        fun open(gigId: String?) {
            if (_ui.value.opening) return
            _ui.value = Ui(opening = true, fresh = _ui.value.fresh)
            viewModelScope.launch {
                when (val link = connect.openPayoutSetup(gigId)) {
                    is NetworkResult.Success -> _ui.update { it.copy(url = link.data.url) }
                    is NetworkResult.Failure -> _ui.update { it.copy(opening = false, error = link.error.message) }
                }
            }
        }

        fun left() {
            isAway = true
            _ui.update { it.copy(url = null) }
        }

        fun couldNotOpen() = _ui.update { it.copy(opening = false, url = null, error = "Couldn't open your browser. Try again.") }

        fun back(
            gigId: String?,
            onReturn: (isReady: Boolean) -> Unit,
        ) {
            if (!isAway) return
            isAway = false
            viewModelScope.launch {
                when (val now = connect.payoutSetup(gigId)) {
                    is NetworkResult.Success -> {
                        _ui.value = Ui(fresh = now.data.payoutSetup)
                        onReturn(now.data.ready)
                    }
                    is NetworkResult.Failure -> _ui.update { it.copy(opening = false, error = now.error.message) }
                }
            }
        }

        fun readAgain() = _ui.update { it.copy(fresh = null) }
    }
