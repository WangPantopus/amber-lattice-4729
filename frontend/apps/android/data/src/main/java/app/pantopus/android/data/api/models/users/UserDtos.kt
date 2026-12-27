package app.pantopus.android.data.api.models.users

import app.pantopus.android.data.api.models.common.JsonValue
import app.pantopus.android.data.api.models.profile.ProfilePromptDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * Compact session-identity projection. Build via the companion helpers
 * from the richer login / profile responses.
 */
@JsonClass(generateAdapter = true)
data class UserDto(
    val id: String,
    val email: String,
    @Json(name = "display_name") val displayName: String?,
    @Json(name = "avatar_url") val avatarUrl: String?,
    /**
     * P1.1 — true when the backend reports `role == "admin"`. Drives the
     * Admin section on the Settings index + the admin-only Review-claims
     * gate. Defaults to `false` so existing UserDto call sites compile
     * unchanged.
     */
    @Json(name = "is_admin") val isAdmin: Boolean = false,
    /**
     * P6.6 — public handle (`@username`) surfaced in session state so
     * [app.pantopus.android.ui.screens.root.RootSessionViewModel] can open
     * the public-profile setup. Defaults to `""` so existing UserDto call
     * sites compile unchanged.
     */
    val username: String = "",
)

/**
 * Social-link bundle inside [UserProfile]. Route:
 * `backend/routes/users.js:1427`.
 */
@JsonClass(generateAdapter = true)
data class SocialLinks(
    val website: String?,
    val linkedin: String?,
    val twitter: String?,
    val instagram: String?,
    val facebook: String?,
)

/**
 * `GET /api/users/profile` user envelope — route
 * `backend/routes/users.js:1427`. Shape fields whose upstream type is
 * provider-dependent (residency, inviteProgress) are decoded as untyped.
 */
@JsonClass(generateAdapter = true)
data class UserProfile(
    val id: String,
    val email: String,
    val username: String,
    // Accounts made while sign-up asked only for an email and password have
    // null for all three (backend/routes/users.js stores `normalizedFirst ||
    // null`). Non-null here crashed the You tab for those accounts.
    val firstName: String?,
    val middleName: String?,
    val lastName: String?,
    val name: String?,
    val phoneNumber: String?,
    val dateOfBirth: String?,
    val address: String?,
    val city: String?,
    val state: String?,
    val zipcode: String?,
    val accountType: String,
    val role: String,
    val verified: Boolean,
    val residency: JsonValue?,
    @Json(name = "avatar_url") val avatarUrl: String?,
    @Json(name = "profile_picture_url") val profilePictureUrl: String?,
    val profilePicture: String?,
    val bio: String?,
    val tagline: String?,
    /** PRF SRV-2: your prompt answers, in saved order. */
    val prompts: List<ProfilePromptDto>? = null,
    val socialLinks: SocialLinks?,
    val skills: List<String>?,
    @Json(name = "followers_count") val followersCount: Int?,
    @Json(name = "average_rating") val averageRating: Double?,
    @Json(name = "gigs_posted") val gigsPosted: Int?,
    @Json(name = "gigs_completed") val gigsCompleted: Int?,
    val profileVisibility: String?,
    val createdAt: String,
    val updatedAt: String,
    /**
     * `User.show_email` / `User.show_phone` — surface the account email /
     * phone on the public profile. The route echoes each both camelCase and
     * snake_case (`backend/routes/users.js:2024-2027`); we read camelCase.
     */
    val showEmail: Boolean? = null,
    val showPhone: Boolean? = null,
    /**
     * True when the server made `username` up (nobody picks one at sign-up);
     * sent for the signed-in person's own profile only. Absent from older
     * servers, which reads as false.
     */
    val usernameIsGenerated: Boolean? = null,
    /**
     * The account-wide Push switch (`MailPreferences.push_notifications`, `backend/routes/users.js:2845`). The server
     * answers true for an account that never changed it, so null means only a reply without the key.
     */
    @Json(name = "push_notifications") val pushNotifications: Boolean? = null,
)

/** Envelope for `GET /api/users/profile`. Route: `backend/routes/users.js:1427`. */
@JsonClass(generateAdapter = true)
data class ProfileResponse(
    val user: UserProfile,
    /** Shape varies by invite service — decoded lazily. */
    @Json(name = "invite_progress") val inviteProgress: JsonValue?,
    /** The guidance cards' switch and record (`ui/guidance`); absent from older servers. */
    val guidance: GuidanceDto? = null,
    /** The house on Today's switch (`TODAY_HOUSE`); absent from older servers, which means off. */
    @Json(name = "today_house") val todayHouse: Boolean? = null,
    /**
     * "What do you need?" is on for this person (Track A, Real-World Dispatch Stage 2): the key is there only while the
     * server has it on for them, so an older server, or one with it off, means off and nothing of it is drawn.
     */
    val dispatch: ProfileDispatchDto? = null,
)

