@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.inbox

import app.pantopus.android.data.api.models.posts.BusinessReplyAttachmentChoicesDto
import app.pantopus.android.data.api.models.posts.BusinessReplyWeeklyQuotaDto
import app.pantopus.android.ui.theme.PantopusIcon

// Render models for the business-side inbox — the native counterpart of
// RN's `components/business/tabs/InboxTab.tsx`. Two sections behind one
// toggle:
//   · Messages — rooms addressed to the *business* identity
//     (`GET /api/chat/business/:businessUserId/rooms`);
//   · Mentions — neighborhood posts matched to the business
//     (`GET /api/businesses/:businessId/matched-posts`).
// Mirrors iOS `BusinessInboxModels.swift`.

/** Which half of the inbox is showing. RN's `InboxSection`. */
enum class BusinessInboxSection(
    val wire: String,
    val title: String,
    val icon: PantopusIcon,
) {
    Messages("messages", "Messages", PantopusIcon.MessageSquare),
    Mentions("mentions", "Mentions", PantopusIcon.AtSign),
}

/** One conversation row in the Messages section. */
data class BusinessInboxRoom(
    val id: String,
    /** Counterpart display name, falling back to the room name. */
    val title: String,
    /** Counterpart handle without the leading `@`; empty when unknown. */
    val handle: String,
    /** Last message preview; empty when the room has no visible message. */
    val preview: String,
    /** Relative timestamp ("2h ago"); empty when unknown. */
    val timeAgo: String,
    val unreadCount: Int,
    /** The counterpart's photo; their initials show without one. */
    val avatarUrl: String? = null,
) {
    val isUnread: Boolean get() = unreadCount > 0
}

/** One post row in the Mentions section. */
data class BusinessInboxMention(
    val id: String,
    /** Post author's display name ("Someone" when the serializer omits it). */
    val authorName: String,
    val avatarUrl: String?,
    /** Title when present, otherwise the body (RN `post.title || post.content`). */
    val body: String,
    val timeAgo: String,
    /** "3 likes · 2 comments"; empty when both counts are zero. */
    val engagement: String,
    /** The post's title, over the question in [body]; empty without one. */
    val title: String = "",
    /** Wave B: mention | place_tag | organic_match, whether already replied, and whether reply is allowed. */
    val replyBasis: String? = null,
    val alreadyReplied: Boolean = false,
    val canReply: Boolean = false,
)

/**
 * Render state for the active inbox section. Each section loads
 * independently so switching tabs never blanks the other half.
 */
sealed interface BusinessInboxUiState {
    data object Loading : BusinessInboxUiState

    data class LoadedRooms(
        val rooms: List<BusinessInboxRoom>,
        val hasMore: Boolean = false,
        val loadingMore: Boolean = false,
        val loadError: String? = null,
        val retryFromStart: Boolean = false,
    ) : BusinessInboxUiState

    data class LoadedMentions(
        val mentions: List<BusinessInboxMention>,
        val weeklyReplies: BusinessReplyWeeklyQuotaDto? = null,
        val canReplyAsBusiness: Boolean = false,
        val verificationRequired: Boolean = false,
        val attachmentChoices: BusinessReplyAttachmentChoicesDto? = null,
    ) : BusinessInboxUiState

    data object Empty : BusinessInboxUiState

    data class Error(val message: String) : BusinessInboxUiState
}
