package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.orders.BusinessOrderResponse
import app.pantopus.android.data.api.models.orders.BuyerOrderResponse
import app.pantopus.android.data.api.models.orders.DeliveryPeopleResponse
import app.pantopus.android.data.api.models.orders.DeliveryPhotoDto
import app.pantopus.android.data.api.models.orders.DeliveryStepRequest
import app.pantopus.android.data.api.models.orders.LeaveOutPreviewResponse
import app.pantopus.android.data.api.models.orders.LeaveOutRequest
import app.pantopus.android.data.api.models.orders.LeaveOutResponse
import app.pantopus.android.data.api.models.orders.OrderAddressDto
import app.pantopus.android.data.api.models.orders.OrderAddressResponse
import app.pantopus.android.data.api.models.orders.SealPhotoDto
import app.pantopus.android.data.api.models.orders.ShippingStepRequest
import app.pantopus.android.data.auth.AuthenticatedDispatchGuard
import okhttp3.MultipartBody
import okhttp3.RequestBody
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Multipart
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Part
import retrofit2.http.PartMap
import retrofit2.http.Path
import retrofit2.http.Tag

/**
 * An order the shop brings or ships, after it was placed (`backend/routes/businessOrders.js`). The address goes in a body or an answer, never in a
 * path or a query.
 */
@Suppress("TooManyFunctions") // one function per route
interface OrderDeliveryApi {
    /** Where the buyer's own order goes, while it is kept. */
    @GET("api/orders/{orderId}/address")
    suspend fun address(
        @Path("orderId") orderId: String,
    ): OrderAddressResponse

    /** Puts it right while it isn't on its way. */
    @PUT("api/orders/{orderId}/address")
    suspend fun changeAddress(
        @Path("orderId") orderId: String,
        @Body body: OrderAddressDto,
    ): OrderAddressResponse

    /** The photo it was left at the door with, for its buyer, once it is delivered: with where it was taken. */
    @GET("api/orders/{orderId}/delivery-photo")
    suspend fun ownPhoto(
        @Path("orderId") orderId: String,
    ): DeliveryPhotoDto

    /** The same for the shop, without the place (`orders.manage`). */
    @GET("api/businesses/{businessId}/orders/{orderId}/delivery-photo")
    suspend fun photo(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
    ): DeliveryPhotoDto

    /** `orders.manage`: the photo, while it is on its way. The same `client_request_id` again keeps the one it kept. */
    @Multipart
    @POST("api/businesses/{businessId}/orders/{orderId}/delivery-photo")
    suspend fun sendPhoto(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
        @PartMap fields: Map<String, @JvmSuppressWildcards RequestBody>,
        @Part photo: MultipartBody.Part,
        @Tag owner: AuthenticatedDispatchGuard?,
    ): BusinessOrderResponse

    /** `orders.manage`: one order as it stands, for a photo that waited. */
    @GET("api/businesses/{businessId}/orders/{orderId}")
    suspend fun order(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
        @Tag owner: AuthenticatedDispatchGuard?,
    ): BusinessOrderResponse

    /** What was packed and its seal, for the buyer, once it is delivered. */
    @GET("api/orders/{orderId}/delivery-seal")
    suspend fun ownSeal(
        @Path("orderId") orderId: String,
    ): SealPhotoDto

    /** The same for the shop, with what was reported missing (`orders.manage`). */
    @GET("api/businesses/{businessId}/orders/{orderId}/delivery-seal")
    suspend fun seal(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
    ): SealPhotoDto

    /** `orders.manage`: seals an order that is still at the shop. The same `client_request_id` again changes nothing. */
    @Multipart
    @POST("api/businesses/{businessId}/orders/{orderId}/delivery-seal")
    suspend fun sendSeal(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
        @PartMap fields: Map<String, @JvmSuppressWildcards RequestBody>,
        @Part photo: MultipartBody.Part,
    ): BusinessOrderResponse

    /** `orders.manage`: the next step. */
    @POST("api/businesses/{businessId}/orders/{orderId}/delivery")
    suspend fun move(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
        @Body body: DeliveryStepRequest,
        @Tag owner: AuthenticatedDispatchGuard? = null,
    ): BusinessOrderResponse

    /** `orders.manage`. */
    @GET("api/businesses/{businessId}/delivery-people")
    suspend fun people(
        @Path("businessId") businessId: String,
    ): DeliveryPeopleResponse

    /** `orders.manage`: where it goes, while it is being brought. The server writes down who looked. */
    @POST("api/businesses/{businessId}/orders/{orderId}/address")
    suspend fun showAddress(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
    ): OrderAddressResponse

    /** `orders.manage`: the next step of one the shop ships. */
    @POST("api/businesses/{businessId}/orders/{orderId}/shipping")
    suspend fun ship(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
        @Body body: ShippingStepRequest,
    ): BusinessOrderResponse

    /** The buyer's word that a shipped order arrived. */
    @POST("api/orders/{orderId}/arrived")
    suspend fun arrived(
        @Path("orderId") orderId: String,
        @Body body: RequestBody,
    ): BuyerOrderResponse

    /** `orders.manage` and `finance.manage`. */
    @POST("api/businesses/{businessId}/orders/{orderId}/left-out")
    suspend fun leaveOut(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
        @Body body: LeaveOutRequest,
    ): LeaveOutResponse

    /** The same with `preview`: what it would come to. */
    @POST("api/businesses/{businessId}/orders/{orderId}/left-out")
    suspend fun leaveOutAmount(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
        @Body body: LeaveOutRequest,
    ): LeaveOutPreviewResponse
}
