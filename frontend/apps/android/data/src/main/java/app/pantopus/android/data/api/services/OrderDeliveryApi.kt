package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.orders.BusinessOrderResponse
import app.pantopus.android.data.api.models.orders.DeliveryPeopleResponse
import app.pantopus.android.data.api.models.orders.DeliveryStepRequest
import app.pantopus.android.data.api.models.orders.LeaveOutPreviewResponse
import app.pantopus.android.data.api.models.orders.LeaveOutRequest
import app.pantopus.android.data.api.models.orders.LeaveOutResponse
import app.pantopus.android.data.api.models.orders.OrderAddressDto
import app.pantopus.android.data.api.models.orders.OrderAddressResponse
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path

/**
 * An order the shop brings, after it was placed (`backend/routes/businessOrders.js`). The address goes in a body or an answer, never in a
 * path or a query.
 */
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

    /** `orders.manage`: the next step. */
    @POST("api/businesses/{businessId}/orders/{orderId}/delivery")
    suspend fun move(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
        @Body body: DeliveryStepRequest,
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
