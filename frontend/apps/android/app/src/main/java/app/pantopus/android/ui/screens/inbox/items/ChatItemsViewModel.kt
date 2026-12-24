package app.pantopus.android.ui.screens.inbox.items

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.chats.ChatItemActionDto
import app.pantopus.android.data.api.models.chats.ChatItemCardDto
import app.pantopus.android.data.api.models.chats.ChatItemHomeDto
import app.pantopus.android.data.api.models.chats.ChatItemMenuDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.TokenStorage
import app.pantopus.android.data.chats.ChatItemRepository
import app.pantopus.android.ui.screens.inbox.conversation.ChatItemBubble
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Which button is being answered on which message, and why the last answer didn't go. */
data class ChatItemAnswering(
    val messageId: String,
    val actionId: String? = null,
    val problem: String? = null,
)

/** The cards in a conversation: read for what is on screen, and answered. */
@HiltViewModel
class ChatItemsViewModel
    @Inject
    constructor(
        private val repo: ChatItemRepository,
        private val tokens: TokenStorage,
    ) : ViewModel() {
        val entries = repo.entries
        val picked = repo.picked

        private val _answering = MutableStateFlow<Map<String, ChatItemAnswering>>(emptyMap())
        val answering: StateFlow<Map<String, ChatItemAnswering>> = _answering.asStateFlow()

        private val shown = mutableMapOf<String, ChatItemCardDto?>()
        private val wanted = mutableMapOf<String, ChatItemCardDto?>()

        /** The message's revision when its card was asked for here. */
        private val readAt = mutableMapOf<String, Long?>()
        private var asking: Job? = null

        /** A card came on screen: one the message didn't bring is asked for, a page at a time. */
        fun appeared(item: ChatItemBubble) {
            shown[item.messageId] = item.card
            if (item.card != null || (entries.value[item.messageId]?.card != null && readAt[item.messageId] == item.revision)) return
            readAt[item.messageId] = item.revision
            wanted[item.messageId] = null
            if (asking?.isActive == true) return
            asking =
                viewModelScope.launch {
                    delay(GATHER_MS)
                    val ids = wanted.toMap()
                    wanted.clear()
                    repo.read(ids)
                }
        }

        fun left(messageId: String) {
            shown.remove(messageId)
        }

        /** What is on screen may have changed: read again when the chat comes back, and once a minute while it shows. */
        suspend fun keepFresh() {
            while (true) {
                if (shown.isNotEmpty()) repo.read(shown.toMap())
                delay(REFRESH_MS)
            }
        }

        fun answer(
            item: ChatItemBubble,
            action: ChatItemActionDto,
            input: Map<String, Any> = emptyMap(),
            onDone: () -> Unit = {},
        ) {
            note(item.messageId, ChatItemAnswering(item.messageId, actionId = action.id))
            viewModelScope.launch {
                when (val result = repo.act(item.messageId, action.id, input, item.card)) {
                    is NetworkResult.Success -> {
                        note(item.messageId, null)
                        onDone()
                    }
                    is NetworkResult.Failure -> refuse(item.messageId, result.error.message)
                }
            }
        }

        /** The button waits while something is read for it (where the person is). */
        fun wait(
            messageId: String,
            actionId: String,
        ) = note(messageId, ChatItemAnswering(messageId, actionId = actionId))

        fun refuse(
            messageId: String,
            problem: String?,
        ) = note(messageId, problem?.let { ChatItemAnswering(messageId, problem = it) })

        private fun note(
            messageId: String,
            state: ChatItemAnswering?,
        ) = _answering.update { if (state == null) it - messageId else it + (messageId to state) }

        suspend fun menu(
            roomId: String,
            asBusinessUserId: String?,
        ): ChatItemMenuDto? = (repo.menu(roomId, asBusinessUserId) as? NetworkResult.Success)?.data

        suspend fun mine(
            roomId: String?,
            kind: String?,
            search: String?,
            asBusinessUserId: String?,
            toInvite: Boolean,
        ): List<ChatItemCardDto>? = (repo.mine(roomId, kind, search, asBusinessUserId, toInvite) as? NetworkResult.Success)?.data

        suspend fun homes(): List<ChatItemHomeDto>? = (repo.homes() as? NetworkResult.Success)?.data

        fun remember(card: ChatItemCardDto) = repo.remember(card)

        /** A chat's own files are read with the person's sign-in; nothing else gets it. */
        suspend fun mediaHeaders(): Map<String, String> = tokens.accessToken()?.let { mapOf("Authorization" to "Bearer $it") }.orEmpty()

        private companion object {
            const val GATHER_MS = 60L
            const val REFRESH_MS = 60_000L
        }
    }
