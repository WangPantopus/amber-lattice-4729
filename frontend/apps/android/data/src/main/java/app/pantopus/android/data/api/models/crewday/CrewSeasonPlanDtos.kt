package app.pantopus.android.data.api.models.crewday

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// A private business read. An absent capability, price, revision or target never grants a write.

@JsonClass(generateAdapter = true)
data class CrewSeasonPlanDto(
    val plans: List<CrewSeasonLineDto> = emptyList(),
    val text: String? = null,
    @Json(name = "never_sold") val neverSold: String = "",
    val cycles: List<CrewSeasonCycleDto> = emptyList(),
    @Json(name = "cycles_text") val cyclesText: String? = null,
    val credits: CrewSeasonCreditsDto? = null,
    val compare: CrewSeasonCompareDto? = null,
    @Json(name = "credit_target") val creditTarget: CrewSeasonTargetDto? = null,
)

@JsonClass(generateAdapter = true)
data class CrewSeasonLineDto(
    @Json(name = "location_id") val locationId: String = "",
    val label: String? = null,
    val status: String = "",
    val tier: String? = null,
    @Json(name = "tier_text") val tierText: String? = null,
    @Json(name = "price_cents") val priceCents: Int? = null,
    @Json(name = "next_bill_at") val nextBillAt: String? = null,
    @Json(name = "paid_through") val paidThrough: String? = null,
    val text: String = "",
    @Json(name = "pause_text") val pauseText: String? = null,
    @Json(name = "resume_text") val resumeText: String? = null,
    val revision: Int? = null,
    @Json(name = "plan_revision") val planRevision: String? = null,
    val can: CrewSeasonActionsDto? = null,
)

@JsonClass(generateAdapter = true)
data class CrewSeasonActionsDto(
    val pause: Boolean = false,
    val resume: Boolean = false,
    val credits: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class CrewSeasonCycleDto(
    val id: String = "",
    @Json(name = "location_id") val locationId: String = "",
    val label: String = "",
    @Json(name = "tier_text") val tierText: String? = null,
    @Json(name = "price_cents") val priceCents: Int = 0,
    @Json(name = "refunded_cents") val refundedCents: Int = 0,
    val over: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class CrewSeasonCreditsDto(
    val text: String = "",
    @Json(name = "can_edit") val canEdit: Boolean = false,
    val cycles: List<CrewSeasonAllowanceDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewSeasonAllowanceDto(
    @Json(name = "cycle_id") val cycleId: String = "",
    @Json(name = "location_id") val locationId: String = "",
    @Json(name = "home_cents") val homeCents: Int? = null,
    @Json(name = "cap_cents") val capCents: Int? = null,
    @Json(name = "homes_left") val homesLeft: Int? = null,
    @Json(name = "ends_on") val endsOn: String = "",
    val text: String? = null,
    val days: List<CrewSeasonDayDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewSeasonDayDto(
    @Json(name = "crew_day_id") val crewDayId: String = "",
    val title: String? = null,
    @Json(name = "date_text") val dateText: String? = null,
    val homes: Int = 0,
    val taken: Int = 0,
    val used: Int = 0,
)

@JsonClass(generateAdapter = true)
data class CrewSeasonTargetDto(
    @Json(name = "crew_day_id") val crewDayId: String = "",
    @Json(name = "location_id") val locationId: String = "",
    @Json(name = "cycle_id") val cycleId: String = "",
    @Json(name = "credit_revision") val creditRevision: String? = null,
    @Json(name = "home_cents") val homeCents: Int? = null,
    @Json(name = "cap_cents") val capCents: Int? = null,
)

@JsonClass(generateAdapter = true)
data class CrewSeasonCompareDto(
    val options: List<CrewSeasonOptionDto> = emptyList(),
    val recommended: String? = null,
    val text: String? = null,
    @Json(name = "quiet_text") val quietText: String? = null,
    @Json(name = "left_out") val leftOut: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewSeasonOptionDto(
    val label: String = "",
    val cents: Int? = null,
    val enough: Boolean = false,
    val text: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewSeasonStatementResponse(
    val statement: CrewSeasonStatementDto? = null,
)

@JsonClass(generateAdapter = true)
data class CrewSeasonStatementDto(
    val id: String = "",
    val label: String = "",
    @Json(name = "net_text") val netText: String = "",
    val lines: List<CrewDayStatementLineDto> = emptyList(),
    val text: String = "",
    @Json(name = "days_text") val daysText: String? = null,
    val credits: CrewDayStatementAsideDto? = null,
    val entries: List<CrewSeasonEntryDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewSeasonEntryDto(
    @Json(name = "date_text") val dateText: String = "",
    val label: String = "",
    @Json(name = "day_title") val dayTitle: String? = null,
    val home: String? = null,
    @Json(name = "amount_cents") val amountCents: Int = 0,
)

@JsonClass(generateAdapter = true)
data class CrewSeasonActionBody(
    @Json(name = "location_id") val locationId: String,
    @Json(name = "price_cents") val priceCents: Int,
    @Json(name = "plan_revision") val planRevision: String,
)

@JsonClass(generateAdapter = true)
data class CrewSeasonCreditBody(
    @Json(name = "location_id") val locationId: String,
    @Json(name = "cycle_id") val cycleId: String,
    @Json(name = "price_cents") val priceCents: Int,
    @Json(name = "plan_revision") val planRevision: String,
    val homes: Int,
    @Json(name = "credit_revision") val creditRevision: String,
    @Json(name = "home_cents") val homeCents: Int,
    @Json(name = "cap_cents") val capCents: Int,
)
