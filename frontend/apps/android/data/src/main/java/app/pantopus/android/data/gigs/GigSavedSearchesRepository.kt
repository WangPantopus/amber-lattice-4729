package app.pantopus.android.data.gigs

import app.pantopus.android.data.api.models.gigs.CreateGigSavedSearchBody
import app.pantopus.android.data.api.models.gigs.GigSavedSearchDeleteResponse
import app.pantopus.android.data.api.models.gigs.GigSavedSearchDto
import app.pantopus.android.data.api.models.gigs.GigSavedSearchMutationResponse
import app.pantopus.android.data.api.models.gigs.GigSavedSearchesResponse
import app.pantopus.android.data.api.models.gigs.SeveralTaskSearches
import app.pantopus.android.data.api.models.gigs.SeveralTaskSearchesResponse
import app.pantopus.android.data.api.models.gigs.UpdateGigSavedSearchBody
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.GigSavedSearchesApi
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/**
 * P6a — wraps the `/api/gigs/saved-searches` endpoints
 * (`backend/routes/gigSavedSearches.js`) in the [NetworkResult] taxonomy.
 */
@Singleton
class GigSavedSearchesRepository
    @Inject
    constructor(
        private val api: GigSavedSearchesApi,
    ) {
        /** `GET /api/gigs/saved-searches` — newest first. */
        suspend fun list(): NetworkResult<GigSavedSearchesResponse> = safeApiCall { api.list() }

        /** `POST /api/gigs/saved-searches` — duplicates upsert (`deduped: true`). */
        suspend fun create(body: CreateGigSavedSearchBody): NetworkResult<GigSavedSearchMutationResponse> = safeApiCall { api.create(body) }

        /** `PATCH /api/gigs/saved-searches/:id` — rename / notify / radius. */
        suspend fun update(
            id: String,
            name: String? = null,
            notify: Boolean? = null,
            radiusMiles: Double? = null,
        ): NetworkResult<GigSavedSearchMutationResponse> =
            safeApiCall {
                api.update(id, UpdateGigSavedSearchBody(name = name, notify = notify, radiusMiles = radiusMiles))
            }

        /** `DELETE /api/gigs/saved-searches/:id`. */
        suspend fun delete(id: String): NetworkResult<GigSavedSearchDeleteResponse> = safeApiCall { api.delete(id) }

        /** Reads each kind of [wanted] as it is now; nothing is written. */
        suspend fun reviewSeveral(wanted: SeveralTaskSearches): NetworkResult<SeveralTaskSearchesResponse> =
            safeApiCall { api.several(wanted.asJson().asBody()) }

        /** Saves every kind of [wanted], or none: when one isn't as in [previous] any more, the server changes nothing. */
        suspend fun saveSeveral(
            wanted: SeveralTaskSearches,
            previous: List<GigSavedSearchDto>,
        ): NetworkResult<SeveralTaskSearchesResponse> =
            safeApiCall { api.several(wanted.asJson().put("previous", JSONArray(previous.map { it.asPrevious() })).asBody()) }
    }

// Written by hand: any task is said as null, which the app's JSON writer leaves out.
private fun SeveralTaskSearches.asJson(): JSONObject =
    JSONObject()
        .put("categories", categories?.let { JSONArray(it) } ?: JSONObject.NULL)
        .put("latitude", latitude)
        .put("longitude", longitude)
        .put("radius_miles", radiusMiles)
        .put("notify", notify)

private fun GigSavedSearchDto.asPrevious(): JSONObject =
    JSONObject()
        .put("id", id)
        .put("version", version)
        .put("category", category ?: JSONObject.NULL)
        .put("latitude", latitude)
        .put("longitude", longitude)
        .put("radius_miles", radiusMiles)
        .put("notify", notify ?: true)

private fun JSONObject.asBody(): RequestBody = toString().toRequestBody("application/json".toMediaType())
