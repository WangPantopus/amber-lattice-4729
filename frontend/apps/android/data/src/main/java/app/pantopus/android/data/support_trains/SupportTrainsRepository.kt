@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.data.support_trains

import app.pantopus.android.data.api.models.listings.ReportListingBody
import app.pantopus.android.data.api.models.listings.ReportListingResponse
import app.pantopus.android.data.api.models.support_trains.AddSupportTrainOrganizerBody
import app.pantopus.android.data.api.models.support_trains.AddSupportTrainSlotBody
import app.pantopus.android.data.api.models.support_trains.CancelReservationBody
import app.pantopus.android.data.api.models.support_trains.CreateSupportTrainBody
import app.pantopus.android.data.api.models.support_trains.CreateSupportTrainResponse
import app.pantopus.android.data.api.models.support_trains.EnableSupportTrainFundBody
import app.pantopus.android.data.api.models.support_trains.GenerateSupportTrainSlotsBody
import app.pantopus.android.data.api.models.support_trains.ReserveSlotBody
import app.pantopus.android.data.api.models.support_trains.SupportTrainDetailDto
import app.pantopus.android.data.api.models.support_trains.SupportTrainFundDto
import app.pantopus.android.data.api.models.support_trains.SupportTrainInviteBody
import app.pantopus.android.data.api.models.support_trains.SupportTrainInvitesResponse
import app.pantopus.android.data.api.models.support_trains.SupportTrainListItemDto
import app.pantopus.android.data.api.models.support_trains.SupportTrainNudgeBody
import app.pantopus.android.data.api.models.support_trains.SupportTrainOrganizersResponse
import app.pantopus.android.data.api.models.support_trains.SupportTrainReservationsResponse
import app.pantopus.android.data.api.models.support_trains.SupportTrainUpdateBody
import app.pantopus.android.data.api.models.support_trains.SupportTrainsListResponse
import app.pantopus.android.data.api.models.support_trains.SupportTrainsNearbyResponse
import app.pantopus.android.data.api.models.support_trains.UpdateSupportTrainBody
import app.pantopus.android.data.api.models.support_trains.UpdateSupportTrainSlotBody
import app.pantopus.android.data.api.net.Conditional
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.conditionalApiCall
import app.pantopus.android.data.api.net.mapFresh
import app.pantopus.android.data.api.net.refusesStoredCopy
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.SupportTrainActionsApi
import app.pantopus.android.data.api.services.SupportTrainsApi
import app.pantopus.android.data.store.ScreenStore
import app.pantopus.android.data.store.StoreKeys
import app.pantopus.android.data.store.Stored
import com.squareup.moshi.JsonDataException
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/** Saved slot times come back as `HH:mm:ss`; the request sends `HH:mm`. */
private const val CLOCK_TIME_LENGTH = 5
private const val MY_TRAINS_PAGE_SIZE = 50
private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()

/**
 * What helpers are told about the household (`PUT /:id/recipient-profile`): anyone who can open the train sees the
 * household size, allergies, diet, drop-off window and contactless wish; [specialInstructions] only people who can
 * see the address. Times are `HH:mm`.
 */
data class SupportTrainRecipientDetails(
    val householdSize: Int? = null,
    val allergies: List<String> = emptyList(),
    val dietaryStyles: List<String> = emptyList(),
    val dropoffStart: String? = null,
    val dropoffEnd: String? = null,
    val contactlessPreferred: Boolean = false,
    val specialInstructions: String? = null,
)

/**
 * A helper's own signup as they edit it (`PATCH /:id/reservations/:rid`). Every field is sent, the unchanged ones
 * with their current values; [expectedUpdatedAt] is the version the edit started from.
 */
data class SupportTrainSignupEdit(
    val dishTitle: String?,
    val restaurantName: String?,
    val estimatedArrivalAt: String?,
    val privateNoteToOrganizer: String?,
    val noteToRecipient: String?,
    val expectedUpdatedAt: String,
)

