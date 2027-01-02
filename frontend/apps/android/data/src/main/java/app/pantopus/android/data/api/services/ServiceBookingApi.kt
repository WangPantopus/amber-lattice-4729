package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.scheduling.ServiceBookingRequest
import app.pantopus.android.data.api.models.scheduling.ServiceBookingResponse
import app.pantopus.android.data.api.models.scheduling.ServiceWaysRequest
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.POST
import retrofit2.http.Path

/** Online booking on one of a business's services (Wave C). Reading needs `catalog.view`, changing `catalog.edit`. */
interface ServiceBookingApi {
    @Headers("Cache-Control: no-store")
    @GET("api/businesses/{businessId}/catalog/items/{itemId}/booking")
    suspend fun booking(
        @Path("businessId") businessId: String,
        @Path("itemId") itemId: String,
    ): ServiceBookingResponse

    /** The same change sent twice changes nothing. */
    @POST("api/businesses/{businessId}/catalog/items/{itemId}/booking")
    suspend fun change(
        @Path("businessId") businessId: String,
        @Path("itemId") itemId: String,
        @Body request: ServiceBookingRequest,
    ): ServiceBookingResponse

    /** What else customers can do with it. The same change sent twice changes nothing. */
    @POST("api/businesses/{businessId}/catalog/items/{itemId}/ways")
    suspend fun setWays(
        @Path("businessId") businessId: String,
        @Path("itemId") itemId: String,
        @Body request: ServiceWaysRequest,
    ): ServiceBookingResponse
}
