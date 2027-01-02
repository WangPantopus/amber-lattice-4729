package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.scheduling.BusinessResourceListDto
import app.pantopus.android.data.api.models.scheduling.BusinessResourceRequest
import app.pantopus.android.data.api.models.scheduling.ServiceNeedsRequest
import app.pantopus.android.data.api.models.scheduling.ServiceNeedsResponse
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

/** A business's rooms, chairs and equipment (`backend/routes/scheduling.js`). An older server answers 404. */
interface BusinessResourcesApi {
    @Headers("Cache-Control: no-store")
    @GET("api/scheduling/business-resources")
    suspend fun list(
        @Query("owner_type") ownerType: String,
        @Query("owner_id") ownerId: String,
    ): BusinessResourceListDto

    @POST("api/scheduling/business-resources")
    suspend fun add(
        @Body body: BusinessResourceRequest,
    ): BusinessResourceListDto

    @PUT("api/scheduling/business-resources/{id}")
    suspend fun change(
        @Path("id") id: String,
        @Body body: BusinessResourceRequest,
    ): BusinessResourceListDto

    /** Asked again after it is gone, it answers the list all the same. */
    @DELETE("api/scheduling/business-resources/{id}")
    suspend fun remove(
        @Path("id") id: String,
        @Query("owner_type") ownerType: String,
        @Query("owner_id") ownerId: String,
    ): BusinessResourceListDto

    @PUT("api/scheduling/event-types/{id}/needs")
    suspend fun setNeeds(
        @Path("id") eventTypeId: String,
        @Body body: ServiceNeedsRequest,
    ): ServiceNeedsResponse
}
