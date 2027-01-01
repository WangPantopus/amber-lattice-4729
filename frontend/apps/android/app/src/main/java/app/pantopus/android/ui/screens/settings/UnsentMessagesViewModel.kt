package app.pantopus.android.ui.screens.settings

import androidx.lifecycle.ViewModel
import app.pantopus.android.data.chats.ChatOutbox
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

/** Chat messages still waiting to go out: signing out deletes them with everything else. */
@HiltViewModel
class UnsentMessagesViewModel
    @Inject
    constructor(outbox: ChatOutbox) : ViewModel() {
        val waiting = outbox.entries
    }