/** The profile's `dispatch`: on for this person, and its two later parts (paid help, paid goods), each off until set. */
@JsonClass(generateAdapter = true)
data class ProfileDispatchDto(
    val enabled: Boolean? = null,
    @Json(name = "paid_help") val paidHelp: Boolean? = null,
    @Json(name = "paid_goods") val paidGoods: Boolean? = null,
)

/**
 * The profile's `guidance` (guidance cards for new users, founder 2026-11-16): the server's switch, whether the account
 * is under 14 days old, and the cards the person has closed on any app. `POST /api/users/guidance/shown` answers the same.
 */
@JsonClass(generateAdapter = true)
data class GuidanceDto(
    val enabled: Boolean = false,
    @Json(name = "new_account") val newAccount: Boolean = false,
    val seen: Map<String, GuidanceSeenDto> = emptyMap(),
)

/** One closed card in [GuidanceDto.seen]: how many times it closed, and when last. */
@JsonClass(generateAdapter = true)
data class GuidanceSeenDto(
    val times: Int = 1,
    @Json(name = "last_at") val lastAt: String? = null,
)

/** `{ guidance }`, the answer of the guidance routes. */
@JsonClass(generateAdapter = true)
data class GuidanceEnvelope(
    val guidance: GuidanceDto,
)

/** `POST /api/users/guidance/shown` body: the card that closed. */
@JsonClass(generateAdapter = true)
data class GuidanceShownRequest(
    val card: String,
)

/**
 * `PATCH /api/users/profile` request. Every field optional — unspecified
 * keys are left untouched server-side. Route:
 * `backend/routes/users.js:1503`.
 */
@JsonClass(generateAdapter = true)
data class ProfileUpdateRequest(
    /**
     * A new username (lowercase). The server checks it again and answers 409
     * `USERNAME_TAKEN` or 400 `USERNAME_INVALID` / `USERNAME_RESERVED`.
     */
    val username: String? = null,
    val firstName: String? = null,
    val middleName: String? = null,
    val lastName: String? = null,
    val phoneNumber: String? = null,
    val address: String? = null,
    val city: String? = null,
    val state: String? = null,
    val zipcode: String? = null,
    val dateOfBirth: String? = null,
    val bio: String? = null,
    val tagline: String? = null,
    val profileVisibility: String? = null,
    /**
     * The two contact-visibility booleans the PATCH handler maps onto
     * `show_email` / `show_phone` (`backend/routes/users.js:2076-2083`). The
     * Joi schema accepts camelCase and snake_case (`users.js:797-800`); we
     * send camelCase. Null keys are omitted by Moshi.
     */
    val showEmail: Boolean? = null,
    val showPhone: Boolean? = null,
    val website: String? = null,
    val linkedin: String? = null,
    val twitter: String? = null,
    val instagram: String? = null,
    val facebook: String? = null,
    /** PRF SRV-2: replaces your prompt answers (0–3, in this order); only sent when they changed. */
    @Json(name = "profile_prompts") val profilePrompts: List<ProfilePromptDto>? = null,
    /** The account-wide Push switch; sent under the name the web sends it (`backend/routes/users.js:2949`). */
    @Json(name = "push_notifications") val pushNotifications: Boolean? = null,
)

/** Envelope for `PATCH /api/users/profile`. Route: `backend/routes/users.js:1503`. */
@JsonClass(generateAdapter = true)
data class ProfileUpdateResponse(
    val message: String,
    val user: UserProfile,
)

/**
 * Body for `PUT /api/users/skills` — replaces the caller's whole skill
 * list. Route `backend/routes/users.js:2246`; mirror of iOS
 * `UpdateSkillsRequest`.
 */
@JsonClass(generateAdapter = true)
data class UpdateSkillsRequest(
    val skills: List<String>,
)

/**
 * `{ skills: [...] }` echo from `PUT /api/users/skills`. The handler
 * trims, dedupes, caps each entry at 100 chars and the list at 50, then
 * returns the cleaned array (`backend/routes/users.js:2254`).
 */
@JsonClass(generateAdapter = true)
data class UpdateSkillsResponse(
    val skills: List<String>,
)

/**
 * `GET /api/users/:id/stats` envelope — route
 * `backend/routes/users.js:2787`.
 */
@JsonClass(generateAdapter = true)
data class UserStatsDto(
    @Json(name = "total_gigs_posted") val totalGigsPosted: Int = 0,
    @Json(name = "total_gigs_completed") val totalGigsCompleted: Int = 0,
    @Json(name = "total_earnings") val totalEarnings: Double = 0.0,
    @Json(name = "average_rating") val averageRating: Double = 0.0,
    @Json(name = "total_ratings") val totalRatings: Int = 0,
)

/**
 * `GET /api/users/username-availability?username=` — route `backend/routes/users.js`
 * (`router.get('/username-availability'`). `reason` is `invalid`, `reserved`, `taken` or
 * `current` (already theirs); `message` is a sentence to show when the name can't be used.
 */
@JsonClass(generateAdapter = true)
data class UsernameAvailabilityDto(
    val username: String,
    val available: Boolean,
    val reason: String? = null,
    val message: String? = null,
)
