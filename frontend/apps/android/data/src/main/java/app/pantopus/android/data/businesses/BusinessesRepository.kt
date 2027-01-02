package app.pantopus.android.data.businesses

import app.pantopus.android.data.api.models.businesses.AssistantPauseDto
import app.pantopus.android.data.api.models.businesses.AssistantPauseRequest
import app.pantopus.android.data.api.models.businesses.BusinessCatalogItemsResponse
import app.pantopus.android.data.api.models.businesses.BusinessDashboardResponse
import app.pantopus.android.data.api.models.businesses.BusinessDetailResponse
import app.pantopus.android.data.api.models.businesses.BusinessEndorsementsDto
import app.pantopus.android.data.api.models.businesses.BusinessFollowResponse
import app.pantopus.android.data.api.models.businesses.BusinessInsightsResponse
import app.pantopus.android.data.api.models.businesses.BusinessLocalPotentialDto
import app.pantopus.android.data.api.models.businesses.BusinessLocationHoursResponse
import app.pantopus.android.data.api.models.businesses.BusinessLocationRemovedResponse
import app.pantopus.android.data.api.models.businesses.BusinessLocationUpdateResponse
import app.pantopus.android.data.api.models.businesses.BusinessLocationsResponse
import app.pantopus.android.data.api.models.businesses.BusinessMutationMessageResponse
import app.pantopus.android.data.api.models.businesses.BusinessNeedsYouDto
import app.pantopus.android.data.api.models.businesses.BusinessOwnerReviewsResponse
import app.pantopus.android.data.api.models.businesses.BusinessPublicResponse
import app.pantopus.android.data.api.models.businesses.BusinessReviewRespondRequest
import app.pantopus.android.data.api.models.businesses.BusinessSpecialHoursDto
import app.pantopus.android.data.api.models.businesses.BusinessSpecialHoursResponse
import app.pantopus.android.data.api.models.businesses.CreateBusinessFullRequest
import app.pantopus.android.data.api.models.businesses.CreateBusinessFullResponse
import app.pantopus.android.data.api.models.businesses.CreateBusinessLocationRequest
import app.pantopus.android.data.api.models.businesses.EndorseBusinessRequest
import app.pantopus.android.data.api.models.businesses.MyBusinessesResponse
import app.pantopus.android.data.api.models.businesses.MyEndorsementsDto
import app.pantopus.android.data.api.models.businesses.OwnerLetterDto
import app.pantopus.android.data.api.models.businesses.OwnerLetterRequest
import app.pantopus.android.data.api.models.businesses.SetBusinessHoursRequest
import app.pantopus.android.data.api.models.businesses.StartBusinessInquiryRequest
import app.pantopus.android.data.api.models.businesses.StartBusinessInquiryResponse
import app.pantopus.android.data.api.models.businesses.UpdateBusinessLocationRequest
import app.pantopus.android.data.api.models.businesses.UpdateBusinessRequest
import app.pantopus.android.data.api.models.businesses.UsernameAvailabilityDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.conditionalApiCall
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.BusinessesApi
import app.pantopus.android.data.store.ScreenStore
import app.pantopus.android.data.store.StoreKeys
import app.pantopus.android.data.store.Stored
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import retrofit2.HttpException
import javax.inject.Inject
import javax.inject.Singleton

/** Wraps the `/api/businesses` owner / staff endpoints in the
 *  [NetworkResult] taxonomy. */
