package app.pantopus.android.data.scheduling

import app.pantopus.android.data.api.models.scheduling.LinePersonDto
import app.pantopus.android.data.api.models.scheduling.WalkInLineDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.WalkInLineApi
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/** The walk-in line of a business's shop. Every change answers the whole line, so a screen never adds anything up. */
@Singleton
open class WalkInLineRepository
    @Inject
    constructor(
        private val api: WalkInLineApi,
    ) {
        open suspend fun line(
            businessId: String,
            placeId: String? = null,
        ): NetworkResult<WalkInLineDto> = safeApiCall { api.line(BUSINESS, businessId, placeId) }

        open suspend fun add(
            businessId: String,
            placeId: String,
            name: String,
            serviceId: String,
        ): NetworkResult<WalkInLineDto> =
            safeApiCall { api.add(body(businessId, "location_id" to placeId, "name" to name, "event_type_id" to serviceId)) }

        open suspend fun call(
            businessId: String,
            person: LinePersonDto,
        ): NetworkResult<WalkInLineDto> = safeApiCall { api.change(person.id, "call", body(businessId)) }

        /** Where they stood on the screen goes with it, so that two presses don't send them back twice. */
        open suspend fun skipPerson(
            businessId: String,
            person: LinePersonDto,
        ): NetworkResult<WalkInLineDto> = safeApiCall { api.change(person.id, "skip", body(businessId, "seen" to person.lineAt)) }

        open suspend fun remove(
            businessId: String,
            person: LinePersonDto,
        ): NetworkResult<WalkInLineDto> = safeApiCall { api.change(person.id, "remove", body(businessId)) }

        open suspend fun setOpen(
            businessId: String,
            placeId: String,
            open: Boolean,
        ): NetworkResult<WalkInLineDto> = safeApiCall { api.set(body(businessId, "location_id" to placeId, "open" to open)) }

        /** Null: the wait is worked out again. It is said as null: left out, the wait would stay. */
        open suspend fun setWait(
            businessId: String,
            placeId: String,
            minutes: Int?,
        ): NetworkResult<WalkInLineDto> = safeApiCall { api.set(body(businessId, "location_id" to placeId, "wait_min" to minutes)) }

        private fun body(
            businessId: String,
            vararg fields: Pair<String, Any?>,
        ): RequestBody {
            val json = JSONObject().put("owner_type", BUSINESS).put("owner_id", businessId)
            fields.forEach { (name, value) -> json.put(name, value ?: JSONObject.NULL) }
            return json.toString().toRequestBody("application/json".toMediaType())
        }

        private companion object {
            const val BUSINESS = SchedulingOwner.OWNER_TYPE_BUSINESS
        }
    }
