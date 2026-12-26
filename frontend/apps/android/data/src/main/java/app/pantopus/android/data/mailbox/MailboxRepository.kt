package app.pantopus.android.data.mailbox

import app.pantopus.android.data.api.models.mailbox.AckResponse
import app.pantopus.android.data.api.models.mailbox.ArchiveMailRequest
import app.pantopus.android.data.api.models.mailbox.ArchiveMailResponse
import app.pantopus.android.data.api.models.mailbox.EarningsHistoryResponse
import app.pantopus.android.data.api.models.mailbox.EarningsSummaryResponse
import app.pantopus.android.data.api.models.mailbox.MailDetailResponse
import app.pantopus.android.data.api.models.mailbox.MailboxListResponse
import app.pantopus.android.data.api.models.mailbox.MarkMailViewedResponse
import app.pantopus.android.data.api.models.mailbox.RestoreMailResponse
import app.pantopus.android.data.api.models.mailbox.ShreddedMailResponse
import app.pantopus.android.data.api.models.mailbox.v2.CancelVacationRequest
import app.pantopus.android.data.api.models.mailbox.v2.CancelVacationResponse
import app.pantopus.android.data.api.models.mailbox.v2.CommunityRsvpRequest
import app.pantopus.android.data.api.models.mailbox.v2.CommunityRsvpResponse
import app.pantopus.android.data.api.models.mailbox.v2.CreateMapPinRequest
import app.pantopus.android.data.api.models.mailbox.v2.CreateMapPinResponse
import app.pantopus.android.data.api.models.mailbox.v2.DeleteMapPinResponse
import app.pantopus.android.data.api.models.mailbox.v2.DrawerItemsResponse
import app.pantopus.android.data.api.models.mailbox.v2.DrawerListResponse
import app.pantopus.android.data.api.models.mailbox.v2.EarnBalanceResponse
import app.pantopus.android.data.api.models.mailbox.v2.EnclosureLinkResponse
import app.pantopus.android.data.api.models.mailbox.v2.LogEventRequest
import app.pantopus.android.data.api.models.mailbox.v2.LogEventResponse
import app.pantopus.android.data.api.models.mailbox.v2.MailSearchResponse
import app.pantopus.android.data.api.models.mailbox.v2.MailboxItemActionRequest
import app.pantopus.android.data.api.models.mailbox.v2.MailboxItemActionResponse
import app.pantopus.android.data.api.models.mailbox.v2.MailboxV2ItemResponse
import app.pantopus.android.data.api.models.mailbox.v2.MapPinDetailResponse
import app.pantopus.android.data.api.models.mailbox.v2.MapPinsResponse
import app.pantopus.android.data.api.models.mailbox.v2.P3TaskResponse
import app.pantopus.android.data.api.models.mailbox.v2.P3TaskUpdateRequest
import app.pantopus.android.data.api.models.mailbox.v2.P3TasksResponse
import app.pantopus.android.data.api.models.mailbox.v2.PackageDetailResponse
import app.pantopus.android.data.api.models.mailbox.v2.PackageStatusUpdateRequest
import app.pantopus.android.data.api.models.mailbox.v2.PackageStatusUpdateResponse
import app.pantopus.android.data.api.models.mailbox.v2.PendingResponse
import app.pantopus.android.data.api.models.mailbox.v2.ResolveRoutingRequest
import app.pantopus.android.data.api.models.mailbox.v2.ResolveRoutingResponse
import app.pantopus.android.data.api.models.mailbox.v2.RouteMailRequest
import app.pantopus.android.data.api.models.mailbox.v2.RouteMailResponse
import app.pantopus.android.data.api.models.mailbox.v2.StartVacationRequest
import app.pantopus.android.data.api.models.mailbox.v2.StartVacationResponse
import app.pantopus.android.data.api.models.mailbox.v2.TranslateMailRequest
import app.pantopus.android.data.api.models.mailbox.v2.TranslationResult
import app.pantopus.android.data.api.models.mailbox.v2.VacationStatusResponse
import app.pantopus.android.data.api.models.mailbox.v2.unopenedTotal
import app.pantopus.android.data.api.models.mailoffers.LocalOffersShelfDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.MailboxApi
import app.pantopus.android.data.api.services.MailboxV2Api
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import javax.inject.Inject
import javax.inject.Singleton

