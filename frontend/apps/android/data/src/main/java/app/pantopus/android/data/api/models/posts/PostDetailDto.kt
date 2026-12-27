package app.pantopus.android.data.api.models.posts

import app.pantopus.android.core.identity.MadeUpUsername
import app.pantopus.android.data.api.models.feed.FeedQuotedPost
import app.pantopus.android.data.api.models.feed.PEN_NAME_TYPE
import app.pantopus.android.data.api.models.pulse.PostLifecycleMetadata
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * Supports legacy user columns and the public identity projection emitted
 * by `attachIdentityAuthors` (displayName, handle, avatarUrl).
 */
@JsonClass(generateAdapter = true)
data class PostCreatorDto(
    /** Null for a curator or a removed account's row. */
    val id: String?,
    val username: String?,
    val name: String?,
    @Json(name = "first_name") val firstName: String?,
    @Json(name = "last_name") val lastName: String?,
    @Json(name = "profile_picture_url") val profilePictureUrl: String?,
    val city: String?,
    val state: String?,
    @Json(name = "account_type") val accountType: String?,
    @Json(name = "displayName") val projectedDisplayName: String? = null,
    val handle: String? = null,
    val avatarUrl: String? = null,
    /** The identity projection's kind: `business` for a post written as a business, whose [id] is then the business's. */
    @Json(name = "type") val identityType: String? = null,
    /** A made-up name; older servers leave it out. */
    val madeUp: Boolean? = null,
    /** `made_up_name`, `verified_home` under a made-up name. */
    val badges: List<String>? = null,
    /** Reaches only the person who wrote it under their made-up name. */
    val isYou: Boolean? = null,
    /** Wave B: business comment author fields (`kind == "business"`, `verified`, `href`). */
    val kind: String? = null,
    val verified: Boolean? = null,
    val href: String? = null,
) {
    /** A made-up name's projection (`type: "pen_name"`). */
    val isPenName: Boolean get() = madeUp == true || identityType == PEN_NAME_TYPE

    /**
     * The page a business author opens: its id, while the business is published (the identity carries its
     * handle only then, as the web's `/b/` link). Null for other authors and for a business without a page.
     */
    val businessPageId: String?
        get() = id?.takeIf { identityType == "business" && !(handle ?: username).isNullOrEmpty() }

    /** Best-effort display name across the various populated fields. */
    val displayName: String
        get() {
            if (!projectedDisplayName.isNullOrBlank()) return projectedDisplayName
            if (!name.isNullOrEmpty()) return name
            val combined = listOfNotNull(firstName, lastName).filter { it.isNotEmpty() }.joinToString(" ")
            if (combined.isNotEmpty()) return combined
            MadeUpUsername.handle(handle)?.let { return it }
            MadeUpUsername.handle(username)?.let { return it }
            return "Pantopus user"
        }

    /** "City, ST" if both, else city, else state, else null. */
    val locality: String?
        get() =
            when {
                !city.isNullOrEmpty() && !state.isNullOrEmpty() -> "$city, $state"
                !city.isNullOrEmpty() -> city
                !state.isNullOrEmpty() -> state
                else -> null
            }
}

/** Home reference attached to a post. */
@JsonClass(generateAdapter = true)
data class PostHomeRefDto(
    val id: String,
    val address: String?,
    val city: String?,
    val state: String?,
)

/** Wave B: single server-hydrated action chip on a verified business Pulse comment. */
@JsonClass(generateAdapter = true)
data class PostCommentBusinessAttachmentDto(
    val type: String,
    val id: String? = null,
    @Json(name = "plan_id") val planId: String? = null,
    @Json(name = "event_type_id") val eventTypeId: String? = null,
    @Json(name = "business_id") val businessId: String? = null,
    val label: String,
    val sublabel: String? = null,
    val status: String? = null,
    val href: String? = null,
) {
    val isInactive: Boolean get() = status == "ended" || status == "sold_out"
    val endedWord: String get() = if (status == "sold_out") "Sold out" else "Ended"
}

