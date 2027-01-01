package app.pantopus.android.ui.screens.root

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.money.MoneyRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * The number beside the side menu's "To pay" row (money loop, December 3): what the signed-in person owes now, from
 * `GET /api/money/to-pay`. Read when the app comes back, when the menu opens, and whenever another screen changes it
 * (a payment, a decline) through [MoneyRepository]. A change of account starts from zero.
 */
@HiltViewModel
class ToPayBadgeViewModel
    @Inject
    constructor(
        private val repo: MoneyRepository,
        auth: AuthRepository,
    ) : ViewModel() {
        val count: StateFlow<Int> = repo.toPayCount

        private var signedIn = false
        private var refreshJob: Job? = null

        init {
            viewModelScope.launch {
                auth.state
                    .map { (it as? AuthRepository.State.SignedIn)?.user?.id }
                    .distinctUntilChanged()
                    .collect { userId ->
                        repo.clearToPayCount()
                        signedIn = userId != null
                        if (signedIn) refresh()
                    }
            }
        }

        private var refreshAgain = false

        /** Reads the count again; a read already running is followed by one more, so the newest change shows. */
        fun refresh() {
            if (!signedIn) return
            if (refreshJob?.isActive == true) {
                refreshAgain = true
                return
            }
            refreshJob =
                viewModelScope.launch {
                    repo.refreshToPayCount()
                    if (refreshAgain) {
                        refreshAgain = false
                        repo.refreshToPayCount()
                    }
                }
        }
    }
