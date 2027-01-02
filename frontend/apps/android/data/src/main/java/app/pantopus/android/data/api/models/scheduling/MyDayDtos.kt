@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.scheduling

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * `GET /api/scheduling/my-day`: the signed-in person's own day at one business. A visit has its service, never whose
 * home it is; busy time has no reason.
 */
@JsonClass(generateAdapter = true)
data class MyDayDto(
    /** The local day that was asked for, `YYYY-MM-DD`, and the time zone it was asked in. */
    val date: String,
    val timezone: String,
    val visits: List<MyDayVisitDto>,
    val busy: List<MyDayIntervalDto>,
)

@JsonClass(generateAdapter = true)
data class MyDayVisitDto(
    val id: String,
    @Json(name = "service_name") val serviceName: String? = null,
    @Json(name = "start_at") val startAt: String,
    @Json(name = "end_at") val endAt: String,
    /** Only on the one visit asked for, until it ends. */
    @Json(name = "where_text") val whereText: String? = null,
)

@JsonClass(generateAdapter = true)
data class MyDayIntervalDto(
    @Json(name = "start_at") val startAt: String,
    @Json(name = "end_at") val endAt: String,
)
