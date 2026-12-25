package app.pantopus.android.data.chats

import app.pantopus.android.data.api.models.chats.ChatItemActBody
import app.pantopus.android.data.api.models.chats.ChatItemCardDto
import app.pantopus.android.data.api.models.chats.ChatItemCardsBody
import app.pantopus.android.data.api.models.chats.ChatItemCheckBody
import app.pantopus.android.data.api.models.chats.ChatItemCheckResponse
import app.pantopus.android.data.api.models.chats.ChatItemHomeDto
import app.pantopus.android.data.api.models.chats.ChatItemMenuDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.ChatItemApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The cards of the messages on screen. A message brings its card with it; one that came in live, or is still being
 * sent, doesn't, so those are asked for here. What is on screen is read again now and then ([read]), so a plan that
 * filled up or a price that changed shows.
 */
@Singleton
class ChatItemRepository
    @Inject
    constructor(
        private val api: ChatItemApi,
    ) {
        /** [base] is the card the message carried when [card] was read: a message read again since brings a newer one. */
        data class Entry(val base: ChatItemCardDto?, val card: ChatItemCardDto?)

        private val _entries = MutableStateFlow<Map<String, Entry>>(emptyMap())

        /** By message id. */
        val entries: StateFlow<Map<String, Entry>> = _entries.asStateFlow()

        private val _picked = MutableStateFlow<Map<String, ChatItemCardDto>>(emptyMap())

        /** What was picked to send, by `kind:id`, for the bubble that is still on its way. */
        val picked: StateFlow<Map<String, ChatItemCardDto>> = _picked.asStateFlow()

        fun remember(card: ChatItemCardDto) = _picked.update { it + (card.ref to card) }

        /** Reads these messages' cards; [bases] are the ones they carry. Offline or busy, what is on screen stays: then false. */
        suspend fun read(bases: Map<String, ChatItemCardDto?>): Boolean {
            var all = true
            bases.keys.filterNot { it.startsWith("client_") }.chunked(PAGE).forEach { ids ->
                val result = safeApiCall { api.cards(ChatItemCardsBody(ids)) }
                if (result is NetworkResult.Success) {
                    _entries.update { known -> known + ids.associateWith { Entry(bases[it], result.data.cards[it]) } }
                } else {
                    all = false
                }
            }
            return all
        }

        suspend fun act(
            messageId: String,
            action: String,
            input: Map<String, Any>,
            base: ChatItemCardDto?,
        ): NetworkResult<ChatItemCardDto?> {
            val result = safeApiCall { api.act(ChatItemActBody(messageId, action, input)) }
            if (result is NetworkResult.Success) _entries.update { it + (messageId to Entry(base, result.data.card)) }
            return result.map { it.card }
        }

        suspend fun menu(
            roomId: String,
            asBusinessUserId: String?,
        ): NetworkResult<ChatItemMenuDto> = safeApiCall { api.menu(roomId, asBusinessUserId) }

        suspend fun mine(
            roomId: String?,
            kind: String?,
            search: String?,
            asBusinessUserId: String?,
            toInvite: Boolean = false,
        ): NetworkResult<List<ChatItemCardDto>> =
            safeApiCall { api.mine(roomId, kind, search, asBusinessUserId, "invite".takeIf { toInvite }) }.map { it.cards }

        suspend fun homes(): NetworkResult<List<ChatItemHomeDto>> = safeApiCall { api.homes() }.map { it.homes }

        suspend fun check(
            kind: String,
            id: String,
            userIds: List<String>,
            roomId: String? = null,
        ): NetworkResult<ChatItemCheckResponse> = safeApiCall { api.check(ChatItemCheckBody(kind, id, roomId, userIds)) }

        /** Sign-out: the cards go with the account's chats. */
        fun clear() {
            _entries.value = emptyMap()
            _picked.value = emptyMap()
        }

        private inline fun <A, B> NetworkResult<A>.map(transform: (A) -> B): NetworkResult<B> =
            when (this) {
                is NetworkResult.Success -> NetworkResult.Success(transform(data))
                is NetworkResult.Failure -> this
            }

        private companion object {
            const val PAGE = 100
        }
    }
