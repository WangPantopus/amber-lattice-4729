package app.pantopus.android.data.api.models.businesses

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * What stands beside the statement's totals ([BusinessStatementDto]): the sales the business recorded itself, the month by
 * location, and the comparison of a month that is over. Every amount is the server's integer cents; the app only formats it.
 */
@JsonClass(generateAdapter = true)
data class StatementRecordedDto(
    val label: String,
    val sales: Int,
    @Json(name = "paid_cents") val paidCents: Int,
    @Json(name = "tax_cents") val taxCents: Int = 0,
    val list: List<StatementRecordedOrderDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class StatementRecordedOrderDto(
    @Json(name = "order_id") val id: String,
    /** `YYYY-MM-DD`. */
    val on: String? = null,
    val what: String,
    val customer: String,
    @Json(name = "paid_cents") val paidCents: Int,
    /** Only for a business that has had more than one location. */
    val location: String? = null,
)

/** The month's money at one location; no [locationId] for what names none. The figures add up to the totals. */
@JsonClass(generateAdapter = true)
data class StatementLocationDto(
    @Json(name = "location_id") val locationId: String? = null,
    val name: String,
    val closed: Boolean = false,
    val sales: Int,
    @Json(name = "paid_cents") val paidCents: Int,
    @Json(name = "refunded_cents") val refundedCents: Int,
    @Json(name = "pantopus_fee_cents") val pantopusFeeCents: Int,
    @Json(name = "card_fee_cents") val cardFeeCents: Int,
    /** Sales tax Pantopus collects and sends in; only where there is any. */
    @Json(name = "tax_held_cents") val taxHeldCents: Int = 0,
    /** What came back of fees that Pantopus corrected in the month; only where there is any. */
    @Json(name = "fee_corrected_cents") val feeCorrectedCents: Int = 0,
    @Json(name = "yours_cents") val yoursCents: Int,
    @Json(name = "paid_out_cents") val paidOutCents: Int,
    @Json(name = "waiting_cents") val waitingCents: Int,
    @Json(name = "disputed_held_cents") val disputedHeldCents: Int,
    /** What the business recorded itself: in none of the figures above. */
    @Json(name = "recorded_sales") val recordedSales: Int,
    @Json(name = "recorded_cents") val recordedCents: Int,
)

/** `GET api/businesses/{id}/statement/comparison?month=YYYY-MM`: a month that is over, by product and location. */
@JsonClass(generateAdapter = true)
data class ClosedMonthDto(
    val month: String,
    /** How many different customers every group needs before it is shown. */
    @Json(name = "min_distinct_customers") val minDistinctCustomers: Int,
    /** Null when it can't be shown; the server never says why. */
    val report: ClosedMonthReportDto? = null,
)

@JsonClass(generateAdapter = true)
data class ClosedMonthReportDto(
    val payments: Int,
    @Json(name = "after_refunds_and_fees_cents") val afterRefundsAndFeesCents: Int,
    @Json(name = "by_location") val byLocation: List<ClosedMonthPlaceDto> = emptyList(),
    val visits: Int,
    @Json(name = "visits_by_status") val visitsByStatus: List<ClosedMonthVisitsDto> = emptyList(),
    @Json(name = "confirmed_requests") val confirmedRequests: Int,
)

@JsonClass(generateAdapter = true)
data class ClosedMonthPlaceDto(
    val name: String,
    val payments: Int,
    @Json(name = "after_refunds_and_fees_cents") val afterRefundsAndFeesCents: Int,
    @Json(name = "by_product") val byProduct: List<ClosedMonthProductDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class ClosedMonthProductDto(
    val label: String,
    val payments: Int,
    @Json(name = "after_refunds_and_fees_cents") val afterRefundsAndFeesCents: Int,
)

@JsonClass(generateAdapter = true)
data class ClosedMonthVisitsDto(
    val label: String,
    val visits: Int,
)
