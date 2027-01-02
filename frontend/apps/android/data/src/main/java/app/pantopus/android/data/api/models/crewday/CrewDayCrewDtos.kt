package app.pantopus.android.data.api.models.crewday

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// Crew Day for the crew that runs it (Business Mode, Orders, Crew Days). As in CrewDayDtos.kt, the words, the groups and
// what can be done are the server's, and everything has a default.

/** A day in the crew's list. */
@JsonClass(generateAdapter = true)
data class CrewDayRowDto(
    val id: String = "",
    val title: String = "",
    @Json(name = "street_label") val streetLabel: String = "",
    val city: String = "",
    @Json(name = "date_text") val dateText: String = "",
    @Json(name = "window_text") val windowText: String = "",
    val state: CrewDayStateDto = CrewDayStateDto(),
    val capacity: Int = 0,
    @Json(name = "min_homes") val minHomes: Int? = null,
    val committed: Int = 0,
    @Json(name = "needs_reply") val needsReply: Int = 0,
    /** Where the business runs several teams. */
    @Json(name = "team_name") val teamName: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayReadinessDto(
    val ready: Boolean = false,
    /** `publish_page` and `set_up_payouts`. */
    val missing: List<String> = emptyList(),
    /** An offer for a street that asked needs it; null from an older server. */
    @Json(name = "documents_verified") val documentsVerified: Boolean? = null,
    /** Whether it may send an offer, and what is missing in words; null from an older server. */
    @Json(name = "can_offer") val canOffer: Boolean? = null,
    @Json(name = "offer_text") val offerText: String? = null,
)

/** The crew's own published catalog price: the only thing a saving is shown against. */
@JsonClass(generateAdapter = true)
data class CrewDayUsualPriceDto(
    val id: String = "",
    val name: String = "",
    @Json(name = "price_cents") val priceCents: Int = 0,
)

@JsonClass(generateAdapter = true)
data class CrewDayServiceDto(
    val key: String = "",
    val label: String = "",
    val included: List<String> = emptyList(),
    /** Why no day of this kind can open now; null: it can. */
    @Json(name = "closed_text") val closedText: String? = null,
    /** The name in the crew's own form, where it says more than [label]: "(draft only for now)". Homes read [label]. */
    @Json(name = "form_label") val formLabel: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayLimitsDto(
    val capacity: Int = 8,
    @Json(name = "horizon_days") val horizonDays: Int = 120,
)

/** What the first paid days keep to, so a form can say it before anybody taps. Hours as "10:00", for today; [hours] for any date. */
@JsonClass(generateAdapter = true)
data class CrewDayPilotDto(
    val on: Boolean = false,
    /** Whether this crew is one of the first. */
    @Json(name = "takes_part") val takesPart: Boolean = false,
    val services: List<String> = emptyList(),
    @Json(name = "days_text") val daysText: String = "",
    val from: String = "",
    val to: String = "",
    @Json(name = "hours_text") val hoursText: String = "",
    val hours: List<CrewDayPilotHoursDto> = emptyList(),
    @Json(name = "rain_text") val rainText: String? = null,
    @Json(name = "max_radius_m") val maxRadiusM: Int = Int.MAX_VALUE,
    /** Whether this day keeps to it; one opened before doesn't. Null from a server that binds every day. */
    @Json(name = "binds_day") val bindsDay: Boolean? = null,
    /** What this crew's next paid day has to be; null: nothing is asked of it. */
    @Json(name = "next_route") val nextRoute: CrewDayNextRouteDto? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayPlacesDto(
    val text: String = "",
    /** The number the crew set. The day's own number goes up and down by itself, with the crew's calendars. */
    val wanted: Int? = null,
)

/** Only what isn't null is asked for. Not [open]: such a day can be saved, and not opened yet. */
@JsonClass(generateAdapter = true)
data class CrewDayNextRouteDto(
    val open: Boolean = true,
    val text: String? = null,
    /** `guaranteed` or `conditional`. */
    val commitment: String? = null,
    val capacity: Int? = null,
    @Json(name = "min_homes") val minHomes: Int? = null,
)

/** By how a day goes ahead: whoever books, or only with enough homes. */
@JsonClass(generateAdapter = true)
data class CrewDayHoldTextsDto(
    val guaranteed: String? = null,
    val conditional: String? = null,
)

/** `GET /api/crew-days/business/:id`. */
@JsonClass(generateAdapter = true)
data class CrewDayListDto(
    @Json(name = "can_edit") val canEdit: Boolean = false,
    val readiness: CrewDayReadinessDto = CrewDayReadinessDto(),
    @Json(name = "fee_pct") val feePct: Double = 0.0,
    @Json(name = "needs_you") val needsYou: List<CrewDayRowDto> = emptyList(),
    val active: List<CrewDayRowDto> = emptyList(),
    val drafts: List<CrewDayRowDto> = emptyList(),
    val past: List<CrewDayRowDto> = emptyList(),
    val requests: List<CrewDayRequestDto> = emptyList(),
    /** With no street waiting: how one gets here. */
    @Json(name = "requests_note") val requestsNote: String? = null,
    /** For the form, when the homes' cards are held; null from an older server, and for who may not set up a day. */
    @Json(name = "hold_texts") val holdTexts: CrewDayHoldTextsDto? = null,
    /** Who collects the sales tax, in the server's words; null while that isn't known, and then nothing is said of it. */
    @Json(name = "tax_note") val taxNote: String? = null,
    @Json(name = "usual_prices") val usualPrices: List<CrewDayUsualPriceDto> = emptyList(),
    val services: List<CrewDayServiceDto> = emptyList(),
    val limits: CrewDayLimitsDto = CrewDayLimitsDto(),
    @Json(name = "paid_routes") val paidRoutes: CrewDayPaidRoutesDto? = null,
    /** Null from a server without templates. */
    val templates: List<CrewDayTemplateDto>? = null,
    /** Null from a server without the pilot's limits. */
    val pilot: CrewDayPilotDto? = null,
    /** This person's own stops; null when they couldn't be read, and from an older server. */
    @Json(name = "my_stops") val myStops: CrewDayMyStopsDto? = null,
)

/** Whether the crew's calendar is free on the rain date, read now. */
@JsonClass(generateAdapter = true)
data class CrewDayRainCheckDto(
    val free: Boolean = false,
    val text: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayMyOfferCanDto(
    val withdraw: Boolean = false,
    val confirm: Boolean = false,
    val decline: Boolean = false,
)

/** A crew's own offer for a street that asked. Chosen isn't open: the crew checks its calendar first. */
@JsonClass(generateAdapter = true)
data class CrewDayMyOfferDto(
    val id: String = "",
    val status: String = "",
    val title: String? = null,
    val text: String? = null,
    @Json(name = "date_text") val dateText: String = "",
    @Json(name = "window_text") val windowText: String = "",
    @Json(name = "needs_text") val needsText: String? = null,
    @Json(name = "expires_text") val expiresText: String? = null,
    @Json(name = "confirm_by_text") val confirmByText: String? = null,
    @Json(name = "crew_day_id") val crewDayId: String? = null,
    val can: CrewDayMyOfferCanDto = CrewDayMyOfferCanDto(),
    /** "5+ homes fit this offer"; null for one or none. */
    @Json(name = "fits_text") val fitsText: String? = null,
    /** Chosen, and only somebody on duty at Pantopus is missing: the crew's time to answer doesn't run yet. */
    @Json(name = "waits_for_pantopus") val waitsForPantopus: Boolean = false,
    /** The street decides home by home: this crew opens its day itself, and nobody has to choose it. */
    val pooled: Boolean = false,
    /** "2+ homes have reserved"; null says nothing, also when it is one. */
    @Json(name = "reserved_text") val reservedText: String? = null,
    /** Homes that are ready for this very offer and wait for the crew's yes. */
    val group: CrewDayReadyGroupDto? = null,
    /** "5+ homes say this works"; null for one or none. */
    @Json(name = "works_text") val worksText: String? = null,
    /** Enough homes for what this offer needs. */
    val enough: Boolean = false,
    @Json(name = "booking_open") val bookingOpen: Boolean? = null,
    @Json(name = "can_open") val canOpen: Boolean = false,
    @Json(name = "open_text") val openText: String? = null,
    @Json(name = "team_id") val teamId: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayMyOfferResponse(
    val offer: CrewDayMyOfferDto? = null,
)

/** `GET /api/crew-days/offers/:id/calendar`: what this crew has that day, as far as Pantopus knows. */
@JsonClass(generateAdapter = true)
data class CrewDayCalendarCheckDto(
    val offer: CrewDayMyOfferDto = CrewDayMyOfferDto(),
    val jobs: List<CrewDayJobDto> = emptyList(),
    @Json(name = "can_confirm") val canConfirm: Boolean = false,
    /** Another job at that time. */
    val clash: CrewDayJobDto? = null,
    /** What was found, and that jobs taken by phone can't be seen. */
    val text: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayConfirmOfferBody(
    val discoverable: Boolean? = null,
    /** Only when another team than the offer named goes. */
    @Json(name = "team_id") val teamId: String? = null,
    @Json(name = "calendar_checked") val calendarChecked: Boolean? = null,
    /** The group that was read, so that nobody says yes to another one. */
    val stops: Int? = null,
    @Json(name = "total_cents") val totalCents: Int? = null,
    val version: String? = null,
    val guarantee: Boolean? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayOpenedByOfferDto(
    val id: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewDayConfirmOfferResponse(
    @Json(name = "crew_day") val crewDay: CrewDayOpenedByOfferDto? = null,
)

/** The usual prices and work for one service, kept only when the crew says so. */
@JsonClass(generateAdapter = true)
data class CrewDayTemplateDto(
    val service: String = "",
    @Json(name = "price_options") val priceOptions: List<CrewDayOptionDto> = emptyList(),
    @Json(name = "add_ons") val addOns: List<CrewDayOptionDto> = emptyList(),
    val included: List<String> = emptyList(),
    val excluded: List<String> = emptyList(),
    @Json(name = "outside_only") val outsideOnly: Boolean = false,
    @Json(name = "prep_note") val prepNote: String? = null,
    @Json(name = "tax_rate_bp") val taxRateBp: Int = 0,
    val capacity: Int? = null,
    @Json(name = "radius_m") val radiusM: Int? = null,
    @Json(name = "minutes_per_home") val minutesPerHome: Int? = null,
)

/** The crew's other work that day, as hours. */
@JsonClass(generateAdapter = true)
data class CrewDayBusyDto(
    val start: String = "",
    val end: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewDayJobDto(
    val what: String = "",
    val start: String = "",
    val end: String = "",
    @Json(name = "time_text") val timeText: String = "",
    @Json(name = "team_name") val teamName: String? = null,
    /** Another team's work: that time stays open for the one being planned. */
    @Json(name = "other_team") val otherTeam: Boolean = false,
)

/** `GET /api/crew-days/business/:id/jobs?date=`. */
@JsonClass(generateAdapter = true)
data class CrewDayJobsResponse(
    val jobs: List<CrewDayJobDto> = emptyList(),
    /**
     * When somebody is busy in a calendar outside Pantopus. Only shown and counted, never kept as the day's own other work: there it would
     * outlast the calendar. Null while those calendars are off, and from an older server.
     */
    @Json(name = "calendar_times") val calendarTimes: List<CrewDayJobDto>? = null,
    /** Null for a crew outside the pilot, and from an older server. */
    @Json(name = "pilot_day") val pilotDay: CrewDayPilotDayDto? = null,
    /** Whether the asked hours are in daylight, and whether the saved day's people are free then; null: nothing to say. */
    val daylight: CrewDayDaylightDto? = null,
    val team: CrewDayTeamFreeDto? = null,
)

/** [text] comes ready; [fits] is null until hours were asked about. */
@JsonClass(generateAdapter = true)
data class CrewDayDaylightDto(
    val text: String,
    val fits: Boolean? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayTeamFreeDto(
    val text: String,
    val free: Boolean = true,
)

@JsonClass(generateAdapter = true)
data class CrewDayCouldGoDto(
    val text: String = "",
)

/**
 * Homes that reserved and go with this offer, before anybody says who they are. The sums are null for whoever doesn't see money.
 * Two of them are the same group only when everything in them is the same.
 */
@JsonClass(generateAdapter = true)
data class CrewDayReadyGroupDto(
    /** Goes back with the yes: the server takes none to another group. */
    val version: String? = null,
    /** `checking`: it waits for the yes. `short`: a home left, and the crew may come for fewer. */
    val state: String = "",
    val title: String = "",
    val text: String? = null,
    @Json(name = "changed_text") val changedText: String? = null,
    val stops: Int = 0,
    val minutes: Int? = null,
    @Json(name = "minutes_text") val minutesText: String? = null,
    val work: List<CrewDayReadyGroupWorkDto> = emptyList(),
    @Json(name = "total_cents") val totalCents: Int? = null,
    @Json(name = "net_cents") val netCents: Int? = null,
    @Json(name = "net_text") val netText: String? = null,
    @Json(name = "answer_by_text") val answerByText: String? = null,
    val short: CrewDayReadyGroupShortDto? = null,
    val can: CrewDayReadyGroupCanDto = CrewDayReadyGroupCanDto(),
)

@JsonClass(generateAdapter = true)
data class CrewDayReadyGroupWorkDto(
    val label: String = "",
    val homes: Int = 0,
)

@JsonClass(generateAdapter = true)
data class CrewDayReadyGroupShortDto(
    @Json(name = "until_text") val untilText: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayReadyGroupCanDto(
    val accept: Boolean = false,
    /** To come for the homes that are left. */
    val guarantee: Boolean = false,
    val decline: Boolean = false,
)

/** How a day is doing, for homes: a status and never a number of homes. */
@JsonClass(generateAdapter = true)
data class CrewDayStandingDto(
    val key: String = "",
    val label: String = "",
    val text: String? = null,
)

/** Whether a paid day can be on one date, and its hours, "10:00". A hint: the server decides when the day opens. */
@JsonClass(generateAdapter = true)
data class CrewDayPilotDayDto(
    val ok: Boolean = true,
    val from: String? = null,
    val to: String? = null,
    @Json(name = "hours_text") val hoursText: String? = null,
    /** Why not, or what it still needs. */
    val why: String? = null,
    /** What to know about a date that can be picked, like a Saturday that isn't sure yet. */
    val note: String? = null,
)

/** The hours of every date from [first] to [last], null for "until now" and "from then on". */
@JsonClass(generateAdapter = true)
data class CrewDayPilotHoursDto(
    val first: String? = null,
    val last: String? = null,
    val from: String = "",
    val to: String = "",
    val text: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayHomeProblemDto(
    /** `open`, or `resolved` once it is settled. */
    val status: String? = null,
    /** Somebody asked Pantopus support, or a decision is looked at again. */
    @Json(name = "with_support") val withSupport: Boolean = false,
    @Json(name = "kind_label") val kindLabel: String? = null,
    val note: String? = null,
    /** The crew's answer, as it was sent; a new one replaces it. */
    val offer: CrewDayOfferToSettleDto? = null,
    /** The agreed return visit. */
    @Json(name = "return") val comingBack: CrewDayReturnDto? = null,
    /** While the crew may offer to come back; null from an older server. */
    @Json(name = "return_days") val returnDays: CrewDayReturnDaysDto? = null,
    /** The case's number, as support finds it. */
    @Json(name = "case_no") val caseNo: String? = null,
    /** Whose turn it is; null once the case is closed. */
    val next: CrewDayCaseNextDto? = null,
    /** "Pantopus support" once it has the case; null while both sides settle it. */
    @Json(name = "owner_text") val ownerText: String? = null,
    val history: List<CrewDayCaseLineDto> = emptyList(),
    val can: CrewDayCaseCanDto = CrewDayCaseCanDto(),
    /** This reader's own side has asked for another look at the decision. Missing before that, and from an older server. */
    @Json(name = "my_appeal") val myAppeal: Boolean = false,
    /** One line on where the money stands. */
    @Json(name = "money_text") val moneyText: String? = null,
    /** The agreement before anything was taken off. */
    @Json(name = "original_total_cents") val originalTotalCents: Int? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayHomeDayDto(
    val id: String = "",
    @Json(name = "window_start") val windowStart: String = "08:00",
    @Json(name = "window_end") val windowEnd: String = "14:00",
    /** The street's own, for when its day ends. */
    val timezone: String? = null,
)

/** What was done before the work stopped, as its crew sent it. */
@JsonClass(generateAdapter = true)
data class CrewDayStopReportDto(
    val done: List<String> = emptyList(),
    val note: String? = null,
    val photos: List<CrewDayPhotoDto> = emptyList(),
    @Json(name = "at_text") val atText: String? = null,
)

/** Work that stopped, as its crew reads it. [urgent] and not [cleared]: nobody goes on until Pantopus support says so. */
@JsonClass(generateAdapter = true)
data class CrewDayStopDto(
    val reason: String = "",
    @Json(name = "reason_text") val reasonText: String = "",
    @Json(name = "at_text") val atText: String = "",
    /** "Pressed 10:42 AM, received 11:05 AM"; null when it arrived at once. */
    @Json(name = "times_text") val timesText: String? = null,
    val urgent: Boolean = false,
    val cleared: Boolean = false,
    @Json(name = "told_text") val toldText: String? = null,
    @Json(name = "hold_text") val holdText: String? = null,
    val note: String? = null,
    val report: CrewDayStopReportDto? = null,
)

/** A reason to stop. [beforeStart] false: only for work that has begun. */
@JsonClass(generateAdapter = true)
data class CrewDayStopReasonDto(
    val key: String = "",
    val text: String = "",
    val urgent: Boolean = false,
    @Json(name = "before_start") val beforeStart: Boolean = false,
)

/** What the phone may offer at a home between [from] and [until] without having read anything that day. */
@JsonClass(generateAdapter = true)
data class CrewDayOnDayDto(
    val from: String = "",
    val until: String = "",
    val report: Boolean = false,
    val stop: List<CrewDayStopReasonDto> = emptyList(),
)

/** A number to call: [text] is shown, [number] is dialed. */
@JsonClass(generateAdapter = true)
data class CrewDayPhoneDto(
    val text: String = "",
    val number: String = "",
)

/** One piece of extra work a home approved. Two can have the same words. */
@JsonClass(generateAdapter = true)
data class CrewDayApprovedExtraDto(
    val id: String? = null,
    val label: String = "",
    /** `released`: approved once and never charged; there is nothing to do for it. */
    val state: String = "",
    @Json(name = "state_text") val stateText: String = "",
    /** Null for someone who reads no amounts. */
    @Json(name = "amount_cents") val amountCents: Int? = null,
)

/**
 * A home on the crew's list, and (`GET /api/crew-days/homes/:id`) its own page with the conversation, photos and price.
 * The server gives the address and the access note only to the people on the route, near the visit.
 */
@JsonClass(generateAdapter = true)
data class CrewDayHomeDto(
    val id: String = "",
    val label: String = "",
    /** Where its visit stands: `booked`, `on_the_way`, `done`… */
    val status: String = "",
    val state: CrewDayStateDto = CrewDayStateDto(),
    /** "Moved to Tue, Jan 12", while this home's visit is on another date; [state] may say something else by then. */
    @Json(name = "moved_text") val movedText: String? = null,
    val actions: List<CrewDayActionDto> = emptyList(),
    val details: String? = null,
    val note: String? = null,
    @Json(name = "price_cents") val priceCents: Int? = null,
    /** What went back so far, and what the household pays as things stand; null from an older server or without the right to see money. */
    @Json(name = "refunded_cents") val refundedCents: Int? = null,
    @Json(name = "pays_now_cents") val paysNowCents: Int? = null,
    val scope: String? = null,
    @Json(name = "visit_text") val visitText: String = "",
    val unread: Boolean = false,
    val address: CrewDayAddressDto? = null,
    @Json(name = "access_note") val accessNote: String? = null,
    @Json(name = "has_access_note") val hasAccessNote: Boolean = false,
    /** When they open for this reader ("Opens Wed, Jan 13 at 5 PM"); null once open, or when they won't. */
    @Json(name = "address_opens_text") val addressOpensText: String? = null,
    /** Until when this home agreed to be visited: "until 12 PM". */
    @Json(name = "agreed_until_text") val agreedUntilText: String? = null,
    /** On a route: about when the crew comes, "About 10:55 AM", and how long it takes there. */
    @Json(name = "about_text") val aboutText: String? = null,
    val minutes: Int? = null,
    @Json(name = "access_opens_text") val accessOpensText: String? = null,
    val problem: CrewDayHomeProblemDto? = null,
    val extra: CrewDayExtraDto? = null,
    @Json(name = "extra_last") val extraLast: CrewDayExtraLastDto? = null,
    @Json(name = "extra_note") val extraNote: CrewDayExtraNoteDto? = null,
    /** To whoever may price extra work: why none can be proposed now. */
    @Json(name = "extra_not_now_text") val extraNotNowText: String? = null,
    /** To someone who reads no amounts: an extra the household is still deciding on. */
    @Json(name = "extra_waiting") val extraWaiting: CrewDayExtraDto? = null,
    /** Why this home costs what it does; null without a price. */
    val fee: CrewDayFeeDto? = null,
    /** Nobody can say yet what the crew gets of it: then [fee] is null, and these words stand in place of its fee, its tax and [netCents]. */
    @Json(name = "fee_note") val feeNote: String? = null,
    /** Whether this reader sees amounts; null from an older server. */
    @Json(name = "sees_money") val seesMoney: Boolean? = null,
    /** "Started at 10:05 AM". */
    @Json(name = "started_text") val startedText: String? = null,
    /** By when the report is due, or that it is late and can still be sent; null: no limit is known. */
    @Json(name = "report_by_text") val reportByText: String? = null,
    @Json(name = "report_late") val reportLate: Boolean = false,
    /** Midnight after the visit's day, where a report is still awaited. */
    @Json(name = "report_by_at") val reportByAt: String? = null,
    /** The day of its visit, `2027-01-14`. */
    @Json(name = "service_date") val serviceDate: String? = null,
    /** Extra work the household approved, in that order; null from an older server. */
    val extras: List<CrewDayApprovedExtraDto>? = null,
    /** The work stopped here before it was finished; null otherwise. */
    val stop: CrewDayStopDto? = null,
    @Json(name = "existing_damage") val existingDamage: CrewDayDamageDto? = null,
    /** "About 20 minutes short for the homes left today". It blocks nothing. */
    @Json(name = "time_text") val timeText: String? = null,
    /** The crew's manager, for the people on the route only; null where there is no number. */
    @Json(name = "manager_phone") val managerPhone: CrewDayPhoneDto? = null,
    /** For whoever is on the route of a day that goes ahead; null otherwise. */
    @Json(name = "on_day") val onDay: CrewDayOnDayDto? = null,
    /** The crew went on without getting in: on its day no report is taken until it says that there is a way in. */
    val skipped: Boolean = false,
    /** What was asked as a step of its own, the open ones first. */
    val asks: List<CrewDayAskDto> = emptyList(),
    // Its own page only.
    val day: CrewDayHomeDayDto? = null,
    val thread: List<CrewDayThreadItemDto> = emptyList(),
    @Json(name = "request_photos") val requestPhotos: List<CrewDayPhotoDto> = emptyList(),
    val photos: List<CrewDayPhotoDto> = emptyList(),
    val summary: String? = null,
    @Json(name = "problem_photos") val problemPhotos: List<CrewDayPhotoDto> = emptyList(),
    @Json(name = "photo_out") val photoOut: CrewDayPhotoOutDto? = null,
    @Json(name = "net_cents") val netCents: Int? = null,
    val included: List<String> = emptyList(),
    @Json(name = "can_message") val canMessage: Boolean = false,
    @Json(name = "package") val pack: CrewDayPackageDto? = null,
    /** Which photos the report needs one of each; empty for most work. Then what was shown, or why one is missing. */
    @Json(name = "proof_needed") val proofNeeded: List<CrewDayProofKeyDto> = emptyList(),
    val proof: List<CrewDayProofDto> = emptyList(),
    @Json(name = "proof_note") val proofNote: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayGroupDto(
    val key: String = "",
    val label: String = "",
    val homes: List<CrewDayHomeDto> = emptyList(),
)

/** A part of the route: [kind] `stop`, `busy` (another job of the crew) or `free`. */
@JsonClass(generateAdapter = true)
data class CrewDayTimeSpanDto(
    val kind: String = "",
    val label: String? = null,
    val minutes: Int = 0,
    @Json(name = "from_text") val fromText: String? = null,
)

/** How a route's time is used, by the crew's own minutes for a home. For the crew alone. */
@JsonClass(generateAdapter = true)
data class CrewDayRouteTimeDto(
    @Json(name = "from_text") val fromText: String? = null,
    @Json(name = "to_text") val toText: String? = null,
    val spans: List<CrewDayTimeSpanDto> = emptyList(),
    @Json(name = "free_text") val freeText: String? = null,
    /** It doesn't fit: how much is short, in place of [freeText]. */
    @Json(name = "short_text") val shortText: String? = null,
    @Json(name = "cards_text") val cardsText: String? = null,
    @Json(name = "new_homes_text") val newHomesText: String? = null,
    val note: String? = null,
)

/** The stops of one date in order, and for who plans the day the homes that aren't on the route yet: never why. */
@JsonClass(generateAdapter = true)
data class CrewDayRouteDto(
    val date: String = "",
    @Json(name = "date_text") val dateText: String = "",
    val stops: List<CrewDayHomeDto> = emptyList(),
    /** From an older server; a newer one leaves it empty and sends [notOnRoute]. */
    @Json(name = "off_route") val offRoute: List<CrewDayHomeDto> = emptyList(),
    @Json(name = "not_on_route") val notOnRoute: List<CrewDayHomeDto> = emptyList(),
    @Json(name = "not_on_route_text") val notOnRouteText: String? = null,
    val done: Int = 0,
    val total: Int = 0,
    /** Null where nobody said how long a home takes, and from an older server. */
    val time: CrewDayRouteTimeDto? = null,
) {
    /** The homes that aren't on the route yet, whichever way the server sends them. */
    val notYet: List<CrewDayHomeDto> get() = (notOnRoute + offRoute).distinctBy { it.id }

    /** The same route with [change] made to every home on it or not on it yet. */
    fun homes(change: (List<CrewDayHomeDto>) -> List<CrewDayHomeDto>): CrewDayRouteDto =
        copy(stops = change(stops), offRoute = change(offRoute), notOnRoute = change(notOnRoute))
}

/** What a customer costs the crew: one Pantopus brought (`pantopus`, card processing included), or one it had before (`own`). */
@JsonClass(generateAdapter = true)
data class CrewDayFeeDto(
    val basis: String = "",
    /** "Paid you before: 2% and the card's fee". */
    val text: String = "",
    /** On a home's own price: the sales tax that Pantopus keeps back of it. */
    @Json(name = "tax_withheld_cents") val taxWithheldCents: Int? = null,
    /** What the crew keeps still has sales tax in it that the crew reports and pays. */
    @Json(name = "tax_inside") val taxInside: Boolean = false,
)

/** Projected, collected and paid out are three different things, and are never shown as one. */
@JsonClass(generateAdapter = true)
data class CrewDayMoneyDto(
    val homes: Int = 0,
    /** One home's rate; true for the day only without [feeMixed]. */
    @Json(name = "fee_pct") val feePct: Double? = null,
    /** Homes pay different rates: then no one percent is true. */
    @Json(name = "fee_mixed") val feeMixed: Boolean = false,
    @Json(name = "customer_total_cents") val customerTotalCents: Int = 0,
    /** All that isn't the crew's: Pantopus's fee, and for customers it had before the card's as well. */
    @Json(name = "fee_cents") val feeCents: Int = 0,
    /** The two apart; null from a server that adds them up. */
    @Json(name = "commission_cents") val commissionCents: Int? = null,
    @Json(name = "card_fee_cents") val cardFeeCents: Int? = null,
    /** The sales tax that Pantopus keeps back of what the homes pay. */
    @Json(name = "tax_withheld_cents") val taxWithheldCents: Int = 0,
    /** One for each rate that these homes pay. */
    val rates: List<CrewDayFeeDto> = emptyList(),
    @Json(name = "projected_net_cents") val projectedNetCents: Int = 0,
    @Json(name = "collected_cents") val collectedCents: Int = 0,
    @Json(name = "awaiting_payout_cents") val awaitingPayoutCents: Int = 0,
    @Json(name = "paid_out_cents") val paidOutCents: Int = 0,
    @Json(name = "in_review_cents") val inReviewCents: Int = 0,
    @Json(name = "paused_cents") val pausedCents: Int = 0,
    @Json(name = "refunded_cents") val refundedCents: Int = 0,
    /** What the homes pay that aren't on the route yet: from an older server under the name of a card, from a newer one as [offRouteCents]. */
    @Json(name = "card_problem_cents") val cardProblemCents: Int = 0,
    @Json(name = "off_route_cents") val offRouteCents: Int = 0,
    /** Homes whose work stopped: in no sum until a price is agreed. */
    @Json(name = "stopped_homes") val stoppedHomes: Int = 0,
    /** Homes that moved to another date: in none of these sums, which [CrewDayMovedMoneyDto.text] says. */
    val moved: CrewDayMovedMoneyDto? = null,
    /** Homes whose share nobody can say yet: in none of these sums, which its text says. */
    val working: CrewDayWorkingDto? = null,
    /** Money that a bank still decides about: in none of these sums, but its homes are in [homes]. */
    val waiting: CrewDayWaitingDto? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayWaitingDto(
    val homes: Int = 0,
    val text: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewDayMovedMoneyDto(
    val text: String? = null,
)

/** What the crew may do about the whole day now. */
@JsonClass(generateAdapter = true)
data class CrewDayCanDto(
    @Json(name = "confirm_early") val confirmEarly: Boolean = false,
    val open: Boolean = false,
    val move: Boolean = false,
    @Json(name = "message_all") val messageAll: Boolean = false,
    val cancel: Boolean = false,
    val repeat: Boolean = false,
    val share: Boolean = false,
)

/** Whether homes may join on the day itself, at the truck. [why]: what is missing before it can be turned on. */
@JsonClass(generateAdapter = true)
data class CrewDayWalkUpsDto(
    val on: Boolean = false,
    @Json(name = "spare_minutes") val spareMinutes: Int = 0,
    @Json(name = "can_change") val canChange: Boolean = false,
    val title: String = "",
    val text: String = "",
    val why: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayWalkUpsBody(
    val on: Boolean,
    @Json(name = "spare_minutes") val spareMinutes: Int,
)

/** The crew's own conditions. A saved preference never confirms a trip. */
@JsonClass(generateAdapter = true)
data class CrewDayTripTermsDto(
    @Json(name = "min_proceeds_cents") val minProceedsCents: Int? = null,
    @Json(name = "max_stops") val maxStops: Int? = null,
    val minutes: Int? = null,
    @Json(name = "travel_minutes") val travelMinutes: Int? = null,
    val stories: List<Int>? = null,
    val packages: List<String>? = null,
    @Json(name = "accepts_itself") val acceptsItself: Boolean? = null,
)

// Moshi uses these defaults only for an omitted field. A present null also hides the second minimum.
private val absentTerms = CrewDayTripTermsDto()
private val absentText = ArrayList<String>()

/** The whole day for its crew (`GET /api/crew-days/:id/crew`): the offer, its homes by what they need, and the money. */
@JsonClass(generateAdapter = true)
data class CrewDayDetailDto(
    val credits: List<CrewDayCreditLineDto> = emptyList(),
    val id: String = "",
    val code: String = "",
    val title: String = "",
    val status: String = "",
    val state: CrewDayStateDto = CrewDayStateDto(),
    val service: String = "",
    @Json(name = "service_label") val serviceLabel: String = "",
    @Json(name = "street_label") val streetLabel: String = "",
    val city: String = "",
    val region: String = "",
    val center: CrewDayPointDto = CrewDayPointDto(),
    @Json(name = "radius_m") val radiusM: Int = 400,
    @Json(name = "service_date") val serviceDate: String = "",
    @Json(name = "window_start") val windowStart: String = "",
    @Json(name = "window_end") val windowEnd: String = "",
    @Json(name = "date_text") val dateText: String = "",
    @Json(name = "window_text") val windowText: String = "",
    @Json(name = "booking_closes_at") val bookingClosesAt: String? = null,
    @Json(name = "booking_closes_text") val bookingClosesText: String? = null,
    val commitment: String = "guaranteed",
    val confirmed: Boolean = false,
    val capacity: Int = 0,
    val committed: Int = 0,
    @Json(name = "min_homes") val minHomes: Int? = null,
    @Json(name = "decide_by") val decideBy: String? = null,
    @Json(name = "decide_by_text") val decideByText: String? = null,
    /** Held cards decide, at a time the server sets itself, whatever a form says. */
    @Json(name = "decided_by_cards") val decidedByCards: Boolean = false,
    val worth: CrewDayTripTermsDto? = absentTerms,
    @Json(name = "worth_text") val worthText: List<String>? = absentText,
    /** What homes read of how the day is doing; null while it isn't open. */
    @Json(name = "public_standing") val publicStanding: CrewDayStandingDto? = null,
    val discoverable: Boolean = false,
    @Json(name = "minutes_per_home") val minutesPerHome: Int? = null,
    val busy: List<CrewDayBusyDto>? = null,
    @Json(name = "reply_hours") val replyHours: Int = 24,
    @Json(name = "tax_rate_bp") val taxRateBp: Int = 0,
    @Json(name = "tax_included") val taxIncluded: Boolean = false,
    /** The crew said that this work isn't taxed; null from a server that doesn't ask. */
    @Json(name = "not_taxed") val notTaxed: Boolean? = null,
    /** The crew's manager, for the people on the route only. The homes in [routes] don't repeat it. */
    @Json(name = "manager_phone") val managerPhone: CrewDayPhoneDto? = null,
    /** What is said about the tax, or that it still has to be. */
    @Json(name = "tax_text") val taxText: String? = null,
    val included: List<String> = emptyList(),
    val excluded: List<String> = emptyList(),
    @Json(name = "outside_only") val outsideOnly: Boolean = false,
    @Json(name = "prep_note") val prepNote: String? = null,
    @Json(name = "price_options") val priceOptions: List<CrewDayOptionDto>? = null,
    @Json(name = "add_ons") val addOns: List<CrewDayOptionDto>? = null,
    val crew: CrewDayCrewDto? = null,
    @Json(name = "share_url") val shareUrl: String = "",
    @Json(name = "can_edit") val canEdit: Boolean = false,
    /** Whether this person works the route: named on it, or an editor while nobody is. */
    @Json(name = "on_route") val onRoute: Boolean = true,
    @Json(name = "editable_fields") val editableFields: List<String> = emptyList(),
    /** The form as it was read, for whoever may edit: it goes back with a change. Null from an older server. */
    @Json(name = "form_version") val formVersion: String? = null,
    /** The server does a "Running late" and a message to every home once for each press: only then may the same one be sent again. */
    @Json(name = "once_numbers") val onceNumbers: Boolean = false,
    @Json(name = "assigned_user_ids") val assignedUserIds: List<String>? = null,
    val money: CrewDayMoneyDto? = null,
    val groups: List<CrewDayGroupDto> = emptyList(),
    val routes: List<CrewDayRouteDto> = emptyList(),
    val rain: CrewDayDatesDto? = null,
    @Json(name = "rain_date") val rainDate: CrewDayRainDateDto? = null,
    @Json(name = "rain_check") val rainCheck: CrewDayRainCheckDto? = null,
    /** How many homes that need a day another of this crew's days could take. Nobody is moved by it. */
    @Json(name = "could_go") val couldGo: CrewDayCouldGoDto? = null,
    /** Another job took places of this day away. Null: every place the crew set still fits. */
    val places: CrewDayPlacesDto? = null,
    /** Which homes still fit a day whose kinds take different times. */
    val mix: CrewDayMixDto? = null,
    /** Null from a server without the pilot's limits. */
    val pilot: CrewDayPilotDto? = null,
    /** Null from a server where nobody can join at the truck. */
    @Json(name = "walk_ups") val walkUps: CrewDayWalkUpsDto? = null,
    /** Null where a late crew moves every home alike: an older server, or a day from before the pilot. */
    @Json(name = "running_late") val runningLate: CrewDayRunningLateDto? = null,
    /** Moshi applies this default only for an absent key. An explicit null means no early confirmation. */
    @Json(name = "confirm_with") val confirmWith: CrewDayConfirmWithDto? = CrewDayConfirmWithDto(legacy = true),
    val can: CrewDayCanDto = CrewDayCanDto(),
    /** What calling the day off does, said before it is confirmed. */
    @Json(name = "cancel_text") val cancelText: String? = null,
    @Json(name = "past_customers") val pastCustomers: Int = 0,
    @Json(name = "invitations_opened") val invitationsOpened: Int = 0,
    /** That a note is kept of who opened an address, for everybody who may open one. */
    @Json(name = "address_note_text") val addressNoteText: String? = null,
    @Json(name = "paid_routes") val paidRoutes: CrewDayPaidRoutesDto? = null,
    /** The team that goes, with what it brings; null without teams. */
    val team: CrewDayDayTeamDto? = null,
) {
    val hasTripConditions: Boolean get() = worth !== absentTerms || worthText !== absentText

    val publicMinimum: Int? get() = minHomes?.takeIf { !hasTripConditions && commitment == "conditional" && it >= 2 }

    val publicCondition: String
        get() = publicStanding?.text?.takeIf(String::isNotBlank) ?: "Goes ahead once enough work is booked on this street."

    /** The one date rain moves this day to; null for a day from before the pilot, which can go to any other. */
    val onlyRainDate: CrewDayRainDateDto? get() = rainDate?.takeIf { pilot?.let { it.bindsDay ?: it.on } == true }
}

/** How many homes a step about the whole day reached. */
@JsonClass(generateAdapter = true)
data class CrewDayReachDto(
    val sent: Int = 0,
    val invited: Int = 0,
    val moved: Int = 0,
    /** What became of it, in one sentence; null from an older server, which only counts. */
    val text: String? = null,
    /** Running late: what became of each home that waited. */
    val homes: List<CrewDayLateHomeDto> = emptyList(),
)

/** One home of a late crew. [kind]: `told` the new time, `asked` whether later is fine, or `cannot` be reached today. */
@JsonClass(generateAdapter = true)
data class CrewDayLateHomeDto(
    val id: String = "",
    val kind: String = "",
    val text: String? = null,
)

/** What a delay of [minutes] would do, in the server's words, before anybody taps it. */
@JsonClass(generateAdapter = true)
data class CrewDayLateChoiceDto(
    val minutes: Int = 0,
    val text: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayRunningLateDto(
    val choices: List<CrewDayLateChoiceDto> = emptyList(),
)

/** A home this crew worked for that said it wants to hear when it is back: a street, the work and a date, never a name or an address. */
@JsonClass(generateAdapter = true)
data class CrewDayPastCustomerDto(
    val id: String = "",
    @Json(name = "street_text") val streetText: String = "",
    @Json(name = "service_text") val serviceText: String = "",
    @Json(name = "last_text") val lastText: String = "",
)

/** `GET /api/crew-days/:id/past-customers`: who may still hear about this day, or in words why nobody. */
@JsonClass(generateAdapter = true)
data class CrewDayPastCustomersDto(
    val homes: List<CrewDayPastCustomerDto> = emptyList(),
    @Json(name = "empty_title") val emptyTitle: String? = null,
    @Json(name = "empty_text") val emptyText: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayChosenBody(
    val ids: List<String>,
)

/** Every step on a day answers the day as it is now. */
@JsonClass(generateAdapter = true)
data class CrewDayStepResponse(
    @Json(name = "crew_day") val crewDay: CrewDayDetailDto? = null,
    val result: CrewDayReachDto? = null,
)

/** What became of a stop: [text] says it in the server's words. */
@JsonClass(generateAdapter = true)
data class CrewDayStopSentDto(
    val taken: String = "",
    val text: String? = null,
)

/** The home is null for somebody who isn't on the route any more: a danger is taken from them all the same. */
@JsonClass(generateAdapter = true)
data class CrewDayStopResponse(
    val home: CrewDayHomeDto? = null,
    @Json(name = "stop_sent") val stopSent: CrewDayStopSentDto? = null,
)

/** Asks a home for one more `photo` or its `address` while its price is worked out. */
@JsonClass(generateAdapter = true)
data class CrewDayAskHomeBody(
    val kind: String,
    val note: String? = null,
)

/** A day and a time for a home that asked for another day, or [no]. */
@JsonClass(generateAdapter = true)
data class CrewDayAskedDateAnswerBody(
    val id: String,
    val date: String? = null,
    @Json(name = "window_start") val windowStart: String? = null,
    @Json(name = "window_end") val windowEnd: String? = null,
    val no: Boolean? = null,
    val note: String? = null,
    @Json(name = "calendar_checked") val calendarChecked: Boolean? = null,
)

/** A sent report's photos, for whoever may take one out again. [only]: those that go only with another in their place. */
@JsonClass(generateAdapter = true)
data class CrewDayPhotoOutDto(
    val paths: List<String> = emptyList(),
    /** An omitted list leaves the replacement requirement unknown. */
    val only: List<String>? = null,
)

/** One photo to take out of a sent report; [photoPaths]: the one that takes its place, or none. */
@JsonClass(generateAdapter = true)
data class CrewDayPhotoOutBody(
    val path: String,
    @Json(name = "photo_paths") val photoPaths: List<String> = emptyList(),
)

/** Every step on a home answers that home. */
@JsonClass(generateAdapter = true)
data class CrewDayHomeResponse(
    val home: CrewDayHomeDto? = null,
)

// ── What the crew sends ──

@JsonClass(generateAdapter = true)
data class CrewDayReasonBody(
    val reason: String,
)

/** A date to offer; hours as "08:00". */
@JsonClass(generateAdapter = true)
data class CrewDayDateBody(
    val date: String,
    @Json(name = "window_start") val windowStart: String,
    @Json(name = "window_end") val windowEnd: String,
)

@JsonClass(generateAdapter = true)
data class CrewDayDatesBody(
    val dates: List<CrewDayDateBody>,
    val note: String? = null,
    @Json(name = "calendar_checked") val calendarChecked: Boolean? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayOrderBody(
    @Json(name = "booking_ids") val bookingIds: List<String>,
)

@JsonClass(generateAdapter = true)
data class CrewDayLateBody(
    val minutes: Int,
    val date: String,
    /** The press it belongs to: the same one again, after a lost answer, reaches nobody twice. Null from where nothing is numbered. */
    @Json(name = "client_request_id") val clientRequestId: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayPriceBody(
    @Json(name = "total_cents") val totalCents: Int,
    val scope: String,
    /** What this home takes, the way there included; left out, its kind's own. */
    val minutes: Int? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayMixDto(
    val text: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewDayExtraBody(
    val description: String,
    @Json(name = "amount_cents") val amountCents: Int,
    val minutes: Int? = null,
    @Json(name = "photo_paths") val photoPaths: List<String>? = null,
)

/** The crew's answer to a problem. */
@JsonClass(generateAdapter = true)
data class CrewDayProblemAnswerBody(
    val kind: String,
    val note: String,
    val date: String? = null,
    @Json(name = "window_start") val windowStart: String? = null,
    @Json(name = "window_end") val windowEnd: String? = null,
    @Json(name = "total_cents") val totalCents: Int? = null,
    @Json(name = "photo_paths") val photoPaths: List<String> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewDayProblemDoneBody(
    val note: String,
    @Json(name = "photo_paths") val photoPaths: List<String>,
)

/** A stop is taken with its reason alone. [capturedAt]: when it was pressed, which may be long before it gets through. */
@JsonClass(generateAdapter = true)
data class CrewDayStopBody(
    val reason: String,
    val note: String? = null,
    @Json(name = "captured_at") val capturedAt: String? = null,
)

/** [done]: lines the visit includes, word for word. */
@JsonClass(generateAdapter = true)
data class CrewDayStopReportBody(
    val done: List<String>,
    val note: String? = null,
    @Json(name = "photo_paths") val photoPaths: List<String> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewDayDamageBody(
    val note: String,
    @Json(name = "photo_paths") val photoPaths: List<String> = emptyList(),
)

/** [homes] counts only the homes a crew can count on: not one whose card was refused, which [fixingText] names. */
@JsonClass(generateAdapter = true)
data class CrewDayConfirmWithDto(
    val homes: Int = 0,
    val button: String = "",
    val title: String = "",
    val fixing: Int = 0,
    @Json(name = "fixing_text") val fixingText: String? = null,
    @Transient val legacy: Boolean = false,
)

/** The number the button said; the server counts again and refuses when fewer homes are sure. */
@JsonClass(generateAdapter = true)
data class CrewDayConfirmBody(
    val homes: Int? = null,
)

/** [notTaxed]: said while opening a day somebody else prepared. */
@JsonClass(generateAdapter = true)
data class CrewDayOpenBody(
    @Json(name = "not_taxed") val notTaxed: Boolean? = null,
    @Json(name = "calendar_checked") val calendarChecked: Boolean? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayExtraNoteBody(
    val description: String,
    val minutes: Int? = null,
    @Json(name = "photo_paths") val photoPaths: List<String> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewDayEtaBody(
    @Json(name = "eta_start") val etaStart: String,
    @Json(name = "eta_end") val etaEnd: String,
)

@JsonClass(generateAdapter = true)
data class CrewDayDoneBody(
    @Json(name = "photo_paths") val photoPaths: List<String>,
    val summary: String,
    /** When the phone took the photos, kept beside the time the report arrived. It decides nothing. */
    @Json(name = "captured_at") val capturedAt: String? = null,
    /** Which photos show what, by the keys the home's page asked for; [photoPaths] stays the list of all of them. */
    val proof: Map<String, List<String>>? = null,
    @Json(name = "proof_note") val proofNote: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayTeamBody(
    @Json(name = "assigned_user_ids") val assignedUserIds: List<String>,
    @Json(name = "calendar_checked") val calendarChecked: Boolean? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayDayTeamDto(
    val id: String = "",
    val name: String = "",
    val equipment: List<CrewDayDayThingDto> = emptyList(),
    /** What to do about it, each sentence as it is. */
    val needs: List<String> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewDayDayThingDto(
    val id: String = "",
    val name: String = "",
)
