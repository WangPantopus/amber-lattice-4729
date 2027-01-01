package app.pantopus.android.data.api.models.orders

import app.pantopus.android.data.api.models.mailoffers.ResultsRowDto
import com.squareup.moshi.JsonClass

/**
 * One pickup day counted, as the server writes it (`GET api/businesses/{businessId}/pickup-day`,
 * `backend/services/businessCommerce/pickupDay.js`). Its rows are drawn like a mail campaign's results.
 */
@JsonClass(generateAdapter = true)
data class PickupDayCountDto(
    /** The day shown, "2026-12-19". */
    val day: String = "",
    /** The shop's own today: no later day can be asked for. */
    val today: String = "",
    val title: String = "",
    /** Empty for a day without orders. */
    val rows: List<ResultsRowDto> = emptyList(),
    val note: String = "",
)