/**
 * Wraps `api/activities/support-trains/…` calls in the [NetworkResult]
 * taxonomy. Reads come from [SupportTrainsApi]; the S1 write half
 * (reserve / cancel / reveal / deliver / confirm + organizer management)
 * comes from [SupportTrainActionsApi].
 */
@Singleton
class SupportTrainsRepository
    @Inject
    constructor(
        private val api: SupportTrainsApi,
        private val actionsApi: SupportTrainActionsApi,
        private val store: ScreenStore,
    ) {
        /** My trains and Invitations through the screens' store (fresh for a minute). [force] reads now. */
        suspend fun mineStored(force: Boolean = false): Stored<SupportTrainsListResponse> =
            store.read(StoreKeys.mySupportTrains, force) {
                // A first-page ETag cannot validate changes on the remaining pages.
                when (val result = mineAll()) {
                    is NetworkResult.Success -> NetworkResult.Success(Conditional.Fresh(result.data, etag = null))
                    is NetworkResult.Failure -> result
                }
            }

        /** Nearby trains through the screens' store, searched from the point rounded to about 110 m. */
        suspend fun nearbyStored(
            latitude: Double,
            longitude: Double,
            force: Boolean = false,
        ): Stored<SupportTrainsNearbyResponse> {
            val lat = StoreKeys.roundCoordinate(latitude)
            val lng = StoreKeys.roundCoordinate(longitude)
            return store.read(StoreKeys.nearbySupportTrains(lat, lng), force) { etag ->
                conditionalApiCall { api.nearbyConditional(lat, lng, limit = 40, etag = etag) }.mapFresh(::withRowIds)
            }
        }

        /** The Nearby RPC names each row's id `support_train_id`. */
        private fun withRowIds(response: SupportTrainsNearbyResponse): SupportTrainsNearbyResponse =
            response.copy(
                supportTrains =
                    response.supportTrains.mapNotNull { row ->
                        row.id.ifEmpty { row.supportTrainId.orEmpty() }.takeIf { it.isNotEmpty() }?.let { row.copy(id = it) }
                    },
            )

        /**
         * `GET /api/support-trains/me/support-trains` — list trains
         * I participate in (organizer or helper). Route
         * `backend/routes/supportTrains.js:445`.
         */
        suspend fun mine(
            role: String? = null,
            status: String? = null,
            limit: Int = 20,
            offset: Int = 0,
        ): NetworkResult<SupportTrainsListResponse> =
            safeApiCall {
                api.mine(role = role, status = status, limit = limit, offset = offset)
            }

        /** Read every page before replacing a complete list or searching it. */
        suspend fun mineAll(role: String? = null): NetworkResult<SupportTrainsListResponse> =
            safeApiCall {
                val rows = linkedMapOf<String, SupportTrainListItemDto>()
                var offset = 0
                do {
                    val page = api.mine(role = role, limit = MY_TRAINS_PAGE_SIZE, offset = offset)
                    if (page.offset != null && page.offset != offset) throw JsonDataException("Unexpected train page")
                    page.supportTrains.forEach { row ->
                        if (row.id.isBlank()) throw JsonDataException("Missing train id")
                        if (rows.put(row.id, row) != null) throw JsonDataException("Train list changed during loading")
                    }
                    offset += page.supportTrains.size
                    val hasMore = page.total?.let { offset < it } ?: (page.supportTrains.size == MY_TRAINS_PAGE_SIZE)
                    if (hasMore && page.supportTrains.isEmpty()) throw JsonDataException("Incomplete train list")
                } while (hasMore)
                SupportTrainsListResponse(supportTrains = rows.values.toList(), total = rows.size)
            }

        /**
         * `GET /api/support-trains/nearby` — nearby feed.
         * Route `backend/routes/supportTrains.js:570`.
         */
        suspend fun nearby(
            latitude: Double,
            longitude: Double,
            radiusMeters: Double? = null,
            limit: Int = 40,
        ): NetworkResult<SupportTrainsNearbyResponse> =
            when (
                val result =
                    safeApiCall {
                        api.nearby(latitude = latitude, longitude = longitude, radiusMeters = radiusMeters, limit = limit)
                    }
            ) {
                // The Nearby RPC names each row's id `support_train_id`.
                is NetworkResult.Success ->
                    NetworkResult.Success(
                        result.data.copy(
                            supportTrains =
                                result.data.supportTrains.mapNotNull { row ->
                                    row.id.ifEmpty { row.supportTrainId.orEmpty() }.takeIf { it.isNotEmpty() }
                                        ?.let { row.copy(id = it) }
                                },
                        ),
                    )
                is NetworkResult.Failure -> result
            }

        /**
         * `GET /api/support-trains/:id/reservations` — organizer-only
         * reservations feed. Route
         * `backend/routes/supportTrains.js:3306`.
         */
        suspend fun reservations(supportTrainId: String): NetworkResult<SupportTrainReservationsResponse> =
            safeApiCall { api.reservations(supportTrainId) }

        /**
         * `POST /api/support-trains/` — create draft. Route
         * `backend/routes/supportTrains.js:639`. P2.6.
         */
        suspend fun create(body: CreateSupportTrainBody): NetworkResult<CreateSupportTrainResponse> = safeApiCall { api.create(body) }

        /**
         * `POST /api/support-trains/:id/slots` — append one custom slot.
         * Route `backend/routes/supportTrains.js:921`. P2.6.
         */
        @Suppress("ComplexCondition")
        suspend fun addSlot(
            supportTrainId: String,
            body: AddSupportTrainSlotBody,
        ): NetworkResult<Unit> =
            safeApiCall {
                val saved = api.addSlot(supportTrainId, body)
                if (saved.id.isBlank() || saved.slotDate != body.slotDate ||
                    saved.slotLabel != body.slotLabel || saved.supportMode != body.supportMode ||
                    saved.startTime?.take(CLOCK_TIME_LENGTH) != body.startTime || saved.endTime?.take(CLOCK_TIME_LENGTH) != body.endTime ||
                    saved.capacity != body.capacity
                ) {
                    throw JsonDataException("Date save could not be confirmed.")
                }
                Unit
            }

        /**
         * `POST …/generate-slots` — the whole schedule in one request. Fails unless the server
         * confirms [expectedCount] slots (one fewer when a date had passed where the train is); answers the saved count. Route `backend/routes/supportTrains.js:903`.
         */
        suspend fun generateSlots(
            supportTrainId: String,
            body: GenerateSupportTrainSlotsBody,
            expectedCount: Int,
        ): NetworkResult<Int> =
            safeApiCall {
                val saved = api.generateSlots(supportTrainId, body)
                // The server skips a date that has already passed where the train is, which can be the phone's
                // today when the train's zone is ahead of the phone's: one fewer date is still the schedule.
                if (saved.count == 0 && expectedCount == 1) {
                    // The only date had passed where the train is: say so, not "try again" (retrying can't help).
                    throw JsonDataException(DATES_PASSED_WHERE_TRAIN_IS)
                }
                if (saved.count !in (expectedCount - 1).coerceAtLeast(1)..expectedCount) {
                    throw JsonDataException("Dates save could not be confirmed.")
                }
                saved.count
            }

        /**
         * `POST /api/support-trains/:id/publish` — publish a draft.
         * Route `backend/routes/supportTrains.js:1236`. P2.6.
         */
        suspend fun publish(supportTrainId: String): NetworkResult<Unit> =
            safeApiCall {
                api.publish(supportTrainId).close()
            }

        /**
         * `GET /api/support-trains/:id` — participant-facing detail (A10.9
         * Detail / A13.13 Manage). Route
         * `backend/routes/supportTrains.js:3444`.
         */
        suspend fun detail(supportTrainId: String): NetworkResult<SupportTrainDetailDto> {
            val key = StoreKeys.supportTrain(supportTrainId)
            val remember = store.writer(key)
            val forget = store.remover(key)
            // This mixed response always checks access. Only the allowlisted title/slots survive the visit.
            return safeApiCall { api.detail(supportTrainId) }.also { result ->
                when (result) {
                    is NetworkResult.Success -> remember(result.data.summaryCopy())
                    is NetworkResult.Failure -> if (result.error.refusesStoredCopy) forget()
                }
            }
        }

        /** Safe train/slot summary only, in bounded account-scoped memory and never on disk. */
        fun detailCopy(supportTrainId: String): Stored<SupportTrainDetailDto> = store.peek(StoreKeys.supportTrain(supportTrainId))

        fun detailIsCurrent(supportTrainId: String): Boolean = store.isCurrent(StoreKeys.supportTrain(supportTrainId))

        /**
         * `POST /api/support-trains/:id/updates` — broadcast an update.
         * Route `backend/routes/supportTrains.js:1581`.
         */
        @Suppress("ComplexCondition")
        suspend fun postUpdate(
            supportTrainId: String,
            body: SupportTrainUpdateBody,
        ): NetworkResult<Unit> =
            safeApiCall {
                val saved = api.postUpdate(supportTrainId, body)
                if (saved.id.isBlank() || saved.body != body.body ||
                    (body.pushToPhones != null && saved.pushToPhones != body.pushToPhones)
                ) {
                    throw JsonDataException("Update could not be confirmed.")
                }
                Unit
            }

        /**
         * `POST /api/support-trains/:id/complete` — mark the train
         * completed. Route `backend/routes/supportTrains.js:1508`.
         */
        suspend fun complete(supportTrainId: String): NetworkResult<Unit> =
            safeApiCall {
                val saved = api.complete(supportTrainId)
                if (saved.id != supportTrainId || saved.status != "completed") {
                    throw JsonDataException("Train closure could not be confirmed.")
                }
                Unit
            }

        // ─── S1 · helper reservations ──────────────────────────────────

        /**
         * `POST /:id/slots/:slotId/reserve` — helper claims one open
         * slot. Route `backend/routes/supportTrains.js:2252`.
         */
        suspend fun reserve(
            supportTrainId: String,
            slotId: String,
            body: ReserveSlotBody,
        ): NetworkResult<Unit> = safeApiCall { actionsApi.reserve(supportTrainId, slotId, body).close() }

        /**
         * `POST /:id/reservations/:reservationId/cancel` — helper leaves
         * or organizer reopens. Route
         * `backend/routes/supportTrains.js:2959`.
         */
        suspend fun cancelReservation(
            supportTrainId: String,
            reservationId: String,
            body: CancelReservationBody,
        ): NetworkResult<Unit> = safeApiCall { actionsApi.cancelReservation(supportTrainId, reservationId, body).close() }

        /** One open report for each person; said again, the answer says so. */
        suspend fun report(
            supportTrainId: String,
            reason: String,
            details: String?,
        ): NetworkResult<ReportListingResponse> = safeApiCall { actionsApi.report(supportTrainId, ReportListingBody(reason, details)) }

        /**
         * `POST /:id/reservations/:reservationId/reveal-address` —
         * organizer shares the exact address. Route
         * `backend/routes/supportTrains.js:2757`.
         */
        suspend fun revealAddress(
            supportTrainId: String,
            reservationId: String,
        ): NetworkResult<Unit> = safeApiCall { actionsApi.revealAddress(supportTrainId, reservationId).close() }

        /**
         * `POST /:id/reservations/:reservationId/deliver`. Route
         * `backend/routes/supportTrains.js:3133`.
         */
        suspend fun markDelivered(
            supportTrainId: String,
            reservationId: String,
        ): NetworkResult<Unit> = safeApiCall { actionsApi.markDelivered(supportTrainId, reservationId).close() }

        /**
         * `POST /:id/reservations/:reservationId/confirm`. Route
         * `backend/routes/supportTrains.js:3214`.
         */
        suspend fun confirmDelivery(
            supportTrainId: String,
            reservationId: String,
        ): NetworkResult<Unit> = safeApiCall { actionsApi.confirmDelivery(supportTrainId, reservationId).close() }

        // ─── S1 · organizer management ─────────────────────────────────

        /** `POST /:id/pause`. Route `backend/routes/supportTrains.js:1440`. */
        suspend fun pause(supportTrainId: String): NetworkResult<Unit> = safeApiCall { actionsApi.pause(supportTrainId).close() }

        /** `POST /:id/resume`. Route `backend/routes/supportTrains.js:1473`. */
        suspend fun resume(supportTrainId: String): NetworkResult<Unit> = safeApiCall { actionsApi.resume(supportTrainId).close() }

        /** `POST /:id/unpublish`. Route `backend/routes/supportTrains.js:1387`. */
        suspend fun unpublish(supportTrainId: String): NetworkResult<Unit> = safeApiCall { actionsApi.unpublish(supportTrainId).close() }

        /** `POST /:id/archive`. Route `backend/routes/supportTrains.js:1540`. */
        suspend fun archive(supportTrainId: String): NetworkResult<Unit> = safeApiCall { actionsApi.archive(supportTrainId).close() }

        /**
         * `DELETE /:id`. Route `backend/routes/supportTrains.js:4249`. [draftOnly] keeps a
         * train that is no longer a draft (409 `NOT_A_DRAFT`).
         */
        suspend fun deleteTrain(
            supportTrainId: String,
            draftOnly: Boolean = false,
        ): NetworkResult<Unit> =
            safeApiCall {
                actionsApi.deleteTrain(supportTrainId, draftOnly.takeIf { it }).close()
            }

        /** `GET /:id/organizers`. Route `backend/routes/supportTrains.js:1128`. */
        suspend fun organizers(supportTrainId: String): NetworkResult<SupportTrainOrganizersResponse> =
            safeApiCall { actionsApi.organizers(supportTrainId) }

        /** `POST /:id/organizers`. Route `backend/routes/supportTrains.js:1050`. */
        suspend fun addOrganizer(
            supportTrainId: String,
            body: AddSupportTrainOrganizerBody,
        ): NetworkResult<Unit> = safeApiCall { actionsApi.addOrganizer(supportTrainId, body).close() }

        /**
         * `DELETE /:id/organizers/:userId`. Route
         * `backend/routes/supportTrains.js:1091`.
         */
        suspend fun removeOrganizer(
            supportTrainId: String,
            userId: String,
        ): NetworkResult<Unit> = safeApiCall { actionsApi.removeOrganizer(supportTrainId, userId) }

        /**
         * `PATCH /:id/slots/:slotId` — edit a date, or send
         * `status = "canceled"` to remove it. Route
         * `backend/routes/supportTrains.js:971`.
         */
        @Suppress("ComplexCondition")
        suspend fun updateSlot(
            supportTrainId: String,
            slotId: String,
            body: UpdateSupportTrainSlotBody,
        ): NetworkResult<Unit> =
            safeApiCall {
                val saved = actionsApi.updateSlot(supportTrainId, slotId, body)
                if (saved.id != slotId ||
                    (body.slotDate != null && saved.slotDate != body.slotDate) ||
                    (body.slotLabel != null && saved.slotLabel != body.slotLabel) ||
                    (body.supportMode != null && saved.supportMode != body.supportMode) ||
                    (body.startTime != null && saved.startTime?.take(CLOCK_TIME_LENGTH) != body.startTime) ||
                    (body.endTime != null && saved.endTime?.take(CLOCK_TIME_LENGTH) != body.endTime) ||
                    (body.status != null && saved.status != body.status)
                ) {
                    throw JsonDataException("Date save could not be confirmed.")
                }
                Unit
            }

        /** `POST /:id/nudges/draft`. Route `backend/routes/supportTrains.js:2139`. */
        suspend fun draftNudge(supportTrainId: String): NetworkResult<String> =
            safeApiCall {
                actionsApi.draftNudge(supportTrainId).message.orEmpty()
            }

        /** `POST /:id/nudges/send`. Route `backend/routes/supportTrains.js:2196`. */
        suspend fun sendNudge(
            supportTrainId: String,
            message: String,
        ): NetworkResult<Unit> = safeApiCall { actionsApi.sendNudge(supportTrainId, SupportTrainNudgeBody(message)).close() }

        /** `GET /:id/fund`. Route `backend/routes/supportTrains.js:1938`. */
        suspend fun fund(supportTrainId: String): NetworkResult<SupportTrainFundDto> = safeApiCall { actionsApi.fund(supportTrainId) }

        /**
         * `POST /:id/fund/enable` — `goalCents` is optional and omitted
         * when null. Route `backend/routes/supportTrains.js:1691`.
         */
        suspend fun enableFund(
            supportTrainId: String,
            goalCents: Int?,
        ): NetworkResult<Unit> =
            safeApiCall {
                actionsApi.enableFund(supportTrainId, EnableSupportTrainFundBody(goalCents)).close()
            }

        /** `POST /:id/fund/disable`. Route `backend/routes/supportTrains.js:1754`. */
        suspend fun disableFund(supportTrainId: String): NetworkResult<Unit> =
            safeApiCall {
                actionsApi.disableFund(supportTrainId).close()
            }

        // ─── Address, audience, household, invitations, a helper's own signup ───

        /** `PATCH /:id` — the audience or where help goes. The server's refusal reads as words. */
        suspend fun updateTrain(
            supportTrainId: String,
            body: UpdateSupportTrainBody,
        ): NetworkResult<Unit> = safeApiCall { actionsApi.updateTrain(supportTrainId, body).close() }

        /** `PUT /:id/recipient-profile` — what helpers are told about the household. */
        suspend fun updateRecipientDetails(
            supportTrainId: String,
            details: SupportTrainRecipientDetails,
        ): NetworkResult<Unit> {
            val json =
                JSONObject()
                    .put("household_size", details.householdSize ?: JSONObject.NULL)
                    .put("allergies", JSONArray(details.allergies))
                    .put("dietary_styles", JSONArray(details.dietaryStyles))
                    .put("preferred_dropoff_start_time", details.dropoffStart ?: JSONObject.NULL)
                    .put("preferred_dropoff_end_time", details.dropoffEnd ?: JSONObject.NULL)
                    .put("contactless_preferred", details.contactlessPreferred)
                    .put("special_instructions", details.specialInstructions?.takeIf { it.isNotBlank() } ?: JSONObject.NULL)
            return safeApiCall {
                actionsApi.updateRecipientProfile(supportTrainId, json.toString().toRequestBody(JSON_MEDIA_TYPE)).close()
            }
        }

        /** `POST /:id/invites` — invite one account. */
        suspend fun invite(
            supportTrainId: String,
            userId: String,
        ): NetworkResult<Unit> = safeApiCall { actionsApi.invite(supportTrainId, SupportTrainInviteBody(userId)).close() }

        /** `GET /:id/invites` — who the organizers invited. */
        suspend fun invites(supportTrainId: String): NetworkResult<SupportTrainInvitesResponse> =
            safeApiCall { actionsApi.invites(supportTrainId) }

        /** `PATCH /:id/reservations/:rid` — the helper's edit of their own signup (B1). */
        suspend fun editSignup(
            supportTrainId: String,
            reservationId: String,
            edit: SupportTrainSignupEdit,
        ): NetworkResult<Unit> {
            val json =
                JSONObject()
                    .put("dish_title", edit.dishTitle ?: JSONObject.NULL)
                    .put("restaurant_name", edit.restaurantName ?: JSONObject.NULL)
                    .put("estimated_arrival_at", edit.estimatedArrivalAt ?: JSONObject.NULL)
                    .put("private_note_to_organizer", edit.privateNoteToOrganizer ?: JSONObject.NULL)
                    .put("note_to_recipient", edit.noteToRecipient ?: JSONObject.NULL)
                    .put("expected_updated_at", edit.expectedUpdatedAt)
            return safeApiCall {
                actionsApi.editReservation(supportTrainId, reservationId, json.toString().toRequestBody(JSON_MEDIA_TYPE)).close()
            }
        }
    }

/** [SupportTrainsRepository.generateSlots]'s failure when the train's only date has already passed where it is. */
const val DATES_PASSED_WHERE_TRAIN_IS = "support_train_dates_passed"
