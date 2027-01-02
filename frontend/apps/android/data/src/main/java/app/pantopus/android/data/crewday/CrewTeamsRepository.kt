package app.pantopus.android.data.crewday

import app.pantopus.android.data.api.models.crewday.CrewCalendarLinkDto
import app.pantopus.android.data.api.models.crewday.CrewCalendarsDto
import app.pantopus.android.data.api.models.crewday.CrewScheduleDto
import app.pantopus.android.data.api.models.crewday.CrewTeamsDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.services.CrewTeamsApi
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/** A crew's teams, its vehicles and equipment, and each team's schedule. */
@Singleton
open class CrewTeamsRepository
    @Inject
    constructor(
        private val api: CrewTeamsApi,
    ) {
        open suspend fun teams(businessId: String): NetworkResult<CrewTeamsDto> = crewDayCall { api.teams(businessId) }

        open suspend fun calendars(businessId: String): NetworkResult<CrewCalendarsDto> =
            crewDayCall { api.calendars(businessId).forBusiness(businessId) }

        /** A worker connects only their own time. The signed-in account supplies the person. */
        open suspend fun connectCalendar(
            businessId: String,
            provider: String,
            teamId: String?,
        ): NetworkResult<CrewCalendarLinkDto> =
            crewDayCall {
                val target = JSONObject().put("kind", if (teamId == null) "person" else "team").put("id", teamId)
                val body = JSONObject().put("provider", provider).put("for", target).put("return_to", "app")
                api.connectCalendar(businessId, body.body())
            }

        open suspend fun reconnectCalendar(
            businessId: String,
            id: String,
        ): NetworkResult<CrewCalendarLinkDto> =
            crewDayCall {
                val body = JSONObject().put("calendar_id", id).put("return_to", "app")
                api.connectCalendar(businessId, body.body())
            }

        open suspend fun refreshCalendar(
            businessId: String,
            id: String,
        ): NetworkResult<CrewCalendarsDto> = crewDayCall { api.refreshCalendar(businessId, id).forBusiness(businessId) }

        open suspend fun disconnectCalendar(
            businessId: String,
            id: String,
        ): NetworkResult<CrewCalendarsDto> = crewDayCall { api.disconnectCalendar(businessId, id).forBusiness(businessId) }

        private fun CrewCalendarsDto.forBusiness(id: String): CrewCalendarsDto = if (on && businessId == id) this else CrewCalendarsDto()

        open suspend fun schedule(
            businessId: String,
            from: String,
            days: Int,
        ): NetworkResult<CrewScheduleDto> = crewDayCall { api.schedule(businessId, from, days) }

        /** A new one (no [id]; [body] carries the app's own) or a change. An explicit null in [body] clears a field. */
        open suspend fun save(
            businessId: String,
            what: String,
            id: String?,
            body: JSONObject,
        ): NetworkResult<CrewTeamsDto> =
            crewDayCall { if (id == null) api.add(businessId, what, body.body()) else api.change(businessId, what, id, body.body()) }

        open suspend fun remove(
            businessId: String,
            what: String,
            id: String,
        ): NetworkResult<CrewTeamsDto> = crewDayCall { api.remove(businessId, what, id) }
    }