/** One ask for the Mailbox's top ([MailboxRepository.mailboxTop]); [incoming] also opens the Incoming tab. */
data class MailboxTop(
    val id: Long,
    val incoming: Boolean,
)

/**
 * Thin wrapper around [MailboxApi] + [MailboxV2Api] that returns the typed
 * [NetworkResult] taxonomy.
 */
@Singleton
@Suppress("TooManyFunctions")
class MailboxRepository
    @Inject
    constructor(
        private val mailboxApi: MailboxApi,
        private val v2Api: MailboxV2Api,
    ) {
        /** `GET /api/mailbox`. */
        @Suppress("LongParameterList")
        suspend fun list(
            viewed: Boolean?,
            archived: Boolean,
            starred: Boolean?,
            limit: Int,
            offset: Int,
        ): NetworkResult<MailboxListResponse> =
            safeApiCall {
                mailboxApi.list(
                    viewed = viewed,
                    archived = archived,
                    starred = starred,
                    limit = limit,
                    offset = offset,
                )
            }

        /** `GET /api/mailbox/:id` — V1 detail route used by the new
         *  generic A17.1 detail screen (T6.5b / P20). */
        suspend fun detail(mailId: String): NetworkResult<MailDetailResponse> = safeApiCall { mailboxApi.detail(mailId) }

        /** `PATCH /api/mailbox/:id/view` — opening a letter reads it, as on the web. */
        suspend fun markViewed(mailId: String): NetworkResult<MarkMailViewedResponse> = safeApiCall { mailboxApi.markViewed(mailId) }

        /** `PATCH /api/mailbox/:id/ack` — used by the generic A17.1
         *  detail screen's primary Acknowledge action. */
        suspend fun acknowledge(mailId: String): NetworkResult<AckResponse> = safeApiCall { mailboxApi.acknowledge(mailId) }

        /** `PATCH /api/mailbox/:id/archive` — moves the letter out of Incoming. */
        suspend fun archive(mailId: String): NetworkResult<ArchiveMailResponse> =
            safeApiCall { mailboxApi.archive(mailId, ArchiveMailRequest(archived = true)) }

        /** `GET /api/mailbox/deleted` — what was shredded in the last 30 days and can still be brought back. */
        suspend fun shredded(): NetworkResult<ShreddedMailResponse> = safeApiCall { mailboxApi.shredded() }

        /** `POST /api/mailbox/:id/restore` — puts a deleted or household-dismissed letter back. */
        suspend fun restore(mailId: String): NetworkResult<RestoreMailResponse> = safeApiCall { mailboxApi.restore(mailId) }

        /** The unopened count the latest drawers read returned (null before any), so the Mail badge matches the Mailbox. */
        val unopened: StateFlow<Int?> = unopenedFlow.asStateFlow()

        /** `GET /api/mailbox/v2/drawers`. */
        suspend fun drawers(): NetworkResult<DrawerListResponse> {
            val started = generation
            return safeApiCall { v2Api.drawers() }.also {
                if (it is NetworkResult.Success && started == generation) {
                    unopenedFlow.value = it.data.unopenedTotal()
                    latestDrawersFlow.value = it.data
                }
            }
        }

        /** `GET /api/mailbox/v2/drawer/:drawer?tab=…` — the (drawer, tab)
         *  mail window backing the B.1 Mailbox root. */
        suspend fun drawer(
            drawer: String,
            tab: String,
            limit: Int,
            offset: Int,
        ): NetworkResult<DrawerItemsResponse> {
            val started = generation
            return safeApiCall { v2Api.drawer(drawer = drawer, tab = tab, limit = limit, offset = offset) }.also {
                // Wave E: the Home drawer's first Incoming page carries the "Local Offers" shelf (absent while its switch is off).
                val homeIncomingStart = drawer == HOME_DRAWER && tab == INCOMING_TAB && offset == 0
                if (homeIncomingStart && it is NetworkResult.Success && started == generation) {
                    localOffersShelfFlow.value = it.data.localOffersShelf
                }
            }
        }

        /**
         * The Home drawer's "Local Offers" shelf as last read (Wave E); null while `business_mail_campaigns` is off, the
         * household turned offers off, or there is nothing on it. Never counted in the Mail badge.
         */
        val localOffersShelf: StateFlow<LocalOffersShelfDto?> = localOffersShelfFlow.asStateFlow()

        /** Reads the shelf again by itself (a piece was opened, clipped or taken off): one row of the Home drawer. */
        suspend fun refreshLocalOffersShelf() {
            drawer(HOME_DRAWER, INCOMING_TAB, limit = 1, offset = 0)
        }

        /** [drawer]'s Vault tab narrowed to one folder ([folderId]; null lists everything filed in the drawer). */
        suspend fun drawer(
            drawer: String,
            tab: String,
            limit: Int,
            offset: Int,
            folderId: String?,
        ): NetworkResult<DrawerItemsResponse> =
            safeApiCall { v2Api.drawer(drawer = drawer, tab = tab, limit = limit, offset = offset, folderId = folderId) }

        /**
         * `GET /api/mailbox/v2/search?q=` — searched on the server, over all the mail the person can read; [vaultOnly]
         * keeps it to what's filed or archived.
         */
        suspend fun search(
            query: String,
            limit: Int,
            offset: Int,
            vaultOnly: Boolean = false,
        ): NetworkResult<MailSearchResponse> =
            safeApiCall {
                v2Api.search(query = query, limit = limit, offset = offset, scope = if (vaultOnly) "vault" else null)
            }

        /** `GET /api/mailbox/v2/item/:id`. */
        suspend fun item(mailId: String): NetworkResult<MailboxV2ItemResponse> = safeApiCall { v2Api.item(mailId) }

        /** `GET /api/mailbox/v2/package/:mailId`. */
        suspend fun packageDetail(mailId: String): NetworkResult<PackageDetailResponse> = safeApiCall { v2Api.packageDetail(mailId) }

        /** `POST /api/mailbox/v2/item/:id/action`; [folderId] picks the Vault folder for `file` and `done`. */
        suspend fun itemAction(
            mailId: String,
            action: String,
            folderId: String? = null,
        ): NetworkResult<MailboxItemActionResponse> = safeApiCall { v2Api.itemAction(mailId, MailboxItemActionRequest(action, folderId)) }

        /** `GET /api/mailbox/:id/enclosures/:enclosureId` — a fresh five-minute link to one enclosure. */
        suspend fun enclosureLink(
            mailId: String,
            enclosureId: String,
        ): NetworkResult<EnclosureLinkResponse> = safeApiCall { mailboxApi.enclosureLink(mailId, enclosureId) }

        /** `PATCH /api/mailbox/v2/package/:mailId/status`. */
        suspend fun packageStatusUpdate(
            mailId: String,
            status: String,
        ): NetworkResult<PackageStatusUpdateResponse> =
            safeApiCall { v2Api.packageStatusUpdate(mailId, PackageStatusUpdateRequest(status = status)) }

        /** `POST /api/mailbox/v2/resolve`. */
        suspend fun resolve(request: ResolveRoutingRequest): NetworkResult<ResolveRoutingResponse> = safeApiCall { v2Api.resolve(request) }

        /** `POST /api/mailbox/v2/community/rsvp` — T6.5d community RSVP. */
        suspend fun communityRsvp(communityItemId: String): NetworkResult<CommunityRsvpResponse> =
            safeApiCall { v2Api.communityRsvp(CommunityRsvpRequest(communityItemId = communityItemId)) }

        /** `POST /api/mailbox/v2/p3/translate` — B2.3 (A17.13) translate /
         *  confirm-translation write for the Translation screen. */
        suspend fun translate(
            mailId: String,
            targetLang: String = "en",
        ): NetworkResult<TranslationResult> =
            safeApiCall { v2Api.translate(TranslateMailRequest(mailId = mailId, targetLang = targetLang)) }

        /** `GET /api/mailbox/v2/pending` — A11 mail-day triage list. */
        suspend fun pending(): NetworkResult<PendingResponse> = safeApiCall { v2Api.pending() }

        /** `POST /api/mailbox/v2/route` — ingest/route a new mail item. */
        suspend fun route(mailId: String): NetworkResult<RouteMailResponse> = safeApiCall { v2Api.route(RouteMailRequest(mailId = mailId)) }

        /** `POST /api/mailbox/v2/event` — client-side telemetry (e.g. mail-day finished). */
        suspend fun logEvent(
            eventType: String,
            mailId: String? = null,
            metadata: Map<String, String>? = null,
        ): NetworkResult<LogEventResponse> =
            safeApiCall { v2Api.logEvent(LogEventRequest(eventType = eventType, mailId = mailId, metadata = metadata)) }

        /** `GET /api/mailbox/v2/p3/tasks` — mail-linked tasks (active / completed). */
        suspend fun p3Tasks(homeId: String? = null): NetworkResult<P3TasksResponse> = safeApiCall { v2Api.p3Tasks(homeId) }

        /** `GET /api/mailbox/earnings/summary` — Earn dashboard balance. */
        suspend fun earningsSummary(): NetworkResult<EarningsSummaryResponse> = safeApiCall { mailboxApi.earningsSummary() }

        /** `GET /api/mailbox/earnings/history` — Earn dashboard recent earnings. */
        suspend fun earningsHistory(
            limit: Int = 50,
            offset: Int = 0,
        ): NetworkResult<EarningsHistoryResponse> = safeApiCall { mailboxApi.earningsHistory(limit, offset) }

        /** `PATCH /api/mailbox/v2/p3/tasks/:id` — partial task update. */
        suspend fun updateP3Task(
            taskId: String,
            request: P3TaskUpdateRequest,
        ): NetworkResult<P3TaskResponse> = safeApiCall { v2Api.updateP3Task(taskId, request) }

        /** `GET /api/mailbox/v2/earn/balance` — cleared / pending payout sums. */
        suspend fun earnBalance(): NetworkResult<EarnBalanceResponse> = safeApiCall { v2Api.earnBalance() }

        /** `GET /api/mailbox/v2/p3/vacation/status` — A14.8 active / upcoming hold. */
        suspend fun vacationStatus(): NetworkResult<VacationStatusResponse> = safeApiCall { v2Api.vacationStatus() }

        /** `POST /api/mailbox/v2/p3/vacation/start` — A14.8 schedule a hold. */
        suspend fun startVacation(request: StartVacationRequest): NetworkResult<StartVacationResponse> =
            safeApiCall { v2Api.startVacation(request) }

        /** `POST /api/mailbox/v2/p3/vacation/cancel` — A14.8 end the active hold. */
        suspend fun cancelVacation(holdId: String): NetworkResult<CancelVacationResponse> =
            safeApiCall { v2Api.cancelVacation(CancelVacationRequest(holdId = holdId)) }

        /** `GET /api/mailbox/v2/p3/map/pins` — A11.4 `HomeMapPin` rows. */
        suspend fun mapPins(
            homeId: String? = null,
            type: String? = null,
        ): NetworkResult<MapPinsResponse> = safeApiCall { v2Api.mapPins(homeId = homeId, type = type) }

        /** `GET /api/mailbox/v2/p3/map/pin/:id` — A11.4 pin detail. */
        suspend fun mapPin(id: String): NetworkResult<MapPinDetailResponse> = safeApiCall { v2Api.mapPin(id) }

        /** `POST /api/mailbox/v2/p3/map/pin` — A11.4 create a pin. */
        suspend fun createMapPin(request: CreateMapPinRequest): NetworkResult<CreateMapPinResponse> =
            safeApiCall { v2Api.createMapPin(request) }

        /** `DELETE /api/mailbox/v2/p3/map/pin/:id` — A11.4 delete a pin. */
        suspend fun deleteMapPin(id: String): NetworkResult<DeleteMapPinResponse> = safeApiCall { v2Api.deleteMapPin(id) }

        companion object {
            private const val HOME_DRAWER = "home"
            private const val INCOMING_TAB = "incoming"

            private val mailLeftListFlow = MutableSharedFlow<String>(extraBufferCapacity = 8)

            /**
             * Ids of letters a confirmed action moved out of their Mailbox tab:
             * Dismiss shreds one, File and Save to vault file one, Archive
             * archives one. An open Mailbox list drops the row instead of
             * showing it until a reload.
             */
            val mailLeftList: SharedFlow<String> = mailLeftListFlow.asSharedFlow()

            fun announceMailLeftList(mailId: String) {
                mailLeftListFlow.tryEmit(mailId)
            }

            private val mailViewedFlow = MutableSharedFlow<String>(extraBufferCapacity = 8)

            /** Ids of letters that opening just marked read; an open list clears their unread state. */
            val mailViewed: SharedFlow<String> = mailViewedFlow.asSharedFlow()

            fun announceMailViewed(mailId: String) {
                mailViewedFlow.tryEmit(mailId)
            }

            private val mailArrivedFlow = MutableSharedFlow<Unit>(extraBufferCapacity = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)

            /** A mail push came in: the Mail tab's badge reads its count again. */
            val mailArrived: SharedFlow<Unit> = mailArrivedFlow.asSharedFlow()

            fun announceMailArrived() {
                mailArrivedFlow.tryEmit(Unit)
            }

            private val mailChangedFlow = MutableSharedFlow<String>(extraBufferCapacity = 8)

            /** Ids of letters an action changed in place (put on the counter, brought back): open lists read again. */
            val mailChanged: SharedFlow<String> = mailChangedFlow.asSharedFlow()

            fun announceMailChanged(mailId: String) {
                mailChangedFlow.tryEmit(mailId)
            }

            private val mailboxTopFlow = MutableStateFlow(MailboxTop(0, incoming = false))

            /**
             * Asks the Mailbox to show its top: "Your mail is here" (with Incoming), or a re-tap of the Mail tab. A
             * counter, not an event, so a Mailbox restored after the ask (another tab was showing) still goes up.
             */
            val mailboxTop: StateFlow<MailboxTop> = mailboxTopFlow.asStateFlow()

            fun announceMailboxTop(incoming: Boolean) {
                mailboxTopFlow.value = MailboxTop(mailboxTopFlow.value.id + 1, incoming)
            }

            private val homeMailAskedFlow = MutableStateFlow(false)

            /** A link asked for the Home drawer; true until the Mailbox has shown it. */
            val homeMailAsked: StateFlow<Boolean> = homeMailAskedFlow.asStateFlow()

            fun askForHomeMail(asked: Boolean) {
                homeMailAskedFlow.value = asked
            }

            private val latestDrawersFlow = MutableStateFlow<DrawerListResponse?>(null)

            /**
             * The latest drawers answer (the person's Homes, the delivery's zone), so a letter page draws addresses
             * without asking again. Cleared at sign-out ([forgetAccount]).
             */
            val latestDrawers: StateFlow<DrawerListResponse?> = latestDrawersFlow.asStateFlow()

            private val unopenedFlow = MutableStateFlow<Int?>(null)

            private val localOffersShelfFlow = MutableStateFlow<LocalOffersShelfDto?>(null)

            /** Counts sign-outs: a read that began before one is never kept after it. */
            @Volatile
            private var generation = 0L

            /** Sign-out: nothing of this account's mailbox stays for the next one, and a read still on its way is dropped. */
            fun forgetAccount() {
                generation++
                latestDrawersFlow.value = null
                unopenedFlow.value = null
                localOffersShelfFlow.value = null
            }
        }
    }
