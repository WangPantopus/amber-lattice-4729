package app.pantopus.android.data.orders

import app.pantopus.android.data.api.models.orders.BusinessOrderDto
import app.pantopus.android.data.api.models.orders.DeliveryPersonDto
import app.pantopus.android.data.api.models.orders.DeliveryPhotoDto
import app.pantopus.android.data.api.models.orders.DeliveryProofDto
import app.pantopus.android.data.api.models.orders.DeliveryStepRequest
import app.pantopus.android.data.api.models.orders.LeaveOutRefundDto
import app.pantopus.android.data.api.models.orders.LeaveOutRequest
import app.pantopus.android.data.api.models.orders.LeaveOutResponse
import app.pantopus.android.data.api.models.orders.OrderAddressDto
import app.pantopus.android.data.api.models.orders.OrderAddressResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.OrderDeliveryApi
import app.pantopus.android.data.auth.AuthenticatedDispatchGuard
import com.squareup.moshi.JsonDataException
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton

/** Orders a shop brings itself. Nothing here keeps or logs what it carries: where a customer lives is in the answer alone. */
@Singleton
open class OrderDeliveryRepository
    @Inject
    constructor(
        private val api: OrderDeliveryApi,
    ) {
        open suspend fun address(orderId: String): NetworkResult<OrderAddressResponse> = call { api.address(orderId) }

        open suspend fun changeAddress(
            orderId: String,
            address: OrderAddressDto,
        ): NetworkResult<OrderAddressResponse> = call { api.changeAddress(orderId, address) }

        open suspend fun move(
            businessId: String,
            orderId: String,
            step: DeliveryStepRequest,
            owner: AuthenticatedDispatchGuard? = null,
        ): NetworkResult<BusinessOrderDto> = call { api.move(businessId, orderId, step, owner).order }

        open suspend fun order(
            businessId: String,
            orderId: String,
            owner: AuthenticatedDispatchGuard,
        ): NetworkResult<BusinessOrderDto> = call { api.order(businessId, orderId, owner).order }

        open suspend fun ownPhoto(orderId: String): NetworkResult<DeliveryPhotoDto> = call { api.ownPhoto(orderId) }

        open suspend fun photo(
            businessId: String,
            orderId: String,
        ): NetworkResult<DeliveryPhotoDto> = call { api.photo(businessId, orderId) }

        open suspend fun sendPhoto(
            photo: WaitingPhoto,
            jpeg: ByteArray,
            /** Goes out with this person's sign-in or not at all. */
            owner: AuthenticatedDispatchGuard,
        ): NetworkResult<BusinessOrderDto> {
            val fields =
                listOfNotNull(
                    "client_request_id" to photo.id,
                    "seen" to photo.seen.toString(),
                    "source" to DeliveryProofDto.CAMERA,
                    "taken_at" to Instant.ofEpochMilli(photo.takenAt).toString(),
                    photo.latitude?.let { "latitude" to it.toString() },
                    photo.longitude?.let { "longitude" to it.toString() },
                    // As the phone gives it: the server judges what it is good for.
                    photo.accuracyM?.let { "accuracy_m" to it.toString() },
                ).associate { (name, value) -> name to value.toRequestBody("text/plain".toMediaType()) }
            val part = MultipartBody.Part.createFormData("photo", "photo.jpg", jpeg.toRequestBody("image/jpeg".toMediaType()))
            return call { api.sendPhoto(photo.businessId, photo.orderId, fields, part, owner).order }
        }

        open suspend fun people(businessId: String): NetworkResult<List<DeliveryPersonDto>> =
            call { api.people(businessId).people.orEmpty() }

        open suspend fun showAddress(
            businessId: String,
            orderId: String,
        ): NetworkResult<OrderAddressResponse> = call { api.showAddress(businessId, orderId) }

        open suspend fun leaveOut(
            businessId: String,
            orderId: String,
            request: LeaveOutRequest,
        ): NetworkResult<LeaveOutResponse> = call { api.leaveOut(businessId, orderId, request) }

        /** What [request] would come to: nothing is written, and nothing goes back. */
        open suspend fun leaveOutAmount(
            businessId: String,
            orderId: String,
            request: LeaveOutRequest,
        ): NetworkResult<LeaveOutRefundDto> = call { api.leaveOutAmount(businessId, orderId, request.copy(isPreview = true)).refund }

        /** An answer that can't be read is said so in the log, never with what stood in it. */
        private suspend fun <T> call(block: suspend () -> T): NetworkResult<T> =
            safeApiCall {
                try {
                    block()
                } catch (_: JsonDataException) {
                    throw JsonDataException("An answer about a delivery couldn't be read")
                }
            }
    }
