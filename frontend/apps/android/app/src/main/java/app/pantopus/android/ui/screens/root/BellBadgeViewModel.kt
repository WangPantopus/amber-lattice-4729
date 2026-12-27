package app.pantopus.android.ui.screens.root

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.notifications.personalBellCount
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.notifications.NotificationsRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * The number on Today's bell (founder, December 26): the unread notices, as the bell on Place counts them. Read each time
 * Today shows and when the app comes back; a failed read keeps the last count, another account starts from zero.
 */
@HiltViewModel
class BellBadgeViewModel
    @Inject
    constructor(
        private val repo: NotificationsRepository,
        auth: AuthRepository,
    ) : ViewModel() {
        private val _count = MutableStateFlow(0)
        val count: StateFlow<Int> = _count.asStateFlow()

        private var signedIn = false
        private var refreshJob: Job? = null

        init {
            viewModelScope.launch {
                auth.state
                    .map { (it as? AuthRepository.State.SignedIn)?.user?.id }
                    .distinctUntilChanged()
                    .collect { userId ->
                        refreshJob?.cancel()
                        _count.value = 0
                        signedIn = userId != null
                        refresh()
                    }
            }
        }

        fun refresh() {
            if (!signedIn || refreshJob?.isActive == true) return
            refreshJob =
                viewModelScope.launch {
                    val unread = (repo.unreadCount() as? NetworkResult.Success)?.data ?: return@launch
                    _count.value = unread.personalBellCount
                }
        }
    }
