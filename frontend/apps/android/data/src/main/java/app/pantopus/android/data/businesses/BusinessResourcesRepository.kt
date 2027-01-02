package app.pantopus.android.data.businesses

import app.pantopus.android.data.api.models.scheduling.BusinessResourceListDto
import app.pantopus.android.data.api.models.scheduling.BusinessResourceRequest
import app.pantopus.android.data.api.models.scheduling.ServiceNeedDto
import app.pantopus.android.data.api.models.scheduling.ServiceNeedsDto
import app.pantopus.android.data.api.models.scheduling.ServiceNeedsRequest
import app.pantopus.android.data.api.models.scheduling.VisitInTheWayDto
import app.pantopus.android.data.api.models.scheduling.VisitsInTheWayBody
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.BusinessResourcesApi
import app.pantopus.android.data.scheduling.SchedulingOwner
import com.squareup.moshi.Moshi
import javax.inject.Inject
import javax.inject.Singleton

/** Why a change to the rooms, or to what a service needs, was refused: the server's sentence and the visits it named. */
data class ResourceRefusal(
    val message: String,
    val visits: List<VisitInTheWayDto> = emptyList(),
)

/** Wraps [BusinessResourcesApi] in the [NetworkResult] taxonomy. */
@Singleton
open class BusinessResourcesRepository
    @Inject
    constructor(
        private val api: BusinessResourcesApi,
        moshi: Moshi,
    ) {
        private val visits = moshi.adapter(VisitsInTheWayBody::class.java)

        open suspend fun list(businessId: String): NetworkResult<BusinessResourceListDto> =
            safeApiCall { api.list(SchedulingOwner.OWNER_TYPE_BUSINESS, businessId) }

        /** Adds one, or changes [id]. Answers the whole list. */
        open suspend fun save(
            businessId: String,
            id: String?,
            body: BusinessResourceRequest,
        ): NetworkResult<BusinessResourceListDto> {
            val owned = body.copy(ownerType = SchedulingOwner.OWNER_TYPE_BUSINESS, ownerId = businessId)
            return safeApiCall { if (id == null) api.add(owned) else api.change(id, owned) }
        }

        open suspend fun remove(
            businessId: String,
            id: String,
        ): NetworkResult<BusinessResourceListDto> = safeApiCall { api.remove(id, SchedulingOwner.OWNER_TYPE_BUSINESS, businessId) }

        open suspend fun setNeeds(
            businessId: String,
            eventTypeId: String,
            needs: List<ServiceNeedDto>,
        ): NetworkResult<ServiceNeedsDto> =
            safeApiCall { api.setNeeds(eventTypeId, ServiceNeedsRequest(needs, SchedulingOwner.OWNER_TYPE_BUSINESS, businessId)).needs }

        /** What [error] says to the person, in the server's own words where it sent any. */
        open fun refusal(error: NetworkError): ResourceRefusal =
            ResourceRefusal(
                message = if (error is NetworkError.NotFound) GONE else error.message,
                visits = visitsIn(error),
            )

        /** The visits a refusal named, if it named any; also in the answer to a service's own online booking. */
        open fun visitsIn(error: NetworkError): List<VisitInTheWayDto> {
            val body = (error as? NetworkError.ClientError)?.body ?: return emptyList()
            return runCatching { visits.fromJson(body) }.getOrNull()?.visits.orEmpty().filter { it.id.isNotBlank() }
        }

        private companion object {
            const val GONE = "That isn't on your list any more."
        }
    }
