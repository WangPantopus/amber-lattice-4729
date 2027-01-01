package app.pantopus.android.data.api.models.chats

import app.pantopus.android.data.api.models.ai.AICareConfirmDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/** A button on a card. [needs] is what the app asks for before it sends the answer. */
@JsonClass(generateAdapter = true)
data class ChatItemActionDto(
    val id: String,
    val label: String,
    val style: String = "plain",
    /** `home`, `location`, `business`, `time` or `quote`. */
    val needs: String? = null,
    /** Asked first, in these words; the answer goes out only after the yes. */
    val confirm: AICareConfirmDto? = null,
)

/**
 * The card of anything in Pantopus, in a chat, as the server worked it out for the person reading it
 * (`backend/services/chatItems`).
 */
@JsonClass(generateAdapter = true)
data class ChatItemCardDto(
    val kind: String,
    val id: String,
    /** False: gone, or not something this reader may open. It then says nothing about it. */
    val available: Boolean = false,
    val label: String = "",
    val icon: String = "",
    val title: String = "",
    val detail: String? = null,
    val note: String? = null,
    val tone: String? = null,
    @Json(name = "image_url") val imageUrl: String? = null,
    @Json(name = "starts_at") val startsAt: String? = null,
    /** A path on the web, which the app's link router opens here. */
    val href: String? = null,
    @Json(name = "action_label") val actionLabel: String? = null,
    val actions: List<ChatItemActionDto> = emptyList(),
    /** Only in the + sheet of a one-to-one chat: false when the other person couldn't open it. */
    @Json(name = "they_can_see") val theyCanSee: Boolean? = null,
    /** Only in a list to pick from: the heading it goes under, "Plans". */
    val group: String? = null,
) {
    val ref: String get() = "$kind:$id"
}

/** What a request asks its sender for: `text`, `time`, `home` or `plan`. */
@JsonClass(generateAdapter = true)
data class ChatAskFieldDto(
    val key: String,
    val kind: String,
    val label: String,
    val placeholder: String? = null,
    val max: Int? = null,
)

@JsonClass(generateAdapter = true)
data class ChatAskKindDto(
    val type: String,
    val label: String,
    val icon: String = "",
    val fields: List<ChatAskFieldDto> = emptyList(),
    /** What happens when it is sent, when its fields don't say it, and what its button says. */
    val about: String? = null,
    val submit: String = "Send",
)

@JsonClass(generateAdapter = true)
data class ChatItemKindDto(
    val kind: String,
    val label: String,
    val icon: String = "",
)

/** What someone can send and ask for in one conversation. [reason] says why not, in place of what can be sent. */
@JsonClass(generateAdapter = true)
data class ChatItemMenuDto(
    @Json(name = "can_share") val canShare: Boolean = false,
    val reason: String? = null,
    val send: List<ChatItemKindDto> = emptyList(),
    val ask: List<ChatAskKindDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class ChatItemMineResponse(
    val cards: List<ChatItemCardDto> = emptyList(),
)

/** By message id. */
@JsonClass(generateAdapter = true)
data class ChatItemCardsResponse(
    val cards: Map<String, ChatItemCardDto> = emptyMap(),
)

@JsonClass(generateAdapter = true)
data class ChatItemActResponse(
    val card: ChatItemCardDto? = null,
)

@JsonClass(generateAdapter = true)
data class ChatItemHomeDto(
    val id: String,
    val name: String,
    val address: String,
)

@JsonClass(generateAdapter = true)
data class ChatItemHomesResponse(
    val homes: List<ChatItemHomeDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class ChatItemPersonDto(
    val id: String,
    val name: String,
)

@JsonClass(generateAdapter = true)
data class ChatItemCheckResponse(
    val card: ChatItemCardDto,
    @Json(name = "cannot_see") val cannotSee: List<ChatItemPersonDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class ChatItemCardsBody(
    @Json(name = "message_ids") val messageIds: List<String>,
)

/** A time two people agreed on in their chat, for "Make it a plan": `GET /api/chat/items/agreed/:messageId`. */
@JsonClass(generateAdapter = true)
data class AgreedTimeDto(
    val id: String,
    val title: String = "",
    @Json(name = "starts_at") val startsAt: String,
    val with: AgreedPersonDto,
    /** The plan one of the two already made of it. */
    @Json(name = "plan_id") val planId: String? = null,
    /** Whether this person can open that plan: whoever made it, and the other once they are invited. */
    @Json(name = "can_open") val canOpen: Boolean? = null,
)

@JsonClass(generateAdapter = true)
data class AgreedPersonDto(
    val id: String,
    val name: String = "",
)

@JsonClass(generateAdapter = true)
data class AgreedTimeResponse(
    val agreed: AgreedTimeDto,
)

@JsonClass(generateAdapter = true)
data class AgreedPlanBody(
    @Json(name = "plan_id") val planId: String,
)

@JsonClass(generateAdapter = true)
data class ChatItemActBody(
    @Json(name = "message_id") val messageId: String,
    val action: String,
    val input: Map<String, Any>,
)

@JsonClass(generateAdapter = true)
data class ChatItemCheckBody(
    val kind: String,
    val id: String,
    @Json(name = "room_id") val roomId: String? = null,
    @Json(name = "user_ids") val userIds: List<String> = emptyList(),
)
