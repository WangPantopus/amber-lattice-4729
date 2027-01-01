package app.pantopus.android.data.homes

import app.pantopus.android.data.api.models.homes.ChangeMemberRoleRequest
import app.pantopus.android.data.api.models.homes.ChangeMemberRoleResponse
import app.pantopus.android.data.api.models.homes.ConfirmClaimMemberResponse
import app.pantopus.android.data.api.models.homes.DeleteHomeResponse
import app.pantopus.android.data.api.models.homes.HomeAccessDto
import app.pantopus.android.data.api.models.homes.HomeAuditLogResponse
import app.pantopus.android.data.api.models.homes.HomeVerificationAccessDto
import app.pantopus.android.data.api.models.homes.HouseholdAccessRequestActionResponse
import app.pantopus.android.data.api.models.homes.HouseholdAccessRequestsResponse
import app.pantopus.android.data.api.models.homes.MovedOutAnswerRequest
import app.pantopus.android.data.api.models.homes.MovedOutAnswerResponse
import app.pantopus.android.data.api.models.homes.MovedOutReportRequest
import app.pantopus.android.data.api.models.homes.MovedOutReportResponse
import app.pantopus.android.data.api.models.homes.MovedOutReportsDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.conditionalApiCall
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.HomeAdminApi
import app.pantopus.android.data.store.HomeStoreKeys
import app.pantopus.android.data.store.ScreenStore
import app.pantopus.android.data.store.StoreTopics
import app.pantopus.android.data.store.Stored
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Thin wrapper around [HomeAdminApi] returning the typed [NetworkResult]
 * taxonomy so view-models expose a single error surface to the UI.
 */
@Singleton
open class HomeAdminRepository
    @Inject
    constructor(
        private val api: HomeAdminApi,
        private val store: ScreenStore,
    ) {
        /** `DELETE /api/homes/:id`. */
        open suspend fun deleteHome(homeId: String): NetworkResult<DeleteHomeResponse> =
            safeApiCall { api.deleteHome(homeId) }.also { changed(homeId, it) }

        /** `GET /api/homes/:id/me`. */
        open suspend fun myAccess(homeId: String): NetworkResult<HomeAccessDto> = safeApiCall { api.myAccess(homeId) }

        /** [myAccess] through the screens' store: a fresh copy answers without a request. */
        open suspend fun myAccessStored(
            homeId: String,
            force: Boolean = false,
        ): Stored<HomeAccessDto> =
            store.read(HomeStoreKeys.me(homeId), force) { etag ->
                conditionalApiCall { api.myAccessConditional(homeId, etag) }
            }

        /** The stored `/me` reply, without a request. */
        open fun storedMyAccess(homeId: String): HomeAccessDto? = store.peek(HomeStoreKeys.me(homeId)).data

        /** `GET /api/homes/:id/me`, verification slice. */
        open suspend fun myVerificationAccess(homeId: String): NetworkResult<HomeVerificationAccessDto> =
            safeApiCall { api.myVerificationAccess(homeId) }

        /** `GET /api/homes/:id/audit-log?limit=…&offset=…`. */
        open suspend fun auditLog(
            homeId: String,
            limit: Int = 50,
            offset: Int = 0,
        ): NetworkResult<HomeAuditLogResponse> = safeApiCall { api.auditLog(homeId, limit, offset) }

        /** The audit log's first page through the screens' store: a fresh copy answers without a request. */
        open suspend fun auditLogStored(
            homeId: String,
            force: Boolean = false,
        ): Stored<HomeAuditLogResponse> =
            store.read(HomeStoreKeys.auditLog(homeId), force) { etag -> conditionalApiCall { api.auditLogConditional(homeId, etag) } }

        /** The stored audit log, without a request. */
        open fun storedAuditLog(homeId: String): HomeAuditLogResponse? = store.peek(HomeStoreKeys.auditLog(homeId)).data

        /** `POST /api/homes/:id/members/:userId/role`. */
        open suspend fun changeMemberRole(
            homeId: String,
            userId: String,
            roleBase: String,
        ): NetworkResult<ChangeMemberRoleResponse> =
            safeApiCall {
                api.changeMemberRole(homeId, userId, ChangeMemberRoleRequest(roleBase = roleBase))
            }.also { changed(homeId, it) }

        /** `POST /api/homes/:id/members/:userId/confirm-claim` — "Yes, they live here". */
        open suspend fun confirmClaimMember(
            homeId: String,
            userId: String,
        ): NetworkResult<ConfirmClaimMemberResponse> = safeApiCall { api.confirmClaimMember(homeId, userId) }.also { changed(homeId, it) }

        /** `GET /api/homes/:id/moved-out-reports`. Never stored: it is about one person. */
        open suspend fun movedOutReports(homeId: String): NetworkResult<MovedOutReportsDto> = safeApiCall { api.movedOutReports(homeId) }

        /** `POST /api/homes/:id/moved-out-reports` — "This person moved out". Pantopus decides; no access changes. */
        open suspend fun reportMovedOut(
            homeId: String,
            userId: String,
        ): NetworkResult<MovedOutReportResponse> = safeApiCall { api.reportMovedOut(homeId, MovedOutReportRequest(userId)) }

        /** `POST …/moved-out-reports/:reportId/still-here` — "I still live here". */
        open suspend fun answerMovedOutReport(
            homeId: String,
            reportId: String,
        ): NetworkResult<MovedOutAnswerResponse> = safeApiCall { api.answerMovedOutReport(homeId, reportId, MovedOutAnswerRequest()) }

        /** `GET /api/homes/:id/household-access-requests?status=…`. */
        open suspend fun householdAccessRequests(
            homeId: String,
            status: String = "pending",
        ): NetworkResult<HouseholdAccessRequestsResponse> = safeApiCall { api.householdAccessRequests(homeId, status) }

        /** Pending access requests through the screens' store: a fresh copy answers without a request. */
        open suspend fun householdAccessRequestsStored(
            homeId: String,
            force: Boolean = false,
        ): Stored<HouseholdAccessRequestsResponse> =
            store.read(HomeStoreKeys.accessRequests(homeId), force) { etag ->
                conditionalApiCall { api.householdAccessRequestsConditional(homeId, etag) }
            }

        /** The stored pending access requests, without a request. */
        open fun storedHouseholdAccessRequests(homeId: String): HouseholdAccessRequestsResponse? =
            store.peek(HomeStoreKeys.accessRequests(homeId)).data

        /** `POST …/household-access-requests/:requestId/approve`. */
        open suspend fun approveHouseholdAccessRequest(
            homeId: String,
            requestId: String,
        ): NetworkResult<HouseholdAccessRequestActionResponse> =
            safeApiCall { api.approveHouseholdAccessRequest(homeId, requestId) }.also { changed(homeId, it) }

        /** `POST …/household-access-requests/:requestId/reject`. */
        open suspend fun rejectHouseholdAccessRequest(
            homeId: String,
            requestId: String,
        ): NetworkResult<HouseholdAccessRequestActionResponse> =
            safeApiCall { api.rejectHouseholdAccessRequest(homeId, requestId) }.also { changed(homeId, it) }

        /** Own edit: this Home's stored screens, and the lists that name it, read again on their next use. */
        private fun changed(
            homeId: String,
            result: NetworkResult<*>,
        ) {
            if (result !is NetworkResult.Success) return
            store.markStale("home:$homeId")
            store.markStale(StoreTopics.HOMES)
        }
    }
