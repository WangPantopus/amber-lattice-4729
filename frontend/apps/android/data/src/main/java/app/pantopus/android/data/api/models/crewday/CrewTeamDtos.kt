package app.pantopus.android.data.api.models.crewday

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/** `GET /api/crew-days/business/:id/teams`, and what every write there answers. [on] false: nothing else comes, and no way in shows. */
@JsonClass(generateAdapter = true)
data class CrewTeamsDto(
    val on: Boolean = false,
    val teams: List<CrewTeamDto> = emptyList(),
    val equipment: List<CrewEquipmentDto> = emptyList(),
    val barriers: List<CrewBarrierDto> = emptyList(),
    val people: List<CrewTeamPersonDto> = emptyList(),
    val services: List<CrewTeamServiceDto> = emptyList(),
    val reaches: List<CrewReachDto> = emptyList(),
    /** Open days that name no team: each takes the whole business's time until it has one. */
    @Json(name = "without_team") val withoutTeam: List<CrewTeamDayDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewTeamDto(
    val id: String,
    val name: String,
    val people: List<CrewTeamPersonDto> = emptyList(),
    @Json(name = "equipment_ids") val equipmentIds: List<String> = emptyList(),
    val work: List<CrewTeamWorkDto> = emptyList(),
    /** Weekday `1` (Monday) to `7`; null: any day. */
    val hours: Map<String, List<CrewDayBusyDto>>? = null,
    @Json(name = "days_off") val daysOff: List<CrewDatesDto> = emptyList(),
    val area: CrewAreaDto? = null,
    @Json(name = "reach_m") val reachM: Int = 0,
    val far: CrewFarDto? = null,
    @Json(name = "minutes_between") val minutesBetween: Int = 0,
    /** What to do about it, each sentence as it is. */
    val needs: List<String> = emptyList(),
    /** Open days ahead. */
    val coming: Int = 0,
    @Json(name = "updated_at") val updatedAt: String = "",
)

/** [left]: no longer in the business. */
@JsonClass(generateAdapter = true)
data class CrewTeamPersonDto(
    val id: String,
    val name: String,
    val left: Boolean = false,
)

/** [until] null: no end date. [text] comes ready. */
@JsonClass(generateAdapter = true)
data class CrewTeamWorkDto(
    val service: String,
    val label: String,
    val until: String? = null,
    val over: Boolean = false,
    val text: String? = null,
)

/** [to] null: until further notice (vehicles and equipment only). */
@JsonClass(generateAdapter = true)
data class CrewDatesDto(
    val from: String,
    val to: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewAreaDto(
    val latitude: Double,
    val longitude: Double,
    @Json(name = "radius_m") val radiusM: Int,
)

@JsonClass(generateAdapter = true)
data class CrewFarDto(
    val allowed: Boolean = false,
    val text: String = "",
)

/** [kind]: `vehicle` or `equipment`. [teams] are their names. */
@JsonClass(generateAdapter = true)
data class CrewEquipmentDto(
    val id: String,
    val name: String,
    val kind: String = "equipment",
    val out: List<CrewDatesDto> = emptyList(),
    val teams: List<String> = emptyList(),
)

/** Its line is drawn on the website. */
@JsonClass(generateAdapter = true)
data class CrewBarrierDto(
    val id: String,
    val name: String,
    val minutes: Int = 0,
    /** Latitude, then longitude, from one end to the other. */
    val line: List<List<Double>> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewTeamServiceDto(
    val key: String,
    val label: String,
)

@JsonClass(generateAdapter = true)
data class CrewReachDto(
    val meters: Int,
    val label: String,
    @Json(name = "needs_yes") val needsYes: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class CrewTeamDayDto(
    val id: String,
    val title: String,
    @Json(name = "date_text") val dateText: String,
)

/** `GET /api/crew-days/business/:id/schedule`. [business] is what takes everybody's time. */
@JsonClass(generateAdapter = true)
data class CrewScheduleDto(
    val from: String = "",
    val days: Int = 7,
    val teams: List<CrewScheduleTeamDto> = emptyList(),
    val business: List<CrewScheduleSpanDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewScheduleTeamDto(
    val id: String,
    val name: String,
    val spans: List<CrewScheduleSpanDto> = emptyList(),
)

/** Only a Crew Day has a [title]; an appointment is only its time. */
@JsonClass(generateAdapter = true)
data class CrewScheduleSpanDto(
    val date: String,
    @Json(name = "date_text") val dateText: String,
    @Json(name = "time_text") val timeText: String,
    val kind: String,
    val title: String? = null,
    @Json(name = "crew_day_id") val crewDayId: String? = null,
    val shares: List<String> = emptyList(),
)

/** Only visible calendars are returned. Neither meetings nor their contents belong in this model. */
@JsonClass(generateAdapter = true)
data class CrewCalendarsDto(
    val on: Boolean = false,
    @Json(name = "business_id") val businessId: String? = null,
    @Json(name = "can_edit") val canEdit: Boolean = false,
    val providers: List<CrewCalendarProviderDto> = emptyList(),
    val calendars: List<CrewCalendarDto> = emptyList(),
    @Json(name = "may_connect") val mayConnect: CrewCalendarAccessDto = CrewCalendarAccessDto(),
    @Json(name = "privacy_text") val privacyText: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewCalendarAccessDto(
    val myself: Boolean = false,
    val teams: List<CrewCalendarTeamDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewCalendarTeamDto(
    val id: String,
    val name: String,
)

@JsonClass(generateAdapter = true)
data class CrewCalendarProviderDto(
    val key: String,
    val label: String,
    val open: Boolean = false,
    val text: String,
)

@JsonClass(generateAdapter = true)
data class CrewCalendarDto(
    val id: String,
    val provider: String,
    val label: String,
    @Json(name = "for") val target: CrewCalendarTargetDto,
    val mine: Boolean = false,
    val state: String,
    val title: String,
    val text: String,
    @Json(name = "read_text") val readText: String? = null,
    val can: CrewCalendarActionsDto = CrewCalendarActionsDto(),
)

@JsonClass(generateAdapter = true)
data class CrewCalendarTargetDto(
    val kind: String,
    val id: String,
    val name: String,
)

@JsonClass(generateAdapter = true)
data class CrewCalendarActionsDto(
    val refresh: Boolean = false,
    @Json(name = "connect_again") val connectAgain: Boolean = false,
    val disconnect: Boolean = false,
)

/** Passed straight to a browser. The web callback finishes the connection. */
@JsonClass(generateAdapter = true)
class CrewCalendarLinkDto(
    @Json(name = "authorize_url") val authorizeUrl: String,
)
