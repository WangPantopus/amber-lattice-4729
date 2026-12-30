package app.pantopus.android.data.orders

import app.pantopus.android.data.api.models.orders.BusinessOrderDto
import app.pantopus.android.data.api.models.orders.DeliveryPersonDto
import app.pantopus.android.data.api.models.orders.DeliveryStepRequest
import app.pantopus.android.data.api.models.orders.LeaveOutRefundDto
import app.pantopus.android.data.api.models.orders.LeaveOutRequest
import app.pantopus.android.data.api.models.orders.LeaveOutResponse
import app.pantopus.android.data.api.models.orders.OrderAddressDto
import app.pantopus.android.data.api.models.orders.OrderAddressResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.OrderDeliveryApi
import javax.inject.Inject
import javax.inject.Singleton

/** Orders a shop brings itself. Nothing here keeps or logs what it carries: where a customer lives is in the answer alone. */
@Singleton
open class OrderDeliveryRepository
    @Inject
    constructor(
        private val api: OrderDeliveryApi,
    ) {
        open suspend fun address(orderId: String): NetworkResult<OrderAddressResponse> = safeApiCall { api.address(orderId) }

        open suspend fun changeAddress(
            orderId: String,
            address: OrderAddressDto,
        ): NetworkResult<OrderAddressResponse> = safeApiCall { api.changeAddress(orderId, address) }

        open suspend fun move(
            businessId: String,
            orderId: String,
            step: DeliveryStepRequest,
        ): NetworkResult<BusinessOrderDto> = safeApiCall { api.move(businessId, orderId, step).order }

        open suspend fun people(businessId: String): NetworkResult<List<DeliveryPersonDto>> =
            safeApiCall { api.people(businessId).people.orEmpty() }

        open suspend fun showAddress(
            businessId: String,
            orderId: String,
        ): NetworkResult<OrderAddressResponse> = safeApiCall { api.showAddress(businessId, orderId) }

        open suspend fun leaveOut(
            businessId: String,
            orderId: String,
            request: LeaveOutRequest,
        ): NetworkResult<LeaveOutResponse> = safeApiCall { api.leaveOut(businessId, orderId, request) }

        /** What [request] would come to: nothing is written, and nothing goes back. */
        open suspend fun leaveOutAmount(
            businessId: String,
            orderId: String,
            request: LeaveOutRequest,
        ): NetworkResult<LeaveOutRefundDto> = safeApiCall { api.leaveOutAmount(businessId, orderId, request.copy(isPreview = true)).refund }
    }