/**
 * A single comment on a post. Route reference:
 * `backend/routes/posts.js:2157`. A reply whose account was deleted keeps its row without a `user_id` and may
 * have no text, so both read as absent instead of failing the post.
 */
@JsonClass(generateAdapter = true)
data class PostCommentDto(
    val id: String,
    @Json(name = "post_id") val postId: String,
    @Json(name = "user_id") val userId: String?,
    @Json(name = "parent_comment_id") val parentCommentId: String?,
    val comment: String = "",
    @Json(name = "created_at") val createdAt: String,
    @Json(name = "is_deleted") val isDeleted: Boolean = false,
    val userHasLiked: Boolean? = null,
    @Json(name = "like_count") val likeCount: Int? = null,
    val author: PostCreatorDto? = null,
    /** Written under a made-up name; older servers leave it out. */
    @Json(name = "made_up_name") val madeUpName: Boolean? = null,
    /** True only for the person who wrote it under their made-up name. */
    @Json(name = "viewer_is_author") val viewerIsAuthor: Boolean? = null,
    /** Wave B: `'business'` when written by a verified business. */
    @Json(name = "identity_context_type") val identityContextType: String? = null,
    @Json(name = "reply_basis") val replyBasis: String? = null,
    @Json(name = "can_delete") val canDelete: Boolean = false,
    val attachment: PostCommentBusinessAttachmentDto? = null,
) {
    /** A reply under a made-up name. */
    val isMadeUp: Boolean get() = madeUpName == true || author?.isPenName == true
}

/** `GET /api/posts/:id` envelope — see `backend/routes/posts.js:2142`. */
@JsonClass(generateAdapter = true)
data class PostDetailResponse(
    val post: PostDetailDto,
)

/**
 * Post detail — union of columns the handler selects. List endpoints
 * project a smaller subset, so most fields are optional / nullable.
 */
