package app.pantopus.android.ui.screens.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.chats.ChatOutbox
import app.pantopus.android.data.orders.DeliveryPhotos
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import javax.inject.Inject

/** Chat messages, and photos of a delivery, still waiting to go out: signing out deletes them with everything else. */
@HiltViewModel
class UnsentMessagesViewModel
    @Inject
    constructor(outbox: ChatOutbox, photos: DeliveryPhotos) : ViewModel() {
        val waiting = outbox.entries

        /** How many photos still go by themselves. */
        val deliveries: StateFlow<Int> =
            photos.waiting
                .map { mine -> mine.values.count { it.waits } }
                .stateIn(viewModelScope, SharingStarted.Eagerly, 0)
    }
