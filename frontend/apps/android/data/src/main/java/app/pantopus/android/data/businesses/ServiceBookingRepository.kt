package app.pantopus.android.data.businesses

import app.pantopus.android.data.api.models.scheduling.ServiceBookingDto
import app.pantopus.android.data.api.models.scheduling.ServiceBookingRequest
import app.pantopus.android.data.api.models.scheduling.ServiceWaysRequest
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.ServiceBookingApi
import javax.inject.Inject
import javax.inject.Singleton

/** Wraps [ServiceBookingApi] in the [NetworkResult] taxonomy. */
@Singleton
open class ServiceBookingRepository
    @Inject
    constructor(
        private val api: ServiceBookingApi,
    ) {
        open suspend fun booking(
            businessId: String,
            itemId: String,
        ): NetworkResult<ServiceBookingDto> = safeApiCall { api.booking(businessId, itemId).booking }

        open suspend fun change(
            businessId: String,
            itemId: String,
            request: ServiceBookingRequest,
        ): NetworkResult<ServiceBookingDto> = safeApiCall { api.change(businessId, itemId, request).booking }

        open suspend fun setWays(
            businessId: String,
            itemId: String,
            request: ServiceWaysRequest,
        ): NetworkResult<ServiceBookingDto> = safeApiCall { api.setWays(businessId, itemId, request).booking }
    }
