package app.pantopus.android.ui.screens.inbox.chat

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.chats.resolvedText
import app.pantopus.android.data.chats.ChatOutbox
import app.pantopus.android.data.chats.ChatOutboxEntry
import app.pantopus.android.data.network.NetworkMonitor
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import javax.inject.Inject

/**
 * What still waits on this phone to go out, by the chat's key: its last line in the list until it has (the iPhone's
 * `ChatListViewModel.unsentLines`). Only messages in the person's own name.
 */
@HiltViewModel
class UnsentMessagesViewModel
    @Inject
    constructor(
        outbox: ChatOutbox,
        network: NetworkMonitor,
    ) : ViewModel() {
        val lines: StateFlow<Map<String, String>> =
            combine(outbox.entries, network.isOnline, ::unsentLines)
                .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_AFTER_MS), emptyMap())

        private companion object {
            const val STOP_AFTER_MS = 5_000L
        }
    }

/** The waiting line of [row]'s chat, written to the person or in any of their rooms. */
internal fun Map<String, String>.lineOf(row: ConversationRowContent): String? =
    if (isEmpty()) null else this[row.storageKey] ?: row.roomIds.firstNotNullOfOrNull { this["room:$it"] }

/** "Not sent yet: See you at five", or "Not sent: …" once it stopped trying; nothing for one on its way right now. */
internal fun unsentLines(
    entries: List<ChatOutboxEntry>,
    isOnline: Boolean,
): Map<String, String> =
    buildMap {
        entries.filter { it.target.asBusinessUserId == null }.forEach { entry ->
            val state =
                when {
                    entry.terminal || entry.refused -> "Not sent"
                    entry.attempts > 0 || !isOnline -> "Not sent yet"
                    else -> return@forEach
                }
            val oneImage = entry.attachments.singleOrNull()?.mimeType?.startsWith("image/") == true
            val what = entry.pending.resolvedText.trim().ifEmpty { if (oneImage) "a photo" else "your message" }
            put("${entry.target.kind}:${entry.target.id}", "$state: $what")
        }
    }
