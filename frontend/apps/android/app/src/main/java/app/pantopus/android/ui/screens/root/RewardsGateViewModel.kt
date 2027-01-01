package app.pantopus.android.ui.screens.root

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.rewards.RewardsRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Whether the side menu has a "Rewards" row: only from a server that has punch cards. Asked again as the menu opens. */
@HiltViewModel
class RewardsGateViewModel
    @Inject
    constructor(
        private val rewards: RewardsRepository,
        private val auth: AuthRepository,
    ) : ViewModel() {
        val on: StateFlow<Boolean> = rewards.on

        private var job: Job? = null

        init {
            // Signing out, or in as somebody else, takes the last account's answer with it.
            viewModelScope.launch {
                auth.state.collect { state ->
                    if (state != AuthRepository.State.Unknown) rewards.readBy((state as? AuthRepository.State.SignedIn)?.user?.id)
                }
            }
        }

        fun refresh() {
            if (job?.isActive == true || auth.state.value !is AuthRepository.State.SignedIn) return
            job = viewModelScope.launch { rewards.myCards() }
        }
    }
