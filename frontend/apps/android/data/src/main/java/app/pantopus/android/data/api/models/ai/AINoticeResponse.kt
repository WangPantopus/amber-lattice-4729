package app.pantopus.android.data.api.models.ai

import com.squareup.moshi.JsonClass

/** `GET` and `POST /api/ai/notice`. */
@JsonClass(generateAdapter = true)
data class AINoticeResponse(
    val agreed: Boolean = false,
    /** The person's own Pantopus AI switch; only the `GET` says it, and an older server doesn't. */
    val on: Boolean? = null,
)
