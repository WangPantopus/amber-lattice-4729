package app.pantopus.android.data.api.models.notifications

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/** What a live card is about, as the server names it. */
enum class LiveCardKind(
    val key: String,
) {
    ORDER("order"),
    TASK("task"),
}

/** Where an order or a task stands, as its card on the lock screen says it (`backend/services/liveCards.js`). */
@JsonClass(generateAdapter = true)
data class LiveCardDto(
    /** Nothing more will come: [state] is the card's last word, or null when it just goes. */
    val over: Boolean = false,
    /** With no word by then, what it says may be out of date. */
    @Json(name = "stale_at") val staleAt: String? = null,
    val state: LiveCardStateDto? = null,
)

/** An order's card has the server's words; a task's has its phase, and the app its own words for it. */
@JsonClass(generateAdapter = true)
data class LiveCardStateDto(
    /** `sent`, `accepted`, `preparing`, `ready`, `picked_up` or `ended`. */
    val step: String? = null,
    /** "Being prepared". */
    val title: String? = null,
    /** "Ready around 2:40 PM". */
    val line: String? = null,
    /** "2:40 PM", for the status bar. */
    val time: String? = null,
    /** `assigned`, `onMyWay`, `runningLate`, `inProgress`, `markedDone` or `confirmed`. */
    val phase: String? = null,
    val etaMinutes: Int? = null,
)

/** `PUT /api/notifications/live-cards`. */
@JsonClass(generateAdapter = true)
data class LiveCardResponse(
    val card: LiveCardDto,
)

/** Which card on this phone (known by its `X-Device-Id` header); [token] and [platform] when it is put up. */
@JsonClass(generateAdapter = true)
data class LiveCardBody(
    val kind: String,
    @Json(name = "subject_id") val subjectId: String,
    val token: String? = null,
    val platform: String? = null,
)
