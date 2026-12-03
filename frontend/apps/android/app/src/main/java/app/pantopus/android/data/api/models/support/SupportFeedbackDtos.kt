package app.pantopus.android.data.api.models.support

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * `POST /api/support/feedback` body — route `backend/routes/supportFeedback.js`. [category] is one of `feedback`,
 * `problem` or `child_safety` (the last goes to the safety inbox); [message] is 5–4 000 characters.
 */
@JsonClass(generateAdapter = true)
data class SupportFeedbackRequest(
    val category: String,
    val message: String,
    val platform: String? = null,
    @Json(name = "app_version") val appVersion: String? = null,
    @Json(name = "os_version") val osVersion: String? = null,
    val device: String? = null,
)

/** `POST /api/support/feedback` response. */
@JsonClass(generateAdapter = true)
data class SupportFeedbackResponse(
    val received: Boolean?,
)