@Singleton
@Suppress("TooManyFunctions") // one function per business endpoint, plus the store reads
open class BusinessesRepository
    @Inject
    constructor(
        private val api: BusinessesApi,
        private val store: ScreenStore,
    ) {
        /** T6.3f / P14 — backs My businesses. Owner + staff seats. */
        open suspend fun myBusinesses(): NetworkResult<MyBusinessesResponse> = safeApiCall { api.myBusinesses() }

        /** The viewer's businesses through the screens' store (fresh 10 minutes; [force] reads now). */
        open suspend fun myBusinessesStored(force: Boolean = false): Stored<MyBusinessesResponse> =
            store.read(StoreKeys.myBusinesses, force) { etag -> conditionalApiCall { api.myBusinessesConditional(etag) } }

        /** The stored businesses as they are now, without a request. */
        open fun myBusinessesCopy(): MyBusinessesResponse? = store.peek(StoreKeys.myBusinesses).data

        /** P1.6 — backs the Business Profile detail fetch. */
        open suspend fun business(businessId: String): NetworkResult<BusinessDetailResponse> = safeApiCall { api.business(businessId) }

        /** P1.6 — best-effort public payload used to fold hours + catalog
         *  into the Business Profile screen. Callers expect this to
         *  fail silently for unpublished businesses. */
        open suspend fun publicBusiness(username: String): NetworkResult<BusinessPublicResponse> =
            safeApiCall { api.publicBusiness(username) }

        /**
         * Wave F: the public page read with how it counts. [source] (allowlisted server-side) counts it as one page
         * view from there; [countsView] false reads it without counting (an owner's own screens, a map card, a quiet
         * refresh), so profile views measure people opening the page.
         */
        open suspend fun publicBusiness(
            username: String,
            source: String?,
            countsView: Boolean,
        ): NetworkResult<BusinessPublicResponse> = safeApiCall { api.publicBusiness(username, source = source.takeIf { countsView }) }

        /** A13.10 — owner/staff catalog list. Answers before the profile is
         *  published, unlike [publicBusiness]. */
        open suspend fun catalogItems(businessId: String): NetworkResult<BusinessCatalogItemsResponse> =
            safeApiCall { api.catalogItems(businessId) }

        /** P1-C — owner-scoped dashboard (publish state + onboarding). */
        open suspend fun dashboard(businessId: String): NetworkResult<BusinessDashboardResponse> = safeApiCall { api.dashboard(businessId) }

        /** What waits for this member at the business, by what their role may open at this read. */
        open suspend fun needsYou(businessId: String): NetworkResult<BusinessNeedsYouDto> = safeApiCall { api.needsYou(businessId) }

        /** P1-C / Wave F — owner analytics: the "This week" tiles (7d) and the Insights screen; [refresh] skips the server's cache. */
        open suspend fun insights(
            businessId: String,
            period: String = "30d",
            refresh: Boolean = false,
        ): NetworkResult<BusinessInsightsResponse> = safeApiCall { api.insights(businessId, period, if (refresh) 1 else null) }

        /** Wave F — banded verified-home reach (`GET /:businessId/local-potential`). */
        open suspend fun localPotential(businessId: String): NetworkResult<BusinessLocalPotentialDto?> =
            safeApiCall { api.localPotential(businessId).localPotential }

        /** How often the letter about the business comes to its owner's Mail. */
        open suspend fun ownerLetter(businessId: String): NetworkResult<OwnerLetterDto> = safeApiCall { api.ownerLetter(businessId) }

        open suspend fun setOwnerLetter(
            businessId: String,
            choice: String,
        ): NetworkResult<OwnerLetterDto> = safeApiCall { api.setOwnerLetter(businessId, OwnerLetterRequest(choice)) }

        /** Whether what Pantopus does for the business by itself is paused; 403 for who may not pause it. */
        open suspend fun assistantPause(businessId: String): NetworkResult<AssistantPauseDto> =
            safeApiCall { api.assistantPause(businessId) }

        open suspend fun setAssistantPause(
            businessId: String,
            paused: Boolean,
        ): NetworkResult<AssistantPauseDto> = safeApiCall { api.setAssistantPause(businessId, AssistantPauseRequest(paused)) }

        /** P1-C — owner reviews list behind the reply composer, newest first, [limit] to a page (50 at most). */
        open suspend fun reviews(
            businessId: String,
            page: Int = 1,
            limit: Int = 20,
        ): NetworkResult<BusinessOwnerReviewsResponse> = safeApiCall { api.reviews(businessId, page, limit) }

        /**
         * P1-C — save / update the owner's reply on a review. The public page reads its reviews through the stored
         * public profile, so a saved reply marks that copy and its next read asks the server.
         */
        open suspend fun respondToReview(
            businessId: String,
            reviewId: String,
            response: String,
        ): NetworkResult<Unit> =
            safeApiCall { api.respondToReview(businessId, reviewId, BusinessReviewRespondRequest(response)) }
                .also { if (it is NetworkResult.Success) store.markEdited("profile:$businessId") }

        /** P1.6 — save/follow a public business profile. */
        open suspend fun followBusiness(businessId: String): NetworkResult<BusinessFollowResponse> = safeApiCall { api.follow(businessId) }

        open suspend fun unfollowBusiness(businessId: String): NetworkResult<BusinessFollowResponse> =
            safeApiCall { api.unfollow(businessId) }

        /** Whether the signed-in person follows the business; null when it couldn't be read. */
        open suspend fun followsBusiness(businessId: String): Boolean? = followStatus(businessId)?.following

        /** The same, with how many follow it. */
        open suspend fun followStatus(businessId: String): BusinessFollowResponse? =
            (safeApiCall { api.followStatus(businessId) } as? NetworkResult.Success)?.data

        /** What homes near the viewer endorse the business for. */
        open suspend fun endorsements(businessId: String): NetworkResult<BusinessEndorsementsDto> =
            safeApiCall { api.endorsements(businessId) }

        /** What the viewer's own home endorses it for, in lowercase as the server keeps them. */
        open suspend fun myEndorsements(businessId: String): NetworkResult<MyEndorsementsDto> =
            safeApiCall { api.myEndorsements(businessId) }

        /** Endorses it for [category], or takes that back. */
        open suspend fun setEndorsed(
            businessId: String,
            category: String,
            endorsed: Boolean,
        ): NetworkResult<Unit> =
            safeApiCall {
                val answer =
                    if (endorsed) {
                        api.endorse(businessId, EndorseBusinessRequest(category))
                    } else {
                        api.retractEndorsement(businessId, category)
                    }
                if (!answer.isSuccessful) throw HttpException(answer)
            }

        /** Open (or resume) a direct inquiry chat with a business. */
        open suspend fun startInquiry(
            businessId: String,
            subject: String? = null,
            source: String? = null,
            asksForQuote: Boolean = false,
        ): NetworkResult<StartBusinessInquiryResponse> =
            safeApiCall {
                api.startInquiry(
                    businessId,
                    StartBusinessInquiryRequest(subject, intent = "quote".takeIf { asksForQuote }, source = source),
                )
            }

        /** Removes a location; the server makes the next one the main one. */
        open suspend fun deleteLocation(
            businessId: String,
            locationId: String,
        ): NetworkResult<BusinessLocationRemovedResponse> = safeApiCall { api.deleteLocation(businessId, locationId) }

        /** A location's holiday hours, past ones too. */
        open suspend fun specialHours(
            businessId: String,
            locationId: String,
        ): NetworkResult<BusinessSpecialHoursResponse> = safeApiCall { api.specialHours(businessId, locationId) }

        /** Saves a special day: a new one ([id] null, with [endDate] for each day up to it) or a change to one. */
        open suspend fun saveSpecialHours(
            businessId: String,
            locationId: String,
            id: String?,
            day: BusinessSpecialHoursDto,
            endDate: String? = null,
        ): NetworkResult<Unit> =
            safeApiCall {
                val json =
                    JSONObject()
                        .put("date", day.date)
                        .put("label", day.label ?: JSONObject.NULL)
                        .put("open_time", day.openTime ?: JSONObject.NULL)
                        .put("close_time", day.closeTime ?: JSONObject.NULL)
                        .put("is_closed", day.isClosed == true)
                if (id == null && endDate != null) json.put("end_date", endDate)
                val body = json.toString().toRequestBody("application/json".toMediaType())
                if (id == null) {
                    api.addSpecialHours(businessId, locationId, body)
                } else {
                    api.updateSpecialHours(businessId, locationId, id, body)
                }
            }

        open suspend fun deleteSpecialHours(
            businessId: String,
            locationId: String,
            id: String,
        ): NetworkResult<BusinessMutationMessageResponse> = safeApiCall { api.deleteSpecialHours(businessId, locationId, id) }

        /** Adds the business's primary location (`POST /:businessId/locations`). */
        open suspend fun createLocation(
            businessId: String,
            body: CreateBusinessLocationRequest,
        ): NetworkResult<BusinessLocationUpdateResponse> = safeApiCall { api.createLocation(businessId, body) }

        /** Owner/staff list of active business locations. */
        open suspend fun locations(businessId: String): NetworkResult<BusinessLocationsResponse> = safeApiCall { api.locations(businessId) }

        /** A13.10 — PATCH profile fields for the edit-business page. */
        open suspend fun updateBusiness(
            businessId: String,
            body: UpdateBusinessRequest,
        ): NetworkResult<BusinessMutationMessageResponse> = safeApiCall { api.updateBusiness(businessId, body) }

        /** A13.10 — publish profile. */
        open suspend fun publishBusiness(businessId: String): NetworkResult<BusinessMutationMessageResponse> =
            safeApiCall { api.publishBusiness(businessId) }

        /** Take a published page offline. */
        open suspend fun unpublishBusiness(businessId: String): NetworkResult<BusinessMutationMessageResponse> =
            safeApiCall { api.unpublishBusiness(businessId) }

        open suspend fun closeBusiness(businessId: String): NetworkResult<BusinessMutationMessageResponse> =
            safeApiCall { api.closeBusiness(businessId) }

        /** A13.10 — load weekly hours for a location. */
        open suspend fun locationHours(
            businessId: String,
            locationId: String,
        ): NetworkResult<BusinessLocationHoursResponse> = safeApiCall { api.locationHours(businessId, locationId) }

        /** A13.10 — bulk replace weekly hours. */
        open suspend fun setLocationHours(
            businessId: String,
            locationId: String,
            body: SetBusinessHoursRequest,
        ): NetworkResult<BusinessLocationHoursResponse> = safeApiCall { api.setLocationHours(businessId, locationId, body) }

        /** A13.10 — PATCH a location row (address). */
        open suspend fun updateLocation(
            businessId: String,
            locationId: String,
            body: UpdateBusinessLocationRequest,
        ): NetworkResult<BusinessLocationUpdateResponse> = safeApiCall { api.updateLocation(businessId, locationId, body) }

        /** Create-business wizard — username availability (no auth). */
        open suspend fun checkUsername(username: String): NetworkResult<UsernameAvailabilityDto> =
            safeApiCall { api.checkUsername(username) }

        /** Create-business wizard — atomic create with optional location + hours. */
        open suspend fun createBusinessFull(body: CreateBusinessFullRequest): NetworkResult<CreateBusinessFullResponse> =
            safeApiCall { api.createBusinessFull(body) }
    }