@JsonClass(generateAdapter = true)
data class PostDetailDto(
    val id: String,
    @Json(name = "user_id") val userId: String,
    /** PRF SRV-3: on your own post only, whether it's pinned to your profile; missing when unknown. */
    @Json(name = "profile_pinned") val profilePinned: Boolean? = null,
    val title: String?,
    val content: String = "",
    @Json(name = "post_type") val postType: String?,
    @Json(name = "post_format") val postFormat: String?,
    val purpose: String?,
    @Json(name = "media_urls") val mediaUrls: List<String> = emptyList(),
    @Json(name = "media_types") val mediaTypes: List<String>? = null,
    @Json(name = "media_thumbnails") val mediaThumbnails: List<String> = emptyList(),
    @Json(name = "media_live_urls") val mediaLiveUrls: List<String> = emptyList(),
    @Json(name = "location_name") val locationName: String? = null,
    @Json(name = "created_at") val createdAt: String,
    @Json(name = "updated_at") val updatedAt: String? = null,
    @Json(name = "is_edited") val isEdited: Boolean? = null,
    @Json(name = "like_count") val likeCount: Int = 0,
    @Json(name = "comment_count") val commentCount: Int = 0,
    @Json(name = "share_count") val shareCount: Int? = null,
    @Json(name = "view_count") val viewCount: Int? = null,
    val creator: PostCreatorDto? = null,
    val home: PostHomeRefDto? = null,
    val userHasLiked: Boolean = false,
    /** Each emoji's count, the most used first; missing from older servers. */
    val reactions: List<PostReactionCountDto>? = null,
    /** The signed-in person's own emoji ("❤️"), or null; older servers leave it out. */
    val userReaction: String? = null,
    val userHasSaved: Boolean = false,
    val userHasReposted: Boolean = false,
    val comments: List<PostCommentDto> = emptyList(),
    // Edit-mode prefill fields — see iOS PostDetailDTO parity.
    val visibility: String? = null,
    @Json(name = "read_scope") val readScope: String? = null,
    @Json(name = "allow_external_share") val allowExternalShare: Boolean? = null,
    @Json(name = "moderation_state") val moderationState: String? = null,
    val audience: String? = null,
    @Json(name = "event_date") val eventDate: String? = null,
    /** When the event ends, when the poster named an end time. */
    @Json(name = "event_end_date") val eventEndDate: String? = null,
    @Json(name = "event_venue") val eventVenue: String? = null,
    @Json(name = "lost_found_type") val lostFoundType: String? = null,
    /** How the owner asked to be contacted: `dm`, `comment`, `phone` or `phone|<digits>`. */
    @Json(name = "lost_found_contact_pref") val lostFoundContactPref: String? = null,
    @Json(name = "service_category") val serviceCategory: String? = null,
    @Json(name = "deal_business_name") val dealBusinessName: String? = null,
    @Json(name = "deal_expires_at") val dealExpiresAt: String? = null,
    @Json(name = "safety_alert_kind") val safetyAlertKind: String? = null,
    /** `moderation` when a moderator removed the post. Only its author can still open it then. */
    @Json(name = "archive_reason") val archiveReason: String? = null,
    /** Manual archive can leave `state` open; an archived post has no lifecycle actions. */
    @Json(name = "archived_at") val archivedAt: String? = null,
    /** Lifecycle state: `open`, `solved`, `archived`. */
    val state: String? = null,
    /** How the post ended (S7); null while open. */
    val resolution: String? = null,
    /** When the post ends (S7). */
    @Json(name = "expires_at") val expiresAt: String? = null,
    @Json(name = "post_metadata") val lifecycleMetadata: PostLifecycleMetadata? = null,
    /** "Repost with your words": the post this one quotes, or why it can't be shown; null on an ordinary post. */
    @Json(name = "quoted_post") val quotedPost: FeedQuotedPost? = null,
    /** The identity projection of the author: a made-up name's carries its marks and, for its writer, `isYou`. */
    val author: PostCreatorDto? = null,
    /** Written under a made-up name; older servers leave it out. */
    @Json(name = "made_up_name") val madeUpName: Boolean? = null,
    /** True only for the person who wrote it under their made-up name. */
    @Json(name = "viewer_is_author") val viewerIsAuthor: Boolean? = null,
    /**
     * The reply box offers "Post as" exactly where this is true (contract item 1): any post people nearby read and any
     * made-up-name post; an older server leaves it out, which reads as no.
     */
    @Json(name = "takes_made_up_name_reply") val takesMadeUpNameReply: Boolean? = null,
) {
    /** A post under a made-up name: its page shows the name, its marks and no profile. */
    val isMadeUp: Boolean get() = madeUpName == true || author?.isPenName == true || creator?.isPenName == true

    /** The made-up name's id (Mute and Block act on it); null on every other post. */
    val penNameId: String? get() = if (isMadeUp) (author?.id ?: creator?.id)?.takeIf { it.isNotEmpty() } else null

    /** A moderator removed the post: neighbors can't see it or reply. */
    val isRemovedByModerator: Boolean get() = archiveReason == "moderation"

    /** A plan's own post (Plans marks it `post_metadata.plan`): its event times are real moments. */
    val isPlanPost: Boolean get() = lifecycleMetadata?.plan == true

    /** Where the post's story was published, as on its card; null on most posts. */
    val source: PostSource? get() = lifecycleMetadata?.source

    val canShareExternally: Boolean
        get() =
            !isRemovedByModerator &&
                permitsExternalPostShare(readScope, visibility, audience, allowExternalShare, moderationState)

    /**
     * Whether it could go in a chat: a post for its author's connections has no link to share, but they may open it. The
     * server says who can before anything is sent.
     */
    val canSendInChat: Boolean
        get() = canShareExternally || (!isRemovedByModerator && audience in setOf("connections", "followers"))

    /** Its emoji reactions as the page shows them (an event's are its Going, counted in [likeCount]). */
    val reactionSummary: PostReactionSummary
        get() = PostReactionSummary.of(reactions, likeCount, userReaction, userHasLiked)
}
