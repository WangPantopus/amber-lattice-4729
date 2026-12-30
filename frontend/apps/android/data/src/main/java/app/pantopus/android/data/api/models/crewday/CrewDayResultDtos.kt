package app.pantopus.android.data.api.models.crewday

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// What a Crew Day brought its crew, for whoever may see the business's money. Every sum is the server's; nothing is added up here.

/** What a day cost the crew, by its own word. Pantopus doesn't use it. */
@JsonClass(generateAdapter = true)
data class CrewDayOwnCostsDto(
    @Json(name = "work_cents") val workCents: Int? = null,
    @Json(name = "trip_cents") val tripCents: Int? = null,
    val minutes: Int? = null,
    val note: String? = null,
    /** Who can read it. */
    val text: String = "",
) {
    val isEmpty: Boolean get() = workCents == null && tripCents == null && minutes == null && note.isNullOrBlank()
}

/** All of it at once: what is left out is taken away. */
@JsonClass(generateAdapter = true)
data class CrewDayOwnCostsBody(
    @Json(name = "work_cents") val workCents: Int? = null,
    @Json(name = "trip_cents") val tripCents: Int? = null,
    val minutes: Int? = null,
    val note: String? = null,
)

/** How one day went. */
@JsonClass(generateAdapter = true)
data class CrewDayResultDto(
    val id: String = "",
    /** Whose day it is. */
    @Json(name = "business_user_id") val businessUserId: String? = null,
    @Json(name = "street_text") val streetText: String = "",
    @Json(name = "date_text") val dateText: String = "",
    @Json(name = "homes_text") val homesText: String = "",
    /** Nobody has paid yet. */
    val estimate: Boolean = false,
    /** False while anything can still change. */
    val settled: Boolean = false,
    @Json(name = "net_cents") val netCents: Int = 0,
    @Json(name = "tax_cents") val taxCents: Int = 0,
    @Json(name = "own_costs") val ownCosts: CrewDayOwnCostsDto = CrewDayOwnCostsDto(),
    /** Null without costs. */
    @Json(name = "left_cents") val leftCents: Int? = null,
    @Json(name = "result_cents") val resultCents: Int = 0,
    @Json(name = "result_text") val resultText: String = "",
    @Json(name = "result_line") val resultLine: String = "",
    @Json(name = "crew_minutes") val crewMinutes: Int? = null,
    /** Whether the crew said the hours or they were measured. */
    @Json(name = "minutes_text") val minutesText: String? = null,
    @Json(name = "per_hour_cents") val perHourCents: Int? = null,
    val notes: List<String> = emptyList(),
)

/** `GET /api/crew-days/business/:id/results`: finished days, the newest first; [nextBefore] asks for earlier ones. */
@JsonClass(generateAdapter = true)
data class CrewDayResultsDto(
    val days: List<CrewDayResultDto> = emptyList(),
    @Json(name = "next_before") val nextBefore: String? = null,
    @Json(name = "empty_text") val emptyText: String? = null,
    val text: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewDayResultResponse(
    val result: CrewDayResultDto? = null,
)

/** Where the day's payout stands: [key] `estimate`, `waiting`, `on_its_way`, `paid_out` or `delayed`. */
@JsonClass(generateAdapter = true)
data class CrewDayStatementStateDto(
    val key: String = "",
    val title: String = "",
    @Json(name = "amount_cents") val amountCents: Int = 0,
    val text: String = "",
)

/** What is taken off is negative; the lines add up to `net`. */
@JsonClass(generateAdapter = true)
data class CrewDayStatementLineDto(
    val key: String = "",
    val label: String = "",
    @Json(name = "amount_cents") val amountCents: Int = 0,
)

/** What stands beside the lines and isn't in them. */
@JsonClass(generateAdapter = true)
data class CrewDayStatementAsideDto(
    val text: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewDayStatementDelayedDto(
    val text: String = "",
    val homes: List<String> = emptyList(),
)

/** [key] `none`, `waiting`, `paused`, `disputed` or `sent`. */
@JsonClass(generateAdapter = true)
data class CrewDayStatementPayoutDto(
    val key: String = "",
    val text: String = "",
)

/** One home's amounts: "Home A", never a name or an address. Null amounts: no price was agreed. */
@JsonClass(generateAdapter = true)
data class CrewDayStatementHomeDto(
    val id: String = "",
    val label: String = "",
    val state: String? = null,
    @Json(name = "basis_text") val basisText: String? = null,
    @Json(name = "paid_cents") val paidCents: Int? = null,
    @Json(name = "refunded_cents") val refundedCents: Int = 0,
    @Json(name = "fee_cents") val feeCents: Int? = null,
    @Json(name = "card_fee_cents") val cardFeeCents: Int? = null,
    @Json(name = "net_cents") val netCents: Int? = null,
    /** False: an estimate. */
    @Json(name = "final") val isFinal: Boolean = false,
    /** Whether it is in the lines. */
    val counted: Boolean = false,
    val payout: CrewDayStatementPayoutDto = CrewDayStatementPayoutDto(),
)

/** `GET /api/crew-days/:id/statement`: every dollar of one day, by home. */
@JsonClass(generateAdapter = true)
data class CrewDayStatementDto(
    val title: String = "",
    @Json(name = "visit_text") val visitText: String = "",
    val state: CrewDayStatementStateDto = CrewDayStatementStateDto(),
    val lines: List<CrewDayStatementLineDto> = emptyList(),
    val tax: CrewDayStatementAsideDto? = null,
    /** Homes that haven't paid, in no line. */
    val open: CrewDayStatementAsideDto? = null,
    val delayed: CrewDayStatementDelayedDto? = null,
    /** Why the money takes longer than usual; null when it doesn't. */
    @Json(name = "payout_note") val payoutNote: String? = null,
    val homes: List<CrewDayStatementHomeDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewDayStatementResponse(
    val statement: CrewDayStatementDto? = null,
)
