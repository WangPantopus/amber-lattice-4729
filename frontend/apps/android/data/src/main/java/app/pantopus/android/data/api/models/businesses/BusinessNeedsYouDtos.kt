package app.pantopus.android.data.api.models.businesses

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * `GET api/businesses/{id}/needs-you`: everything at a business that waits for this member, the nearest deadline first. The
 * order, the words and the rights are the server's (`backend/services/businessNeedsYou.js`).
 */
@JsonClass(generateAdapter = true)
data class BusinessNeedsYouDto(
    /** When it was read, for what is close to its deadline. */
    @Json(name = "as_of") val asOf: String,
    val items: List<BusinessNeedDto>,
    /** What couldn't be read just now, a line each: never the same as nothing. */
    val unread: List<BusinessNeedUnreadDto>,
)

@JsonClass(generateAdapter = true)
data class BusinessNeedDto(
    val id: String,
    /** "order", "pickups", "refund_ask", "table", "booking_request"…: a newer server can name one this app doesn't know. */
    val type: String,
    val title: String,
    val line: String? = null,
    /** "you", or "pantopus" for what the business only has to know. */
    val turn: String,
    @Json(name = "turn_text") val turnText: String,
    val deadline: String? = null,
    val late: Boolean,
    /** The web's own path; `DeepLinkRouter` opens the app's screen for it. */
    val link: String? = null,
)

@JsonClass(generateAdapter = true)
data class BusinessNeedUnreadDto(
    val key: String,
    val line: String,
)
