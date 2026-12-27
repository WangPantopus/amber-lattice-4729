package app.pantopus.android.data.chats

import app.pantopus.android.data.api.models.chats.AddToGroupChatBody
import app.pantopus.android.data.api.models.chats.AddToGroupChatResponse
import app.pantopus.android.data.api.models.chats.CreateGroupChatBody
import app.pantopus.android.data.api.models.chats.GroupChatRoomDto
import app.pantopus.android.data.api.models.chats.GroupPeopleResponse
import app.pantopus.android.data.api.models.chats.RenameGroupChatBody
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.GroupChatApi
import javax.inject.Inject
import javax.inject.Singleton

/** Group chats people start themselves. Each change marks the Messages list for reading again. */
@Singleton
class GroupChatRepository
    @Inject
    constructor(
        private val api: GroupChatApi,
        private val chats: ChatRepository,
    ) {
        /** Whether this person may start a group. False when it can't be read. */
        suspend fun mayStart(): Boolean = (safeApiCall { api.groupChatsFlag() } as? NetworkResult.Success)?.data?.enabled == true

        suspend fun people(roomId: String? = null): NetworkResult<GroupPeopleResponse> = safeApiCall { api.people(roomId) }

        suspend fun create(
            id: String,
            name: String,
            memberIds: List<String>,
        ): NetworkResult<GroupChatRoomDto> = changing { api.create(CreateGroupChatBody(id, name, memberIds)).room }

        suspend fun rename(
            roomId: String,
            name: String,
        ): NetworkResult<GroupChatRoomDto> = changing { api.rename(roomId, RenameGroupChatBody(name)).room }

        suspend fun add(
            roomId: String,
            memberIds: List<String>,
        ): NetworkResult<AddToGroupChatResponse> = changing { api.add(roomId, AddToGroupChatBody(memberIds)) }

        /** Removes someone, or leaves the group with one's own id. */
        suspend fun remove(
            roomId: String,
            userId: String,
        ): NetworkResult<Unit> = changing { api.remove(roomId, userId).close() }

        suspend fun close(roomId: String): NetworkResult<Unit> = changing { api.close(roomId).close() }

        private suspend fun <T> changing(call: suspend () -> T): NetworkResult<T> =
            safeApiCall { call() }.also { if (it is NetworkResult.Success) chats.conversationsChanged() }
    }
