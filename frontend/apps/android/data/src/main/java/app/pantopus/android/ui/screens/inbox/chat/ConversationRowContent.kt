@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.inbox.chat

import androidx.compose.runtime.Immutable

/** Variant for the per-row avatar treatment. */
sealed interface ConversationRowVariant {
    data object Dm : ConversationRowVariant

    data class Group(
        val extraAvatars: List<String> = emptyList(),
        val extraCount: Int = 0,
        /** A group chat people started: it goes by one mark, not by its members' initials. */
        val startedByPeople: Boolean = false,
    ) : ConversationRowVariant

    data object AiAssistant : ConversationRowVariant
}

/** Identity disclosure chip rendered next to the name. */
enum class ConversationIdentityChip(val label: String) {
    Business("Business"),
    Home("Home"),
}

/**
 * One topic pill under a row's preview — projected from
 * `UnifiedConversationDto.topics` (title + type drive label + icon).
 */
@Immutable
data class ConversationRowTopic(
    val title: String,
    val topicType: String,
)

/** Render-only content for one row. */
@Immutable
data class ConversationRowContent(
    val id: String,
    val variant: ConversationRowVariant,
    val displayName: String,
    val initials: String,
    val avatarUrl: String?,
    val identityChip: ConversationIdentityChip?,
    val verified: Boolean,
    val preview: String,
    val timeLabel: String,
    val unread: Int,
    val pinned: Boolean,
    val topicKinds: Set<String>,
    /** Stable key for mute/hide persistence — `person:<id>` or `room:<id>`. */
    val storageKey: String,
    /** Whether the user muted notifications for this conversation. */
    val isMuted: Boolean = false,
    /** Per-row topic pills (first 2 render, the rest collapse to "+N"). */
    val topics: List<ConversationRowTopic> = emptyList(),
    /** Backing gig for gig-room rows — plumbs the A15 pinned context strip. */
    val gigId: String? = null,
    val lastMessageAt: String? = null,
    /** The last message replies to a Moment (board N3): its line and its small picture. */
    val momentReply: ConversationMomentReply? = null,
    /** The rooms a chat with one person stands for: a message written in one of them (from an order, a task) is this row's. */
    val roomIds: List<String> = emptyList(),
    /** A chat with a business, which goes by its whole name. */
    val isBusiness: Boolean = false,
)

/** "Replied to your Moment" over a conversation's preview, with the Moment's picture at the row's end (board N3). */
@Immutable
data class ConversationMomentReply(
    val momentId: String,
    val label: String,
    /** Null for a text card and once the Moment ended. */
    val thumbUrl: String?,
    val ended: Boolean,
    /** A live text card's color (contract v3.2): its small picture is that color; teal when the server doesn't say. */
    val background: String? = null,
)
