package app.pantopus.android.data.crewday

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
