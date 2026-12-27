package app.pantopus.android.data.api.models.ai

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/** What every `/api/ai/notice` route answers. */
@JsonClass(generateAdapter = true)
data class AINoticeResponse(
    val agreed: Boolean = false,
    /** The person's own Pantopus AI switch; an older server doesn't say it. */
    val on: Boolean? = null,
)

/** `POST /api/ai/notice`: how long ago "Continue" was pressed, for an answer that couldn't be sent at once. */
@JsonClass(generateAdapter = true)
data class AINoticeAnswer(
    @Json(name = "waited_ms") val waitedMs: Long,
)
