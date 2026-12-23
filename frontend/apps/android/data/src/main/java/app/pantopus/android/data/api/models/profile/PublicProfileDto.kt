package app.pantopus.android.data.api.models.profile

import app.pantopus.android.core.identity.MadeUpUsername
import app.pantopus.android.data.api.models.common.JsonValue
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * Inline review row on the public profile. Source:
 * `backend/routes/users.js:2089`.
 */
@JsonClass(generateAdapter = true)
data class PublicProfileReview(
    val id: String?,
    @Json(name = "reviewer_id") val reviewerId: String?,
    @Json(name = "reviewee_id") val revieweeId: String?,
    val rating: Int,
    val content: String?,
    @Json(name = "created_at") val createdAt: String?,
    @Json(name = "reviewer_name") val reviewerName: String?,
    @Json(name = "reviewer_avatar") val reviewerAvatar: String?,
    @Json(name = "reviewer_username") val reviewerUsername: String?,
    /** The review's text, as the server sends it (the Review row's `comment`); [content] is an older name for it. */
    val comment: String? = null,
    /** The reviewed business's published reply (the Review row's `owner_response`); null until it answers. */
    @Json(name = "owner_response") val ownerResponse: String? = null,
    /** They paid the business through Pantopus before writing; only the server says so (Wave C). */
    @Json(name = "paid_customer") val paidCustomer: Boolean? = null,
    /** Its photos, in the order they were added. */
    @Json(name = "media_urls") val mediaUrls: List<String>? = null,
)

/**
 * `GET /api/users/id/:id` response — route `backend/routes/users.js:2041`.
 * Shape diverges from `/api/users/profile`: aggregated stats live at the
 * top level (gigs_posted, average_rating, …), reviews are inlined,
 * private fields are omitted.
 */
@JsonClass(generateAdapter = true)
data class PublicProfileDto(
    val id: String,
    val username: String = "",
    val firstName: String? = null,
    val lastName: String? = null,
    val name: String? = null,
    val bio: String? = null,
    val tagline: String? = null,
    @Json(name = "avatar_url") val avatarUrl: String? = null,
    @Json(name = "profile_picture_url") val profilePictureUrl: String? = null,
    val city: String? = null,
    val state: String? = null,
    val accountType: String? = null,
    val verified: Boolean? = null,
    val residency: JsonValue? = null,
    @Json(name = "created_at") val createdAt: String? = null,
    @Json(name = "gigs_posted") val gigsPosted: Int? = null,
    @Json(name = "gigs_completed") val gigsCompleted: Int? = null,
    @Json(name = "average_rating") val averageRating: Double? = null,
    @Json(name = "review_count") val reviewCount: Int? = null,
    @Json(name = "followers_count") val followersCount: Int? = null,
    val reviews: List<PublicProfileReview> = emptyList(),
    val socialLinks: JsonValue? = null,
    val skills: List<String> = emptyList(),
    /** True when the server made the username up (user_…, or the pre-October-7 kind built from the email address). */
    val usernameIsGenerated: Boolean? = null,
    /** PRF SRV-1: what the person did around the neighborhood; null when the counts couldn't be read. */
    val contributions: ProfileContributions? = null,
    /** PRF SRV-2: the person's prompt answers in saved order (the app owns the prompt text). */
    val prompts: List<ProfilePromptDto>? = null,
    /** Set on a Preview as answer (`?as=`): the audience the server answered as. */
    @Json(name = "preview_as") val previewAs: String? = null,
) {
    /** The username when the person chose it; null for a made-up one. */
    val chosenUsername: String?
        get() = if (usernameIsGenerated == true) null else MadeUpUsername.chosen(username)

    /** False when the profile has neither a name nor a chosen username. */
    val hasName: Boolean
        get() = !name.isNullOrEmpty() || !firstName.isNullOrEmpty() || !lastName.isNullOrEmpty() || chosenUsername != null

    /** Best-effort display name. */
    val displayName: String
        get() {
            if (!name.isNullOrEmpty()) return name
            val combined = listOfNotNull(firstName, lastName).filter { it.isNotEmpty() }.joinToString(" ")
            if (combined.isNotEmpty()) return combined
            return chosenUsername?.let { "@$it" } ?: "Pantopus member"
        }

    /** "City, ST" if both present. */
    val locality: String?
        get() =
            when {
                !city.isNullOrEmpty() && !state.isNullOrEmpty() -> "$city, $state"
                !city.isNullOrEmpty() -> city
                else -> state
            }
}

/** One prompt answer (PRF SRV-2): [key] from the catalog, [answer] 1–120 characters of plain text. */
@JsonClass(generateAdapter = true)
data class ProfilePromptDto(
    val key: String,
    val answer: String,
)
