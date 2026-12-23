package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.businesses.PosConnectRequest
import app.pantopus.android.data.api.models.businesses.PosConnectResponse
import app.pantopus.android.data.api.models.businesses.PosConnectionResponse
import app.pantopus.android.data.api.models.businesses.PosConnectionsResponse
import app.pantopus.android.data.api.models.businesses.PosDisconnectResponse
import app.pantopus.android.data.api.models.businesses.PosFinishRequest
import app.pantopus.android.data.api.models.businesses.PosSettingsRequest
import app.pantopus.android.data.api.models.businesses.PosSyncResponse
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

/** Wave D POS sync (`backend/routes/businessPosSync.js`): reading and syncing need `catalog.edit`, the rest `catalog.manage`. */
interface BusinessPosApi {
    @GET("api/businesses/{businessId}/pos/connections")
    suspend fun connections(
        @Path("businessId") businessId: String,
    ): PosConnectionsResponse

    @POST("api/businesses/{businessId}/pos/{provider}/connect")
    suspend fun connect(
        @Path("businessId") businessId: String,
        @Path("provider") provider: String,
        @Body body: PosConnectRequest,
    ): PosConnectResponse

    @POST("api/businesses/{businessId}/pos/{provider}/connect/finish")
    suspend fun finish(
        @Path("businessId") businessId: String,
        @Path("provider") provider: String,
        @Body body: PosFinishRequest,
    ): PosConnectionResponse

    @POST("api/businesses/{businessId}/pos/{provider}/sync")
    suspend fun sync(
        @Path("businessId") businessId: String,
        @Path("provider") provider: String,
    ): PosSyncResponse

    @PATCH("api/businesses/{businessId}/pos/{provider}")
    suspend fun update(
        @Path("businessId") businessId: String,
        @Path("provider") provider: String,
        @Body body: PosSettingsRequest,
    ): PosConnectionResponse

    @DELETE("api/businesses/{businessId}/pos/{provider}")
    suspend fun disconnect(
        @Path("businessId") businessId: String,
        @Path("provider") provider: String,
        @Query("keep_items") keepItems: Boolean,
    ): PosDisconnectResponse
}
