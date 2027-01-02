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

/** One sentence about a day, with what it counts left to the server. */
@JsonClass(generateAdapter = true)
data class CrewDayResultLineDto(
    val text: String = "",
)

/** Which fee held for how many homes. */
@JsonClass(generateAdapter = true)
data class CrewDayResultFeeDto(
    val text: String = "",
    val homes: Int = 0,
)

/** The day as it went (`route`), what a home added (`one_stop`), or staying home. */
@JsonClass(generateAdapter = true)
data class CrewDayCompareDto(
    val key: String = "",
    @Json(name = "per_hour_cents") val perHourCents: Int? = null,
    val text: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewDaySeasonDto(
    val key: String = "",
    val label: String = "",
    @Json(name = "result_cents") val resultCents: Int = 0,
    val text: String = "",
)

/** `GET /api/crew-days/business/:id/results/seasons`: settled days of the last two years. */
@JsonClass(generateAdapter = true)
data class CrewDaySeasonsDto(
    val seasons: List<CrewDaySeasonDto> = emptyList(),
    val text: String = "",
    @Json(name = "empty_text") val emptyText: String? = null,
)

/** Homes whose share nobody can say yet: in no sum. [all]: no home's is known, and then the sums say nothing. */
@JsonClass(generateAdapter = true)
data class CrewDayWorkingDto(
    val text: String = "",
    val all: Boolean = false,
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
    /** Its words are among [notes] too. */
    val working: CrewDayWorkingDto? = null,
    @Json(name = "net_cents") val netCents: Int = 0,
    @Json(name = "tax_cents") val taxCents: Int = 0,
    /** Who collected the sales tax, in the server's words; null while that isn't known. */
    @Json(name = "tax_note") val taxNote: String? = null,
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
    /** Homes it was at and couldn't work, and free return visits. */
    val tries: CrewDayResultLineDto? = null,
    /** The measured time between homes; null when it can't be told. */
    val between: CrewDayResultLineDto? = null,
    /** Taken off a price, or gone back. */
    val given: List<CrewDayResultLineDto> = emptyList(),
    val fees: List<CrewDayResultFeeDto> = emptyList(),
    /** Only once the crew said what the day cost; until then [compareText] says so. */
    val compare: List<CrewDayCompareDto>? = null,
    @Json(name = "compare_text") val compareText: String? = null,
    /** What nobody said or measured. */
    val assumed: List<String> = emptyList(),
)

/** `GET /api/crew-days/business/:id/results`: finished days, the newest first; [nextBefore] asks for earlier ones. */
@JsonClass(generateAdapter = true)
data class CrewDayResultsDto(
    val days: List<CrewDayResultDto> = emptyList(),
    @Json(name = "next_before") val nextBefore: String? = null,
    @Json(name = "empty_text") val emptyText: String? = null,
    val text: String = "",
)

/**
 * `GET /api/crew-days/business/:id/guest-ratings`: what guests without an account said, from three different ones on. In no order that says
 * anything, and without a home, a day or a name.
 */
@JsonClass(generateAdapter = true)
data class CrewDayGuestRatingsDto(
    val ratings: List<CrewDayGuestRatingDto> = emptyList(),
    val text: String = "",
    /** Why there is none to read. */
    @Json(name = "empty_text") val emptyText: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayGuestRatingDto(
    val stars: Int = 0,
    val comment: String? = null,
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
    /** Null where nobody can say it yet; today's server sends 0 there and says so in [CrewDayStatementDto.working]. */
    @Json(name = "amount_cents") val amountCents: Int? = 0,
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
    /** Set for a home now on another date: it is in none of this day's estimates. */
    @Json(name = "moved_text") val movedText: String? = null,
    @Json(name = "basis_text") val basisText: String? = null,
    @Json(name = "paid_cents") val paidCents: Int? = null,
    @Json(name = "refunded_cents") val refundedCents: Int = 0,
    @Json(name = "fee_cents") val feeCents: Int? = null,
    @Json(name = "card_fee_cents") val cardFeeCents: Int? = null,
    @Json(name = "tax_withheld_cents") val taxWithheldCents: Int? = null,
    @Json(name = "net_cents") val netCents: Int? = null,
    /** False: an estimate. */
    @Json(name = "final") val isFinal: Boolean = false,
    /** Whether it is in the lines. */
    val counted: Boolean = false,
    /** Nobody can say yet what the crew gets of it; [state] has the words, and its payout repeats them. */
    val working: Boolean = false,
    val payout: CrewDayStatementPayoutDto = CrewDayStatementPayoutDto(),
)

/** `GET /api/crew-days/:id/statement`: every dollar of one day, by home. */
@JsonClass(generateAdapter = true)
data class CrewDayStatementDto(
    val title: String = "",
    @Json(name = "visit_text") val visitText: String = "",
    val state: CrewDayStatementStateDto = CrewDayStatementStateDto(),
    /** Its words are in [open] too. */
    val working: CrewDayWorkingDto? = null,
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
