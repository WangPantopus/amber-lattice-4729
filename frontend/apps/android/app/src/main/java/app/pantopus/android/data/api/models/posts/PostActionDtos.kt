package app.pantopus.android.data.api.models.posts

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/** `POST /:postId/comments/:commentId/like` response — `backend/routes/posts.js:2554`. */
@JsonClass(generateAdapter = true)
data class CommentLikeResponse(
    val liked: Boolean,
    @Json(name = "likeCount") val likeCount: Int = 0,
)

/** `POST /:id/share` request body. `shareType` is `external` or `repost`. */
@JsonClass(generateAdapter = true)
data class PostShareRequest(
    @Json(name = "shareType") val shareType: String,
    /** The repost state the person chose, so a re-sent request can't flip it back; omitted for external shares. */
    @Json(name = "reposted") val reposted: Boolean? = null,
    @Json(name = "checkOnly") val checkOnly: Boolean? = null,
)

/** `POST /:id/like` and the comment like body: the state the person chose (a re-send can't flip it back). */
@JsonClass(generateAdapter = true)
data class PostLikeStateRequest(
    @Json(name = "liked") val liked: Boolean,
)

/** `POST /:id/save` body: the state the person chose (see [PostLikeStateRequest]). */
@JsonClass(generateAdapter = true)
data class PostSaveStateRequest(
    @Json(name = "saved") val saved: Boolean,
)

/** `POST /:id/share` response — repost toggles return `reposted`. */
@JsonClass(generateAdapter = true)
data class PostShareResponse(
    val shared: Boolean? = null,
    val canShare: Boolean? = null,
    val reposted: Boolean? = null,
    @Json(name = "shareCount") val shareCount: Int? = null,
)

/** `POST /:id/report` request body. */
@JsonClass(generateAdapter = true)
data class PostReportRequest(
    val reason: String,
    val details: String? = null,
)

/** `POST /:id/save` response — `backend/routes/posts.js:3294`. */
@JsonClass(generateAdapter = true)
data class PostSaveResponse(
    val message: String? = null,
    val saved: Boolean,
)

/** Message-only acknowledgement (report / delete-comment routes). */
@JsonClass(generateAdapter = true)
data class PostActionAckResponse(
    val message: String? = null,
)

/** `GET /api/posts/place-eligibility` response — `backend/routes/posts.js:2276`. */
@JsonClass(generateAdapter = true)
data class PlaceEligibilityResponse(
    val eligible: Boolean,
    val readOnly: Boolean? = null,
    val reason: String? = null,
    /** Which way in counted: `resident`, `business`, `gps` or `photo`. */
    val basis: String? = null,
    val trustLevel: String? = null,
    /** The Sky (phase A): there only while the server's `sky_places` switch is on for you. */
    val sky: Boolean? = null,
    /** The Sky: the area a post here floats over (its town, point and disc). */
    val area: PostSkyAreaDto? = null,
)

/** The Sky: the area a Pulse post floats over (`GET /api/posts/place-eligibility`). */
@JsonClass(generateAdapter = true)
data class PostSkyAreaDto(
    val label: String? = null,
    val latitude: Double? = null,
    val longitude: Double? = null,
    @Json(name = "radius_m") val radiusM: Double? = null,
)

private val CLOSED_SHARE_AUDIENCES = setOf("private", "household", "connections", "followers")

/**
 * Mirrors the server's audience gate: a post's link opens for anyone, signed out, unless its author kept it to
 * themselves, their household or their connections, or to verified homes (a `read_scope` other than public). The
 * server sends its own answer as `allow_external_share` (backend/services/pulse/readAccess.js isPubliclyShareable);
 * a stale copy still needs permission before opening the chooser.
 */
internal fun permitsExternalPostShare(
    readScope: String?,
    visibility: String?,
    audience: String?,
    allowExternalShare: Boolean?,
    moderationState: String?,
): Boolean =
    allowExternalShare != false &&
        (moderationState == null || moderationState == "live") &&
        if (readScope != null) {
            readScope == "public"
        } else {
            visibility !in CLOSED_SHARE_AUDIENCES && audience !in CLOSED_SHARE_AUDIENCES
        }
