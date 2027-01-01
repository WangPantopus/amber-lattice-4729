package app.pantopus.android.data.api.models.chats

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/** Someone this person may put in a group chat: a connection, or someone in their home. */
@JsonClass(generateAdapter = true)
data class GroupPersonDto(
    val id: String,
    val name: String = "Pantopus member",
    val username: String? = null,
    @Json(name = "avatar_url") val avatarUrl: String? = null,
    /** In the group asked about already. */
    @Json(name = "in_group") val inGroup: Boolean = false,
)

/** `GET /api/chat/group/people`. */
@JsonClass(generateAdapter = true)
data class GroupPeopleResponse(
    /** The most people a group can have, its owner included. */
    val limit: Int = 0,
    val people: List<GroupPersonDto> = emptyList(),
)

/** `POST /api/chat/group`. [id] is made once per new group: sent again after a lost answer, it finds the group already made. */
@JsonClass(generateAdapter = true)
data class CreateGroupChatBody(
    val id: String,
    val roomName: String,
    val participantIds: List<String>,
)

@JsonClass(generateAdapter = true)
data class CreateGroupChatResponse(
    val room: GroupChatRoomDto,
)

/** `PUT /api/chat/rooms/:roomId`. */
@JsonClass(generateAdapter = true)
data class RenameGroupChatBody(
    val roomName: String,
)

@JsonClass(generateAdapter = true)
data class GroupChatRoomDto(
    val id: String,
    val name: String? = null,
)

@JsonClass(generateAdapter = true)
data class RenameGroupChatResponse(
    val room: GroupChatRoomDto,
)

/** `POST /api/chat/rooms/:roomId/participants`. */
@JsonClass(generateAdapter = true)
data class AddToGroupChatBody(
    val userIds: List<String>,
)

@JsonClass(generateAdapter = true)
data class AddToGroupChatResponse(
    /** Who was added; anyone in it already is left out. */
    val added: List<String> = emptyList(),
    val memberCount: Int? = null,
)

/** `room.group` on `GET /api/chat/rooms/:roomId`: what the reader may do in a group people started. */
@JsonClass(generateAdapter = true)
data class ChatRoomGroup(
    val limit: Int = 0,
    @Json(name = "member_count") val memberCount: Int = 0,
    /** `owner`, `admin` or `member`; null once they left or were removed. */
    val role: String? = null,
    @Json(name = "can_rename") val canRename: Boolean = false,
    @Json(name = "can_add") val canAdd: Boolean = false,
    @Json(name = "can_remove") val canRemove: Boolean = false,
    @Json(name = "can_close") val canClose: Boolean = false,
    @Json(name = "can_leave") val canLeave: Boolean = false,
)
