package app.pantopus.android.ui.screens.inbox.items

import android.os.SystemClock
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.chats.ChatItemActionDto
import app.pantopus.android.data.api.models.chats.ChatItemCardDto
import app.pantopus.android.data.api.models.chats.ChatItemHomeDto
import app.pantopus.android.data.api.models.chats.ChatItemMenuDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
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

        /** When each message's last answer came back. */
        private val answeredAt = mutableMapOf<String, Long>()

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

        /** The second of two quick taps on "I'll do it" isn't an answer to what has taken that button's place. */
        fun justAnswered(messageId: String): Boolean = answeredAt[messageId]?.let { SystemClock.uptimeMillis() - it < REST_MS } == true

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
                        answeredAt[item.messageId] = SystemClock.uptimeMillis()
                        note(item.messageId, null)
                        onDone()
                    }
                    is NetworkResult.Failure -> {
                        val problem = problemAfter(item, action, result.error)
                        answeredAt[item.messageId] = SystemClock.uptimeMillis()
                        refuse(item.messageId, problem)
                        if (problem == null) onDone()
                    }
                }
            }
        }

        /** What is left to say after an answer that didn't come back well; null once the card itself shows that it went through. */
        private suspend fun problemAfter(
            item: ChatItemBubble,
            action: ChatItemActionDto,
            error: NetworkError,
        ): String? {
            val refused = (error.code ?: 0) in REFUSALS && error.code != TIMED_OUT
            // Answered, taken back or closed meanwhile, or only the answer was lost: the card says how it stands now.
            val read = (!refused || error.code == CONFLICT) && repo.read(mapOf(item.messageId to item.card))
            val offered = entries.value[item.messageId]?.card?.actions.orEmpty().any { it.id == action.id }
            return when {
                refused -> error.message
                !read -> "We couldn't tell if that went through."
                offered -> "That didn't send. Try again."
                else -> null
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

        private companion object {
            const val GATHER_MS = 60L
            const val REFRESH_MS = 60_000L
            const val REST_MS = 500L
            const val CONFLICT = 409
            const val TIMED_OUT = 408
            val REFUSALS = 400..499
        }
    }
