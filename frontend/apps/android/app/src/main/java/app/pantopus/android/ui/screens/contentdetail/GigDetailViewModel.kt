@file:Suppress("ComplexCondition", "LongMethod", "LongParameterList", "MagicNumber", "PackageNaming", "ReturnCount", "TooManyFunctions")

package app.pantopus.android.ui.screens.contentdetail

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.core.notifications.GigActiveNotification
import app.pantopus.android.core.notifications.GigActiveNotifier
import app.pantopus.android.core.notifications.taskLine
import app.pantopus.android.data.api.models.gigs.CancellationPreviewResponse
import app.pantopus.android.data.api.models.gigs.GigActiveStatusResponse
import app.pantopus.android.data.api.models.gigs.GigBidDto
import app.pantopus.android.data.api.models.gigs.GigChangeOrderDto
import app.pantopus.android.data.api.models.gigs.GigChangeOrderMutationResponse
import app.pantopus.android.data.api.models.gigs.GigChangeOrderType
import app.pantopus.android.data.api.models.gigs.GigDto
import app.pantopus.android.data.api.models.gigs.GigFulfillmentStatus
import app.pantopus.android.data.api.models.gigs.GigMyBidResponse
import app.pantopus.android.data.api.models.gigs.GigPaymentResponse
import app.pantopus.android.data.api.models.gigs.GigPriceStyle
import app.pantopus.android.data.api.models.gigs.GigQuestionDto
import app.pantopus.android.data.api.models.gigs.GigReportReason
import app.pantopus.android.data.api.models.gigs.PlaceBidBody
import app.pantopus.android.data.api.models.gigs.StartGigBody
import app.pantopus.android.data.api.models.gigs.ViewerBidStatus
import app.pantopus.android.data.api.models.gigs.WorkerAckAssignment
import app.pantopus.android.data.api.models.gigs.WorkerCompletionReceipt
import app.pantopus.android.data.api.models.offers.BidDto
import app.pantopus.android.data.api.models.offers.UpdateBidBody
import app.pantopus.android.data.api.models.payments.TipValidation
import app.pantopus.android.data.api.models.reviews.CreateReviewBody
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.displayMessage
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.businesses.BusinessTeamRepository
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.files.FilesRepository
import app.pantopus.android.data.gigs.GigOwnerActionsRepository
import app.pantopus.android.data.gigs.GigStopValidation
import app.pantopus.android.data.gigs.GigViewerBidRepository
import app.pantopus.android.data.gigs.GigsRepository
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.data.offers.OffersRepository
import app.pantopus.android.data.payments.PaymentsRepository
import app.pantopus.android.data.realtime.GigRooms
import app.pantopus.android.data.realtime.SocketManager
import app.pantopus.android.data.reviews.ReviewsRepository
import app.pantopus.android.ui.screens.gigs.GigsCategory
import app.pantopus.android.ui.screens.gigs.authorization.GigAssignedAuthorizationCoordinator
import app.pantopus.android.ui.screens.gigs.checkout.GigBidCheckoutCoordinator
import app.pantopus.android.ui.screens.gigs.checkout.GigCheckoutIdentity
import app.pantopus.android.ui.screens.gigs.checkout.GigPaymentIdentitySource
import app.pantopus.android.ui.screens.gigs.gigMoney
import app.pantopus.android.ui.screens.gigs.isOpenToOffers
import app.pantopus.android.ui.screens.gigs.offerCount
import app.pantopus.android.ui.screens.gigs.offerWord
import app.pantopus.android.ui.screens.gigs.openToLabel
import app.pantopus.android.ui.screens.gigs.refunds.GigRefundCoordinator
import app.pantopus.android.ui.screens.gigs.refunds.GigRefundFactory
import app.pantopus.android.ui.screens.marketplace.ListingGradient
import app.pantopus.android.ui.screens.saved.SavedDoor
import app.pantopus.android.ui.screens.settings.payments.CheckoutOutcome
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import javax.inject.Inject

/**
 * Phase 5 — projection of the active-task panel (assigned → confirmed).
 * Derived once per fetch in [GigDetailViewModel.applyLoaded].
 */
data class GigActiveTaskUi(
    /** 0 Assigned · 1 In progress · 2 Marked done · 3 Confirmed. */
    val phaseIndex: Int,
    val viewerIsOwner: Boolean,
    val viewerIsWorker: Boolean,
    /** Worker on an `assigned` task that hasn't acknowledged yet. */
    val showWorkerAck: Boolean,
    /** Worker already acknowledged starting ("On my way" chip). */
    val acked: Boolean,
    /** Worker on an `assigned` task — "Start task" (`/start`). */
    val showStartTask: Boolean,
    /** Worker on an in-progress task — existing Mark delivered sheet. */
    val showMarkDelivered: Boolean,
    /** Owner once the worker marked done — "Confirm completion". */
    val showConfirmCompletion: Boolean,
    /** No-show affordance (either party), gated by `GET /no-show-check`. */
    val showNoShow: Boolean,
    /** Phase 5b — worker on an `assigned` task may flag `running_late`. */
    val showRunningLate: Boolean = false,
    /** Phase 5b — worker flagged `running_late`; both roles see the badge. */
    val runningLate: Boolean = false,
    /** Phase 5b — ETA minutes accompanying `running_late`, when given. */
    val lateEtaMinutes: Int? = null,
    /**
     * Assigned worker, before work starts — "Can't make it" self-release
     * (`POST /worker-release`, `backend/routes/gigs.js:5954`).
     */
    val showCantMakeIt: Boolean = false,
    /** Need now, before the start: whether the money is held for the helper yet ([needNowLine]). */
    val needNowLine: String? = null,
)

/** What the owner confirms: the worker's name and, on a paid task, the held amount confirming releases. */
data class CompletionConfirmation(
    val workerName: String,
    val amountCents: Int?,
    val actor: String,
    val session: String,
    val review: String,
)

/** What the helper reads about the money for their task: what they get, and whether it is held. */
data class GigHelperMoney(val payoutCents: Int?, val holdNote: String?)

@HiltViewModel
@Suppress("LargeClass")
class GigDetailViewModel
    @Inject
    constructor(
        private val repo: GigsRepository,
        // RN→native parity: Q&A upvote / pin / delete + the poster's
        // "Remind worker" nudge live on their own thin repository.
        private val extrasRepo: app.pantopus.android.data.gigs.GigExtrasRepository,
        // Bidder side — `GET /api/gigs/:id/my-bid`; the update / withdraw
        // half reuses OffersRepository rather than duplicating the routes.
        private val viewerBidRepo: GigViewerBidRepository,
        // RN→native parity: withdraw-counter, close-open-task, and the
        // urgent live fulfillment stepper.
        private val ownerActionsRepo: GigOwnerActionsRepository,
        private val offersRepo: OffersRepository,
        private val authRepo: AuthRepository,
        private val filesRepo: FilesRepository,
        private val paymentsRepo: PaymentsRepository,
        private val reviewsRepo: ReviewsRepository,
        private val socket: SocketManager,
        private val activeNotifier: GigActiveNotifier,
        // RN→native parity: the v2 scored-offers list and the public
        // "share live status" link.
        private val gigsV2Repo: app.pantopus.android.data.gigs.GigsV2Repository,
        savedStateHandle: SavedStateHandle,
        private val checkoutIdentities: GigPaymentIdentitySource,
        refundFactory: GigRefundFactory,
        authorizationFactory: app.pantopus.android.ui.screens.gigs.authorization.GigAssignedAuthorizationFactory,
        stopFactory: app.pantopus.android.ui.screens.gigs.stop.GigStopFactory,
        private val tipStore: app.pantopus.android.data.payments.PendingGigTipStore,
        // Launch cut #4 (Open Gigs): `GET /api/businesses/:id/me` for a business's own task.
        private val businessTeamRepo: BusinessTeamRepository,
        // Compare bids follows the same task: its room is left with the last page. Hilt always gives it.
        private val rooms: GigRooms? = null,
    ) : ViewModel() {
        companion object {
            const val GIG_ID_KEY = "gigId"

            /**
             * Page size for the `GET /api/gigs/my-bids` fallback that
             * enriches a countered bid with its counter columns. Mirrors
             * RN's `getMyBids({ limit: 200 })` (`BidPanel.tsx:111`).
             */
            private const val MY_BIDS_LOOKUP_LIMIT = 200

            /**
             * Server-side cooldown between two "Remind worker" nudges
             * (`GIG_START_REMINDER_COOLDOWN_MS`, `backend/routes/gigs.js:48`).
             */
            const val WORKER_REMINDER_COOLDOWN_MS: Long = 15L * 60L * 1000L

            /** `"12m"` / `"1h 5m"` / `"2h"` — `null` once the window passed. */
            fun cooldownRemaining(
                endsAtMillis: Long,
                nowMillis: Long,
            ): String? {
                val remaining = endsAtMillis - nowMillis
                if (remaining <= 0L) return null
                val totalMinutes = ((remaining + 59_999L) / 60_000L).toInt()
                if (totalMinutes < 60) return "${totalMinutes}m"
                val hours = totalMinutes / 60
                val minutes = totalMinutes % 60
                return if (minutes > 0) "${hours}h ${minutes}m" else "${hours}h"
            }

            /** ISO-8601 → epoch millis; `null` when absent or unparseable. */
            fun parseEpochMillis(iso: String?): Long? {
                if (iso.isNullOrEmpty()) return null
                return runCatching { Instant.parse(iso).toEpochMilli() }.getOrNull()
            }

            /**
             * Pull `next_allowed_at` out of the rate-limit body a 429 carries
             * (`backend/routes/gigs.js:5781`).
             */
            fun nextAllowedAt(error: app.pantopus.android.data.api.net.NetworkError): Long? {
                val body = (error as? app.pantopus.android.data.api.net.NetworkError.ClientError)?.body ?: return null
                return runCatching {
                    JSONObject(body).optString("next_allowed_at").takeIf { it.isNotBlank() }
                }.getOrNull()?.let { parseEpochMillis(it) }
            }

            /**
             * Worker self-completion gate: the signed-in viewer is the
             * assigned worker (`accepted_by`) and the task is `in_progress`
             * (mirrors the backend `mark-completed` precondition + MyBids'
             * "Mark complete" gate).
             */
            fun viewerCanMarkDelivered(
                gig: GigDto,
                currentUserId: String?,
            ): Boolean {
                if (currentUserId.isNullOrEmpty()) return false
                if (gig.acceptedBy != currentUserId) return false
                return gig.status?.lowercase() == "in_progress"
            }

            /**
             * Tip gate (Block 3D): the poster, on a completed + owner-confirmed
             * gig with an assigned worker. Mirrors the `/tip` preconditions.
             */
            fun viewerCanTip(
                gig: GigDto,
                currentUserId: String?,
            ): Boolean {
                if (currentUserId.isNullOrEmpty() || gig.userId != currentUserId) return false
                if (gig.acceptedBy.isNullOrEmpty()) return false
                if (gig.status?.lowercase() != "completed") return false
                return !gig.ownerConfirmedAt.isNullOrEmpty()
            }

            /**
             * Need now gate: mirrors `POST /instant-accept` preconditions —
             * still `open`, and viewer ≠ owner. A reply without `price_style`
             * (an older server) goes by its `engagement_mode`.
             */
            fun viewerCanInstantAccept(
                gig: GigDto,
                currentUserId: String?,
            ): Boolean {
                if (currentUserId.isNullOrEmpty()) return false
                if (gig.userId == currentUserId) return false
                val needNow = gig.priceStyle?.let { it == GigPriceStyle.NEED_NOW } ?: (gig.engagementMode == "instant_accept")
                return needNow && gig.status?.lowercase() == "open"
            }

            /**
             * Phase strip index for the active-task panel:
             * 0 Assigned · 1 In progress · 2 Marked done (worker completed,
             * owner hasn't confirmed) · 3 Confirmed. `null` when the gig is
             * outside the assigned → confirmed lifecycle.
             */
            fun activePhaseIndex(gig: GigDto): Int? =
                when (gig.status?.lowercase()) {
                    "assigned" -> 0
                    "in_progress" -> 1
                    "completed" -> if (gig.ownerConfirmedAt.isNullOrEmpty()) 2 else 3
                    else -> null
                }

            /**
             * Owner confirm gate: `POST /complete` is for the poster once the
             * worker marked done (`completed` + no `owner_confirmed_at`).
             */
            fun ownerCanConfirmCompletion(
                gig: GigDto,
                currentUserId: String?,
            ): Boolean {
                if (currentUserId.isNullOrEmpty() || gig.userId != currentUserId) return false
                if (gig.status?.lowercase() != "completed") return false
                return gig.ownerConfirmedAt.isNullOrEmpty()
            }

            /**
             * "Can't make it" gate — the assigned worker releases themselves
             * before work starts. Mirrors `POST /worker-release`'s
             * preconditions exactly (`backend/routes/gigs.js:5972-5984`):
             * caller is `accepted_by`, `status == "assigned"`, `started_at`
             * still null.
             */
            fun workerCanRelease(
                gig: GigDto,
                currentUserId: String?,
            ): Boolean {
                if (currentUserId.isNullOrEmpty() || gig.acceptedBy != currentUserId) return false
                if (gig.status?.lowercase() != "assigned") return false
                return gig.startedAt.isNullOrEmpty()
            }

            /**
             * "Replace worker" gate — the poster swaps the assigned worker
             * out before work starts. Mirrors `POST /reopen-bidding`'s
             * preconditions (`backend/routes/gigs.js:4900-4914`): owner-only,
             * `status == "assigned"`, `started_at` still null. Unlike Cancel
             * task this costs no cancellation fee.
             */
            fun ownerCanReplaceWorker(
                gig: GigDto,
                currentUserId: String?,
            ): Boolean {
                if (currentUserId.isNullOrEmpty() || gig.userId != currentUserId) return false
                if (gig.status?.lowercase() != "assigned") return false
                return gig.startedAt.isNullOrEmpty()
            }

            /** Either participant on a completed gig may leave one review. */
            fun viewerCanReview(
                gig: GigDto,
                currentUserId: String?,
            ): Boolean {
                if (currentUserId.isNullOrEmpty()) return false
                if (gig.status?.lowercase() != "completed") return false
                return gig.userId == currentUserId || gig.acceptedBy == currentUserId
            }

            /** Shared web link for the Android share sheet (work item 6). */
            fun shareUrl(gigId: String): String = "https://pantopus.com/gigs/$gigId"

            /**
             * Phase 6b — phase line for the ongoing active-task
             * notification. Non-null while the task is live for a
             * participant (assigned / in progress / marked done awaiting
             * the owner); null once resolved (confirmed complete,
             * cancelled) or outside the active lifecycle.
             */
            fun activeNotificationLine(gig: GigDto): String? {
                val phase =
                    when (gig.status?.lowercase()) {
                        "assigned" ->
                            when (gig.workerAckStatus) {
                                "starting_now" -> "onMyWay"
                                "running_late" -> "runningLate"
                                else -> "assigned"
                            }
                        "in_progress" -> "inProgress"
                        "completed" -> if (gig.ownerConfirmedAt.isNullOrEmpty()) "markedDone" else "confirmed"
                        else -> return null
                    }
                return taskLine(phase, gig.workerAckEtaMinutes)
            }

            /**
             * Engagement modes whose owner surface RN drives from the v2
             * scored-offers endpoint rather than the plain bids list
             * (`gig-v2/[id].tsx:105`).
             */
            internal val SCORED_OFFER_MODES = listOf("curated_offers", "quotes")

            /** True when this gig's owner surface should ask for ranked offers. */
            internal fun usesScoredOffers(gig: GigDto): Boolean = gig.engagementMode?.lowercase() in SCORED_OFFER_MODES

            /** While an agreed new price waits for the first amount to be let go (202 `HOLD_RELEASING`): how often, and how many times. */
            private const val RELEASE_ASKS = 10
            private const val RELEASE_WAIT_MS = 2_000L

            /** Refusals that send a helper to add a bank account first. Whom Stripe has refused reads the server's sentence (`payout_refused`). */
            private val PAYOUTS_FIRST = setOf("payout_onboarding_required", "payout_required")

            /** The helper said they are coming (`worker_ack_status`). */
            private val ON_THE_WAY = listOf("starting_now", "running_late")

            /** Room events emitted by `emitGigUpdate` (`backend/routes/gigs.js:413`). */
            internal val GIG_ROOM_EVENTS =
                listOf(
                    "gig:bid-update",
                    "gig:bid-accepted",
                    "gig:status-change",
                    "gig:worker-ack",
                    "gig:completion-update",
                    "gig:payment-update",
                    "gig:qa-update",
                    // P6b — `POST /reschedule` fires `gig:rescheduled`
                    // (`backend/routes/gigs.js:6465`).
                    "gig:rescheduled",
                    // Urgent live fulfillment — `POST /:gigId/status` emits
                    // this into the same room (`backend/routes/gigs.js:8770`);
                    // the refetch pulls the new rung through refreshFulfillment.
                    "gig_status_update",
                )
        }

        private val gigId: String = savedStateHandle.get<String>(GIG_ID_KEY) ?: ""

        private val _state = MutableStateFlow<ContentDetailUiState>(ContentDetailUiState.Loading)
        val state: StateFlow<ContentDetailUiState> = _state.asStateFlow()

        private val _openChatEvents = MutableSharedFlow<GigOpenChatEvent>(extraBufferCapacity = 1)
        val openChatEvents: SharedFlow<GigOpenChatEvent> = _openChatEvents.asSharedFlow()

        // A new sign-in as the same person must also discard a draft. Keep the
        // session marker inside this flow and expose only an opaque UI key.
        internal val visitDraftSession: StateFlow<Any?> by lazy {
            checkoutIdentities.changes
                .map { checkoutIdentities.scopeMarker() }
                .distinctUntilChanged()
                .map { Any() }
                .stateIn(viewModelScope, SharingStarted.Eagerly, null)
        }

        private val _gig = MutableStateFlow<GigDto?>(null)

        /** The task as it was last read: a panel that reads it here is drawn again when only its words changed. */
        val gig: StateFlow<GigDto?> = _gig.asStateFlow()
        private var rawGig: GigDto?
            get() = _gig.value
            set(value) {
                _gig.value = value
            }
        private var canMarkDelivered = false
        private var canTip = false
        private var viewerIsOwner = false

        /** P1.C — bookmark state for the top-bar toggle (`viewer_has_saved`). */
        private val _saved = MutableStateFlow(false)
        val saved: StateFlow<Boolean> = _saved.asStateFlow()

        /** P1.C — true while a save/unsave call is in flight (re-entrancy guard). */
        private var saveInFlight = false

        // MARK: - Phase 5 lifecycle state

        /** One-shot lifecycle effects: PaymentSheet presentation + toasts. */
        private val _lifecycleEvents = MutableSharedFlow<GigLifecycleEvent>(extraBufferCapacity = 8)
        val lifecycleEvents: SharedFlow<GigLifecycleEvent> = _lifecycleEvents.asSharedFlow()

        /** Raw bids for the owner panel (owner-only endpoint; empty otherwise). */
        private val _bids = MutableStateFlow<List<GigBidDto>>(emptyList())
        val bids: StateFlow<List<GigBidDto>> = _bids.asStateFlow()
        private val _bidsReadError = MutableStateFlow<String?>(null)
        val bidsReadError: StateFlow<String?> = _bidsReadError.asStateFlow()
        private val _bidsRefreshing = MutableStateFlow(false)
        val bidsRefreshing: StateFlow<Boolean> = _bidsRefreshing.asStateFlow()

        /** Retry this view model's fixed gig scope without discarding its loaded rows. */
        fun retryOwnerBids() = silentRefetch()

        /**
         * Ranking metadata keyed by bid id, populated only when the owner's
         * bids came from the v2 scored-offers endpoint
         * (`GET /api/v2/gigs/:gigId/offers`). Empty on the `/bids` fallback.
         */
        private val _offerRankings = MutableStateFlow<Map<String, GigOfferRanking>>(emptyMap())
        val offerRankings: StateFlow<Map<String, GigOfferRanking>> = _offerRankings.asStateFlow()

        /** True while `POST /share-status` is in flight — debounces taps. */
        private val _sharingLiveStatus = MutableStateFlow(false)
        val sharingLiveStatus: StateFlow<Boolean> = _sharingLiveStatus.asStateFlow()

        /** Minted live-status links; the screen copies them to the clipboard. */
        private val _liveStatusEvents = MutableSharedFlow<GigLiveStatusEvent>(extraBufferCapacity = 4)
        val liveStatusEvents: SharedFlow<GigLiveStatusEvent> = _liveStatusEvents.asSharedFlow()

        /** Bid id whose accept/counter/reject call is in flight. */
        private val _bidActionInFlight = MutableStateFlow<String?>(null)
        val bidActionInFlight: StateFlow<String?> = _bidActionInFlight.asStateFlow()

        // MARK: - Viewer's own bid (bidder side)

        /**
         * The signed-in viewer's own bid on this gig, from
         * `GET /api/gigs/:id/my-bid`. Null for the poster, for signed-out
         * viewers, and for anyone who has not bid.
         */
        private val _viewerBid = MutableStateFlow<BidDto?>(null)
        val viewerBid: StateFlow<BidDto?> = _viewerBid.asStateFlow()

        /** True while an update / withdraw / counter response is in flight. */
        private val _viewerBidActionInFlight = MutableStateFlow(false)
        val viewerBidActionInFlight: StateFlow<Boolean> = _viewerBidActionInFlight.asStateFlow()

        private var viewerIsWorker = false

        /** Launch cut #4 (Open Gigs): the viewer may act for the business that posted the task. */
        private var viewerActsForBusiness = false

        /** True while `POST /instant-accept` is in flight. */
        private val _instantAcceptInFlight = MutableStateFlow(false)
        val instantAcceptInFlight: StateFlow<Boolean> = _instantAcceptInFlight.asStateFlow()

        /** Active-task panel projection; null outside assigned → confirmed. */
        private val _activeTask = MutableStateFlow<GigActiveTaskUi?>(null)
        val activeTask: StateFlow<GigActiveTaskUi?> = _activeTask.asStateFlow()

        /** Review affordance on a completed gig. */
        private val _reviewState = MutableStateFlow<GigReviewState>(GigReviewState.Hidden)
        val reviewState: StateFlow<GigReviewState> = _reviewState.asStateFlow()

        /** Owner cancel sheet — fee preview from `GET /cancellation-preview`. */
        private val _cancelPreview = MutableStateFlow<CancellationPreviewResponse?>(null)
        val cancelPreview: StateFlow<CancellationPreviewResponse?> = _cancelPreview.asStateFlow()

        private val _cancelPreviewLoading = MutableStateFlow(false)
        val cancelPreviewLoading: StateFlow<Boolean> = _cancelPreviewLoading.asStateFlow()

        // MARK: - Phase 5b lifecycle-completer state

        /** Payment card (owner, assigned+) from `GET /payment`; null hides it. */
        private val _payment = MutableStateFlow<GigPaymentResponse?>(null)
        val payment: StateFlow<GigPaymentResponse?> = _payment.asStateFlow()

        /** What the helper reads about the same money: what they get, and whether it is held. */
        private val _helperMoney = MutableStateFlow<GigHelperMoney?>(null)
        val helperMoney: StateFlow<GigHelperMoney?> = _helperMoney.asStateFlow()

        /** What a no-show report leads to in this case (`consequences`). */
        private val _noShowConsequences = MutableStateFlow<List<String>>(emptyList())
        val noShowConsequences: StateFlow<List<String>> = _noShowConsequences.asStateFlow()
        val refunds = refundFactory.create(viewModelScope) { silentRefetch() }
        val assignedAuthorization = authorizationFactory.create(viewModelScope) { silentRefetch() }
        val taskStop = stopFactory.create(viewModelScope) { silentRefetch() }

        fun openTaskStop(action: String = "cancel") {
            taskStop.open(gigId, action)
            if (action == "cancel") requestCancelPreview()
        }

        /** Leaving a job that was bigger than described: the usual way to leave, with that reason chosen. */
        fun leaveBiggerTask() = taskStop.open(gigId, "worker_release", GigStopValidation.BIGGER_THAN_DESCRIBED)

        fun openTaskStopRecovery() = taskStop.openRecovery(gigId)

        private var paymentGeneration = 0

        fun canOpenAssignedAuthorization(): Boolean {
            val gig = rawGig ?: return false
            val payment = _payment.value?.payment ?: return false
            return !assignedAuthorization.state.value.invalidated &&
                GigAssignedAuthorizationCoordinator.validTarget(gig, payment, currentUserId())
        }

        fun openAssignedAuthorization() {
            if (!canOpenAssignedAuthorization()) return
            assignedAuthorization.open(checkNotNull(rawGig), checkNotNull(_payment.value?.payment))
        }

        fun canOpenRefunds(): Boolean =
            viewerIsOwner &&
                // A charged cancellation or no-show fee is not self-refundable in the app.
                _payment.value?.payment?.let {
                    it.gigFee == null && GigRefundCoordinator.validTarget(gigId, it, currentUserId())
                } == true

        fun openRefunds() {
            if (!canOpenRefunds()) return
            val payment = _payment.value?.payment ?: return
            refunds.open(gigId, payment)
        }

        /** Change orders for the active task (both roles, assigned/in_progress). */
        private val _changeOrders = MutableStateFlow<List<GigChangeOrderDto>>(emptyList())
        val changeOrders: StateFlow<List<GigChangeOrderDto>> = _changeOrders.asStateFlow()

        /** "Bigger than described": where the one new price stands for this viewer; null when there is nothing to show. */
        private val _newPrice = MutableStateFlow<GigNewPrice?>(null)
        val newPrice: StateFlow<GigNewPrice?> = _newPrice.asStateFlow()

        /** Change-order id whose approve / reject / withdraw is in flight. */
        private val _changeOrderActionInFlight = MutableStateFlow<String?>(null)
        val changeOrderActionInFlight: StateFlow<String?> = _changeOrderActionInFlight.asStateFlow()

        // MARK: - Urgent live fulfillment (RN `ActiveTaskPanel`)

        /**
         * Latest `GET /:gigId/active-status` payload for an urgent /
         * starts-asap task. Null hides the live stepper entirely (the
         * backend 400s the route on non-urgent gigs).
         */
        private val _fulfillment = MutableStateFlow<GigActiveStatusResponse?>(null)
        val fulfillment: StateFlow<GigActiveStatusResponse?> = _fulfillment.asStateFlow()
        private var fulfillmentRead = 0L

        /** True while an `on_the_way` / `arrived` / `in_progress` advance is in flight. */
        private val _fulfillmentActionInFlight = MutableStateFlow(false)
        val fulfillmentActionInFlight: StateFlow<Boolean> = _fulfillmentActionInFlight.asStateFlow()

        /** Which checkout the presented PaymentSheet belongs to. */
        private sealed interface PendingCheckout {
            data object InstantAccept : PendingCheckout
        }

        val bidCheckout =
            GigBidCheckoutCoordinator(
                repo,
                viewModelScope,
                checkoutIdentities::checkoutIdentity,
                checkoutIdentities::scopeMarker,
                checkoutIdentities::permitsAnonymousRead,
                onAccepted = { _, _ -> silentRefetch() },
                onCanceled = { silentRefetch() },
                onRefused = { words ->
                    viewModelScope.launch { _lifecycleEvents.emit(GigLifecycleEvent.Toast(words, isError = true)) }
                    silentRefetch()
                },
                offerWord = { offerWord(rawGig?.priceStyle, category = rawGig?.category) },
            )

        private var pendingCheckout: PendingCheckout? = null
        private var canInstantAccept = false
        private var realtimeJob: Job? = null
        private var refetchInFlight = false

        private val _questions = MutableStateFlow<List<GigQuestionDto>>(emptyList())
        val questions: StateFlow<List<GigQuestionDto>> = _questions.asStateFlow()

        private val _questionsLoading = MutableStateFlow(false)
        val questionsLoading: StateFlow<Boolean> = _questionsLoading.asStateFlow()

        private val _questionsLoadFailed = MutableStateFlow(false)
        val questionsLoadFailed: StateFlow<Boolean> = _questionsLoadFailed.asStateFlow()

        private val _newQuestionText = MutableStateFlow("")
        val newQuestionText: StateFlow<String> = _newQuestionText.asStateFlow()

        private val _answeringQuestionId = MutableStateFlow<String?>(null)
        val answeringQuestionId: StateFlow<String?> = _answeringQuestionId.asStateFlow()

        private val _answerDraftText = MutableStateFlow("")
        val answerDraftText: StateFlow<String> = _answerDraftText.asStateFlow()

        private val _questionSubmitting = MutableStateFlow(false)
        val questionSubmitting: StateFlow<Boolean> = _questionSubmitting.asStateFlow()

        private val _answerSubmitting = MutableStateFlow(false)
        val answerSubmitting: StateFlow<Boolean> = _answerSubmitting.asStateFlow()

        /**
         * Id of the question whose upvote / pin / delete round-trip is in
         * flight — disables that row's action strip.
         */
        private val _questionActionInFlight = MutableStateFlow<String?>(null)
        val questionActionInFlight: StateFlow<String?> = _questionActionInFlight.asStateFlow()

        /**
         * End of the local "Remind worker" cooldown window (epoch millis).
         * Seeded from the gig's `last_worker_reminder_at` and refreshed
         * from the POST's `sent_at` (or a 429's `next_allowed_at`).
         */
        private val _workerReminderCooldownEndsAt = MutableStateFlow<Long?>(null)
        val workerReminderCooldownEndsAt: StateFlow<Long?> = _workerReminderCooldownEndsAt.asStateFlow()

        /** Current gig snapshot — null until the first fetch resolves. */
        fun gigSnapshot(): GigDto? = rawGig.takeIf { _state.value is ContentDetailUiState.Loaded }

        /** True when the viewer is the assigned worker on an in-progress task. */
        fun canMarkDelivered(): Boolean = canMarkDelivered

        /** True when the poster can tip the worker on this completed gig (3D). */
        fun canTip(): Boolean = canTip

        /** True when the dock primary is "Accept this task" (instant accept). */
        fun canInstantAccept(): Boolean = canInstantAccept

        /** True when the dock primary is "Start task": the assigned worker, before starting. */
        fun canStartTask(): Boolean {
            val gig = rawGig ?: return false
            // Not before the time that was agreed, for somebody whom Pantopus booked: then the line says from when.
            if (gig.automaticBooking?.startIsAhead == true) return false
            return gig.status == "assigned" && gig.acceptedBy != null && gig.acceptedBy == currentUserId()
        }

        /** True when the task pays its worker; a $0 task has no payment to release. */
        fun isPaidTask(): Boolean = (rawGig?.price ?: 0.0) > 0.0

        /** True when the signed-in viewer owns this gig. */
        fun viewerIsOwner(): Boolean = viewerIsOwner

        /** Wave 4 (Step 6b): true when the gig is completed and the signed-in viewer was the assigned worker. */
        fun isCompletedWorker(): Boolean = rawGig?.status == "completed" && rawGig?.ownerConfirmedAt != null && viewerIsWorker

        /** Wave 4 (Step 6b): true when the gig is completed and the signed-in viewer posted the gig. */
        fun isCompletedOwner(): Boolean = rawGig?.status == "completed" && rawGig?.ownerConfirmedAt != null && viewerIsOwner

        /**
         * Launch cut #4 (Open Gigs): true when the viewer posted or works this task, or acts for the business that
         * posted it. A business's owner and staff see its task as a visitor does, without the poster's actions.
         */
        fun viewerIsPartOfTask(): Boolean = viewerIsOwner || viewerIsWorker || viewerActsForBusiness

        /** Your own insights for this task: one you posted has its page; one you did is among the tasks you did. */
        fun insightsPath(): String? =
            when {
                viewerIsOwner -> "task/${currentGigId()}"
                viewerIsWorker -> "tasks?view=did"
                else -> null
            }

        fun canAskQuestion(): Boolean =
            currentUserId() != null && !viewerIsOwner && rawGig?.status in setOf("open", "assigned", "in_progress")

        fun setNewQuestionText(value: String) {
            _newQuestionText.value = value.take(1000)
        }

        fun setAnswerDraftText(value: String) {
            _answerDraftText.value = value.take(2000)
        }

        fun beginAnswering(questionId: String) {
            _answeringQuestionId.value = questionId
            _answerDraftText.value = ""
        }

        fun cancelAnswering() {
            _answeringQuestionId.value = null
            _answerDraftText.value = ""
        }

        fun loadQuestions() {
            viewModelScope.launch {
                _questionsLoading.value = true
                _questionsLoadFailed.value = false
                when (val result = repo.questions(gigId)) {
                    is NetworkResult.Success -> _questions.value = result.data.questions
                    // Keep what's shown; a failed read isn't "No questions yet".
                    is NetworkResult.Failure -> _questionsLoadFailed.value = true
                }
                _questionsLoading.value = false
            }
        }

        fun submitQuestion(onError: (String) -> Unit = {}) {
            val trimmed = _newQuestionText.value.trim()
            if (trimmed.length < 5) {
                onError("Question must be at least 5 characters.")
                return
            }
            viewModelScope.launch {
                _questionSubmitting.value = true
                when (val result = repo.askQuestion(gigId, trimmed)) {
                    is NetworkResult.Success -> {
                        _newQuestionText.value = ""
                        loadQuestions()
                    }
                    is NetworkResult.Failure -> onError(result.error.message)
                }
                _questionSubmitting.value = false
            }
        }

        fun submitAnswer(
            questionId: String,
            onError: (String) -> Unit = {},
        ) {
            val trimmed = _answerDraftText.value.trim()
            if (trimmed.isEmpty()) {
                onError("Answer can't be empty.")
                return
            }
            viewModelScope.launch {
                _answerSubmitting.value = true
                when (val result = repo.answerQuestion(gigId, questionId, trimmed)) {
                    is NetworkResult.Success -> {
                        _answeringQuestionId.value = null
                        _answerDraftText.value = ""
                        loadQuestions()
                    }
                    is NetworkResult.Failure -> onError(result.error.message)
                }
                _answerSubmitting.value = false
            }
        }

        // MARK: - Structured Q&A engagement (RN `QASection`)

        /** Pinned answers render in their own block above the thread. */
        fun pinnedQuestions(all: List<GigQuestionDto>): List<GigQuestionDto> = all.filter { it.isPinned == true && it.isAnswered }

        /** Everything the pinned block doesn't already show. */
        fun unpinnedQuestions(all: List<GigQuestionDto>): List<GigQuestionDto> = all.filterNot { it.isPinned == true && it.isAnswered }

        /** Upvote gate — any signed-in viewer. */
        fun canUpvoteQuestion(): Boolean = currentUserId() != null

        /**
         * The viewer asked this question, so they may delete it (the poster
         * may delete any — `backend/routes/gigs.js:7638`).
         */
        fun viewerAskedQuestion(question: GigQuestionDto): Boolean {
            val me = currentUserId() ?: return false
            val asker = question.asker?.id ?: return false
            return me.isNotEmpty() && asker == me
        }

        /** Delete gate — asker or gig poster. */
        fun canDeleteQuestion(question: GigQuestionDto): Boolean = viewerIsOwner || viewerAskedQuestion(question)

        /**
         * Pin gate — poster only, and only once the question is answered
         * (an unanswered pin has nothing to surface).
         */
        fun canPinQuestion(question: GigQuestionDto): Boolean = viewerIsOwner && question.isAnswered

        /**
         * Toggle the viewer's upvote (`POST .../questions/:id/upvote`,
         * `backend/routes/gigs.js:7535`). The backend owns the count, so we
         * refetch the thread rather than guessing locally.
         */
        fun toggleQuestionUpvote(
            questionId: String,
            onError: (String) -> Unit = {},
        ) {
            if (!canUpvoteQuestion() || _questionActionInFlight.value != null) return
            _questionActionInFlight.value = questionId
            viewModelScope.launch {
                when (val result = extrasRepo.upvoteQuestion(gigId, questionId)) {
                    is NetworkResult.Success -> loadQuestions()
                    is NetworkResult.Failure -> onError(result.error.displayMessage("Couldn't record your upvote."))
                }
                _questionActionInFlight.value = null
            }
        }

        /**
         * Poster pins / unpins an answered question
         * (`POST .../questions/:id/pin`, `backend/routes/gigs.js:7482`).
         */
        fun toggleQuestionPin(
            questionId: String,
            onError: (String) -> Unit = {},
        ) {
            if (_questionActionInFlight.value != null) return
            _questionActionInFlight.value = questionId
            viewModelScope.launch {
                when (val result = extrasRepo.pinQuestion(gigId, questionId)) {
                    is NetworkResult.Success -> loadQuestions()
                    is NetworkResult.Failure -> onError(result.error.displayMessage("Couldn't update the pin."))
                }
                _questionActionInFlight.value = null
            }
        }

        /**
         * Asker (or the poster) deletes a question
         * (`DELETE .../questions/:id`, `backend/routes/gigs.js:7600`).
         */
        fun deleteQuestion(
            questionId: String,
            onError: (String) -> Unit = {},
        ) {
            if (_questionActionInFlight.value != null) return
            _questionActionInFlight.value = questionId
            viewModelScope.launch {
                when (val result = extrasRepo.deleteQuestion(gigId, questionId)) {
                    is NetworkResult.Success -> {
                        if (_answeringQuestionId.value == questionId) cancelAnswering()
                        loadQuestions()
                    }
                    is NetworkResult.Failure -> onError(result.error.displayMessage("Couldn't delete the question."))
                }
                _questionActionInFlight.value = null
            }
        }

        // MARK: - "Remind worker" (RN `handleRemindWorker`)

        /**
         * "Remind worker" gate — poster, gig still `assigned`, a worker is
         * attached, and work hasn't started. Mirrors the route's
         * preconditions (`backend/routes/gigs.js:5753-5766`).
         */
        fun canRemindWorker(): Boolean {
            val gig = rawGig ?: return false
            if (!viewerIsOwner) return false
            if (gig.status?.lowercase() != "assigned") return false
            if (gig.acceptedBy.isNullOrEmpty()) return false
            return gig.startedAt.isNullOrEmpty()
        }

        /** Re-seed the cooldown from a freshly-loaded gig row. */
        private fun syncWorkerReminderCooldown(gig: GigDto) {
            val sent = parseEpochMillis(gig.lastWorkerReminderAt)
            if (sent == null) {
                _workerReminderCooldownEndsAt.value = null
                return
            }
            val ends = sent + WORKER_REMINDER_COOLDOWN_MS
            _workerReminderCooldownEndsAt.value = ends.takeIf { it > System.currentTimeMillis() }
        }

        /**
         * Poster nudges the assigned worker — `POST .../remind-worker`
         * (`backend/routes/gigs.js:5734`). A 429 carries `next_allowed_at`,
         * which we adopt so the button reports the real server window.
         */
        fun remindWorker() {
            if (!canRemindWorker()) return
            val ends = _workerReminderCooldownEndsAt.value
            if (ends != null && ends > System.currentTimeMillis()) {
                val remaining = cooldownRemaining(ends, System.currentTimeMillis())
                viewModelScope.launch {
                    _lifecycleEvents.emit(
                        GigLifecycleEvent.Toast("A reminder was already sent. Try again in $remaining.", isError = true),
                    )
                }
                return
            }
            viewModelScope.launch {
                when (val result = extrasRepo.remindWorker(gigId)) {
                    is NetworkResult.Success -> {
                        val sent = parseEpochMillis(result.data.sentAt) ?: System.currentTimeMillis()
                        _workerReminderCooldownEndsAt.value = sent + WORKER_REMINDER_COOLDOWN_MS
                        _lifecycleEvents.emit(
                            GigLifecycleEvent.Toast(result.data.message ?: "Reminder sent to the worker."),
                        )
                        silentRefetch()
                    }
                    is NetworkResult.Failure -> {
                        nextAllowedAt(result.error)?.let { _workerReminderCooldownEndsAt.value = it }
                        _lifecycleEvents.emit(
                            GigLifecycleEvent.Toast(
                                result.error.displayMessage("Couldn't send the reminder."),
                                isError = true,
                            ),
                        )
                    }
                }
            }
        }

        private fun currentUserId(): String? = (authRepo.state.value as? AuthRepository.State.SignedIn)?.user?.id

        fun load() {
            taskStop.probeRecovery(gigId)
            fetch(showLoading = true)
        }

        private var detailPaused = false
        private var detailRevision = 0L
        private var refreshQueued = false
        private var detailRead: Job? = null

        // Keep only the terms the proof belongs to, never a private address.
        data class DeliveryAssignment(
            val task: String,
            val worker: String,
            val session: String,
            val acceptedAt: String?,
            val startedAt: String?,
            val paymentId: String?,
            val price: Double?,
            val photoRequired: Boolean,
            val legacyRead: Long?,
        )

        private var proofDenied = false

        fun deliveryAssignment(): DeliveryAssignment? {
            val gig = gigSnapshot() ?: return null
            val actor = currentUserId() ?: return null
            if (actor != gig.acceptedBy || gig.status !in listOf("in_progress", "completed")) return null
            return DeliveryAssignment(
                gig.id,
                actor,
                checkoutIdentities.scopeMarker(),
                gig.acceptedAt,
                gig.startedAt,
                gig.paymentId,
                gig.price,
                gig.deliveryProofRequired == true,
                detailRevision.takeIf { gig.acceptedAt == null && gig.startedAt == null },
            )
        }

        /** Keep the picker registered through a transient failure. Only a fresh match can submit. */
        fun deliveryAssignmentLost(original: DeliveryAssignment?): Boolean {
            if (original == null || proofDenied || currentUserId() != original.worker) return true
            if (checkoutIdentities.scopeMarker() != original.session) return true
            return _state.value is ContentDetailUiState.Loaded && deliveryAssignment() != original
        }

        fun resumeDetail() {
            detailPaused = false
            load()
        }

        fun pauseDetail() {
            detailPaused = true
            detailRevision++
            detailRead?.cancel()
            detailRead = null
            refreshQueued = false
            refetchInFlight = false
            _bidsRefreshing.value = false
            withholdDetail()
        }

        // The room may miss a reassignment. Keep the picker and checkout hosts alive,
        // but only let a fresh read authorize the task body and its overflow actions.
        private fun withholdDetail(message: String? = null) {
            arrivalSession++
            // Preserve the original for matching an outstanding receipt across a pause.
            if (message != null || (!completionInFlight && startAttempt == null)) rawGig = null
            viewerIsOwner = false
            viewerIsWorker = false
            viewerActsForBusiness = false
            canMarkDelivered = false
            canTip = false
            canInstantAccept = false
            _activeTask.value = null
            clearChangeOrders()
            _noShowConsequences.value = emptyList()
            _fulfillment.value = null
            _state.value = if (message == null) ContentDetailUiState.Loading else ContentDetailUiState.Error(message)
        }

        /** Refresh in place on a room event, withholding actions if access cannot be confirmed. */
        fun silentRefetch() = fetch(showLoading = false)

        private fun fetch(showLoading: Boolean) {
            if (detailPaused) return
            if (!showLoading && refetchInFlight) {
                refreshQueued = true
                return
            }
            val revision = ++detailRevision
            detailRead?.cancel()
            if (showLoading) withholdDetail()
            refetchInFlight = true
            _bidsRefreshing.value = true
            detailRead =
                viewModelScope.launch {
                    try {
                        // A room event during the read may already supersede the assignment.
                        do {
                            refreshQueued = false
                            readDetail(revision)
                        } while (revision == detailRevision && refreshQueued)
                    } finally {
                        if (revision == detailRevision) {
                            refetchInFlight = false
                            _bidsRefreshing.value = false
                        }
                    }
                }
        }

        private suspend fun detailIsCurrent(revision: Long): Boolean {
            if (revision != detailRevision) return false
            val allowed = bidCheckout.isCurrentReadScope()
            if (revision != detailRevision) return false
            if (!allowed) {
                proofDenied = true
                withholdDetail("Your account changed. Reopen this task to continue.")
            }
            return allowed && !refreshQueued
        }

        private suspend fun readDetail(revision: Long) {
            if (!detailIsCurrent(revision)) return
            val result = repo.detail(gigId)
            if (!detailIsCurrent(revision)) return
            when {
                result is NetworkResult.Success && (gigId.isBlank() || result.data.gig.id != gigId) -> {
                    proofDenied = true
                    withholdDetail("Couldn’t verify this task. Try again.")
                }
                result is NetworkResult.Success -> {
                    val gig = result.data.gig
                    val bids = fetchOwnerBids(gig)
                    if (revision != detailRevision || refreshQueued) return
                    loadViewerBid(gig)
                    val historicalTip = hasHistoricalTipEntry(gig)
                    val actsForBusiness = viewerActsForPostingBusiness(gig)
                    if (!detailIsCurrent(revision)) return
                    val previous = rawGig
                    if (previous == null || previous.acceptedBy != gig.acceptedBy || previous.acceptedAt != gig.acceptedAt) {
                        _fulfillment.value = null
                        _noShowConsequences.value = emptyList()
                    }
                    proofDenied = false
                    viewerActsForBusiness = actsForBusiness
                    applyLoaded(gig, bids, historicalTip)
                    loadQuestions()
                }
                result is NetworkResult.Failure -> {
                    if (result.error.code in listOf(401, 403, 404, 410)) proofDenied = true
                    withholdDetail(result.error.displayMessage("Couldn't load detail."))
                }
            }
        }

        /**
         * Launch cut #4 (Open Gigs): whether the viewer may act for the business that posted [gig]: its owner, or a
         * member with `gigs.manage` or `gigs.post`, as the backend's `chatBusinessAccess.canActAsBusiness`
         * (`GET /api/businesses/:id/me`, `backend/routes/businessIam.js:42`). Asked only while Open Gigs is off, for a
         * business's task the viewer neither posted nor works. A failed or refused read counts as no access.
         */
        private suspend fun viewerActsForPostingBusiness(gig: GigDto): Boolean {
            if (LaunchFeatures.openGigs) return false
            val uid = currentUserId() ?: return false
            val businessId = gig.userId?.takeIf { it.isNotEmpty() } ?: return false
            if (uid == businessId || uid == gig.acceptedBy || gig.posterIdentity()?.type != "business") return false
            val access = (businessTeamRepo.access(businessId) as? NetworkResult.Success)?.data ?: return false
            return access.hasAccess && (access.isOwner || access.permissions.any { it == "gigs.manage" || it == "gigs.post" })
        }

        /**
         * Owner bid list. For `curated_offers` / `quotes` gigs this first
         * tries `GET /api/v2/gigs/:gigId/offers` (ranked + trust capsules,
         * `backend/routes/offersV2.js:47`) and keeps the server's ordering;
         * on any failure — 403, 404, decode — it falls back to
         * `GET /api/gigs/:gigId/bids`, exactly like RN
         * (`gig-v2/[id].tsx:105-120`).
         */
        private suspend fun fetchOwnerBids(gig: GigDto): List<GigBidDto> {
            if (usesScoredOffers(gig)) {
                val scored = gigsV2Repo.scoredOffers(gigId)
                if (scored is NetworkResult.Success) {
                    _offerRankings.value = scored.data.offers.offerRankings()
                    _bidsReadError.value = null
                    val offers = scored.data.offers.map { it.asBid() }
                    return if (gig.requirements.isNullOrEmpty()) offers else withBadges(offers)
                }
            }
            return when (val bidsResult = repo.bids(gigId)) {
                is NetworkResult.Success -> {
                    _offerRankings.value = emptyMap()
                    _bidsReadError.value = null
                    bidsResult.data.bids
                }
                is NetworkResult.Failure -> {
                    _bidsReadError.value = bidsResult.error.displayMessage("Couldn't load ${offerWord(gig.priceStyle, 2, gig.category)}.")
                    _bids.value
                }
            }
        }

        /** Where a bid stands is only in the task's plain list (docs/product/deal-agent/18-badge-contract.md), not in the ranked one. */
        private suspend fun withBadges(offers: List<GigBidDto>): List<GigBidDto> {
            val listed = (repo.bids(gigId) as? NetworkResult.Success)?.data?.bids ?: return offers
            val byId = listed.associateBy { it.id }
            return offers.map { it.copy(badge = byId[it.id]?.badge, beingBooked = it.beingBooked ?: byId[it.id]?.beingBooked) }
        }

        // MARK: - Share live status

        /**
         * Poster or assigned helper on a live task can mint a public status
         * link (`backend/routes/gigsV2.js:244` gates on `user_id` /
         * `accepted_by`; RN only renders the affordance while the task is
         * assigned / in progress — `gig-detail-v2/ETATracker.tsx:57`).
         */
        fun canShareLiveStatus(): Boolean {
            val gig = rawGig ?: return false
            if (!viewerIsOwner && !viewerIsWorker) return false
            return gig.status?.lowercase() in listOf("assigned", "in_progress")
        }

        /**
         * `POST /api/gigs/:gigId/share-status` — mint (or re-mint) the 24h
         * public status link. The screen copies [GigLiveStatusEvent.url] to
         * the clipboard, mirroring RN's clipboard-only share.
         */
        fun shareLiveStatus() {
            if (!canShareLiveStatus() || _sharingLiveStatus.value) return
            _sharingLiveStatus.value = true
            viewModelScope.launch {
                when (val result = gigsV2Repo.shareStatus(gigId)) {
                    is NetworkResult.Success ->
                        _liveStatusEvents.emit(GigLiveStatusEvent(result.data.shareUrl))
                    is NetworkResult.Failure ->
                        _lifecycleEvents.emit(
                            GigLifecycleEvent.Toast(
                                result.error.displayMessage("Couldn't create a status link."),
                                isError = true,
                            ),
                        )
                }
                _sharingLiveStatus.value = false
            }
        }

        /** Derive every per-viewer gate + the projection from a fresh gig. */
        private fun applyLoaded(
            gig: GigDto,
            bids: List<GigBidDto>,
            historicalTip: Boolean = false,
        ) {
            val uid = currentUserId()
            val sameAssignment = sameStartAssignment(rawGig, gig)
            if (!sameAssignment || rawGig?.status != gig.status) clearChangeOrders()
            if (!sameAssignment || gig.status !in listOf("assigned", "in_progress")) startAttempt = null
            if (!sameAssignment || rawGig?.scheduledStart != gig.scheduledStart || !awaitingStart(gig)) arrivalSession++
            rawGig = gig
            taskStop.probeRecovery(gigId)
            _saved.value = gig.savedByUser == true
            viewerIsOwner = uid != null && uid == gig.userId
            viewerIsWorker = uid != null && uid == gig.acceptedBy
            canMarkDelivered = viewerCanMarkDelivered(gig, uid)
            canTip = viewerCanTip(gig, uid) || historicalTip
            canInstantAccept = viewerCanInstantAccept(gig, uid)
            _bids.value = bids
            if (viewerIsOwner) bidCheckout.restore(gigId, bids)
            _activeTask.value = deriveActiveTask(gig, uid)
            syncWorkerReminderCooldown(gig)
            syncActiveNotification(gig, uid)
            refreshNoShowEligibility(gig, uid)
            refreshReviewState(gig, uid)
            refreshPayment(gig, uid)
            refreshChangeOrders(gig, uid)
            refreshFulfillment(gig, uid)
            val content =
                Projection.project(
                    gig,
                    bids,
                    canMarkDelivered,
                    canTip,
                    uid,
                    canInstantAccept,
                    Projection.ownerPanelHandlesBids(gig, viewerIsOwner),
                    viewerCanEditBid(),
                    ownerBidsUnavailable = viewerIsOwner && _bidsReadError.value != null && bids.isEmpty(),
                )
            _state.value = ContentDetailUiState.Loaded(holdStart(viewerDock(content, gig)))
        }

        /** On a set price the dock answers for this helper: say yes, or which offer of theirs is waiting. Elsewhere it waits while they are reserved or paid for. */
        private fun viewerDock(
            content: ContentDetailContent,
            gig: GigDto,
        ): ContentDetailContent {
            val answers = LaunchFeatures.openGigs && !viewerIsOwner && gig.status?.lowercase() == "open"
            val bid = _viewerBid.value
            return when {
                !answers -> content
                gig.priceStyle == GigPriceStyle.SET_PRICE -> content.copy(dock = setPriceDock(gig, bid, priceSuggested))
                bid?.reservation != null || bid?.status?.lowercase() == ViewerBidStatus.PAYING -> content.copy(dock = payingDock())
                else -> content
            }
        }

        /** Start waits while the helper's new price has no answer. */
        private fun holdStart(content: ContentDetailContent): ContentDetailContent {
            if (!canStartTask()) return content
            val primary = content.dock.primary.copy(enabled = _newPrice.value !is GigNewPrice.Waiting)
            return content.copy(dock = content.dock.copy(primary = primary))
        }

        // MARK: - Viewer's own bid

        /**
         * Load the signed-in viewer's own bid on this gig.
         *
         * `GET /api/gigs/:id/my-bid` (`backend/routes/gigs.js:7882`) is the
         * source of truth for *existence*, but its column list omits the
         * counter fields, so a `countered` bid is enriched from
         * `GET /api/gigs/my-bids` (`backend/routes/gigs.js:1452`) — which
         * carries `counter_amount` and `counter_status`. A *failed* my-bid
         * call also falls back to my-bids (mirrors RN
         * `BidPanel.fetchMyBid`, `BidPanel.tsx:110`).
         */
        private suspend fun loadViewerBid(gig: GigDto) {
            val uid = currentUserId()
            if (uid == null || uid == gig.userId) {
                _viewerBid.value = null
                priceSuggested = false
                return
            }
            val myBid = viewerBidRepo.myBid(gigId)
            if (myBid is NetworkResult.Success) priceSuggested = myBid.data.priceSuggested == true
            // A successful `bid: null` is authoritative, so the common
            // "hasn't bid" case stays a single request; only a *failed*
            // call or a countered bid needs the my-bids enrichment.
            val resolved = myBid is NetworkResult.Success
            var bid: BidDto? = if (myBid is NetworkResult.Success) myBid.data.withReservation() else null
            val needsCounterFields = bid?.status?.lowercase() == "countered"
            if (!resolved || needsCounterFields) {
                val mine = offersRepo.myBids(limit = MY_BIDS_LOOKUP_LIMIT)
                if (mine is NetworkResult.Success) {
                    val first = bid
                    mine.data.bids.firstOrNull { it.gigId == gigId }?.let { row ->
                        // That list doesn't say what the bid includes, nor what the counter also asks for.
                        bid =
                            row.copy(
                                startsAt = first?.startsAt ?: row.startsAt,
                                endsAt = first?.endsAt ?: row.endsAt,
                                scope = first?.scope ?: row.scope,
                                scopeOutdated = first?.scopeOutdated ?: row.scopeOutdated,
                                counterInclude = first?.counterInclude ?: row.counterInclude,
                                counterMessage = first?.counterMessage ?: row.counterMessage,
                            )
                    }
                }
            }
            _viewerBid.value = bid
        }

        // MARK: - A set price (docs/product/gigs-set-prices)

        /** This helper has suggested another price on this task before; it is allowed once. */
        private var priceSuggested = false

        /** Somebody else's task that takes bids: its terms can be discussed. */
        fun canDiscuss(): Boolean =
            LaunchFeatures.openGigs &&
                !viewerIsOwner &&
                gigSnapshot()?.priceStyle !in setOf(GigPriceStyle.SET_PRICE, GigPriceStyle.NEED_NOW)

        /** True when the dock's main button says yes to the price. */
        fun canSayYes(): Boolean {
            val gig = rawGig ?: return false
            val waiting = _viewerBid.value?.isWaiting == true
            return gig.priceStyle == GigPriceStyle.SET_PRICE && gig.status?.lowercase() == "open" && !viewerIsOwner && !waiting
        }

        /** The page's own panels stand in for the older bidding's on a set price. */
        fun isSetPrice(): Boolean = rawGig?.priceStyle == GigPriceStyle.SET_PRICE

        /**
         * "I'll do it for $40", or "Do it for $40 instead" on an offer that suggested more. Sent as a yes to the price on
         * the screen, so a price that has moved since is refused and shown.
         */
        fun sayYesToPrice() {
            val price = rawGig?.price ?: return
            val waiting = _viewerBid.value?.takeIf { viewerCanEditBid() }
            sendOffer(done = "You said yes to ${gigMoney(price)}.") {
                if (waiting != null) {
                    offersRepo.updateBid(gigId, waiting.id, UpdateBidBody(bidAmount = price, readKey = rawGig?.readKey))
                } else {
                    repo.placeBid(gigId, PlaceBidBody(bidAmount = price, atPostedPrice = true, readKey = rawGig?.readKey))
                }
            }
        }

        /** A higher price with a reason, once. */
        fun suggestPrice(
            amount: Double,
            why: String,
            onFailure: (String) -> Unit,
            onResult: (Boolean) -> Unit,
        ) = sendOffer(done = "They'll see your price.", onFailure = onFailure, onResult = onResult) {
            repo.placeBid(gigId, PlaceBidBody(bidAmount = amount, message = why, readKey = formKey))
        }

        private fun sendOffer(
            done: String,
            onFailure: ((String) -> Unit)? = null,
            onResult: (Boolean) -> Unit = {},
            call: suspend () -> NetworkResult<Any>,
        ) {
            if (_viewerBidActionInFlight.value) {
                onResult(false)
                return
            }
            _viewerBidActionInFlight.value = true
            viewModelScope.launch {
                val result = call()
                _viewerBidActionInFlight.value = false
                when (result) {
                    is NetworkResult.Success -> {
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast(done))
                        load()
                    }
                    is NetworkResult.Failure -> refused(result.error, onFailure)
                }
                onResult(result is NetworkResult.Success)
            }
        }

        /** Shows the server's sentence, or the way to set up payouts; when the task has moved on, shows how it stands now. */
        private suspend fun refused(
            error: NetworkError,
            onFailure: ((String) -> Unit)? = null,
        ) {
            when {
                error.serverCode in PAYOUTS_FIRST -> _lifecycleEvents.emit(GigLifecycleEvent.SetUpPayouts)
                onFailure != null -> onFailure(error.message)
                else -> _lifecycleEvents.emit(GigLifecycleEvent.Toast(error.message, isError = true))
            }
            if (error.code == java.net.HttpURLConnection.HTTP_CONFLICT) silentRefetch()
        }

        /**
         * True when the viewer has a bid still live on this gig (`pending`,
         * `countered`, being paid for, `accepted`). Withdrawn / rejected / expired bids
         * leave the screen on its normal "Place bid" path.
         */
        fun viewerHasActiveBid(): Boolean {
            val status = _viewerBid.value?.status?.lowercase() ?: return false
            return status in ViewerBidStatus.ACTIVE
        }

        /**
         * True when the viewer's bid can still be edited or withdrawn: gig
         * still `open` and the bid `pending` / `countered` — the backend's
         * own preconditions (`backend/routes/gigs.js:4166` and
         * `backend/routes/gigs.js:5440`).
         */
        fun viewerCanEditBid(): Boolean {
            if (rawGig?.status?.lowercase() != "open") return false
            val status = _viewerBid.value?.status?.lowercase() ?: return false
            return status in ViewerBidStatus.MUTABLE
        }

        /** It is being paid at this moment, and the server offers to take it back. */
        fun viewerIsBeingBooked(): Boolean =
            rawGig?.status?.lowercase() == "open" &&
                _viewerBid.value?.let { it.status?.lowercase() == ViewerBidStatus.PAYING && it.isWithdrawable } == true

        /** Which version of the task stood here when a sheet for an offer opened: not one that came while it was open. */
        private var formKey: String? = null

        fun formOpened() {
            formKey = rawGig?.readKey
        }

        private var isAway = false

        fun left() {
            isAway = true
        }

        /** The app is in front again: what the room said meanwhile wasn't heard. */
        fun returned() {
            val wasAway = isAway
            isAway = false
            val isOver = rawGig?.status?.lowercase() !in listOf("open", "assigned")
            val mayBeBooked = DealSwitches.isScopeOn && (viewerIsOwner || viewerIsWorker || _viewerBid.value != null)
            if (wasAway && mayBeBooked && !isOver && !bidCheckout.state.value.blocksNewBidActions) silentRefetch()
        }

        /** "I booked Alex for you" stood on the poster's screen. False until the server has it: the card then says it again. */
        suspend fun bookingSeen(): Boolean =
            // Whoever leaves the page meanwhile has still seen it.
            viewerIsOwner && viewModelScope.async { repo.bookingSeen(gigId) is NetworkResult.Success }.await()

        /**
         * True when the poster sent a counter-offer the viewer has not
         * answered yet — surfaces Accept / Decline instead of Update /
         * Withdraw.
         */
        fun viewerHasPendingCounter(): Boolean {
            val bid = _viewerBid.value ?: return false
            return bid.status?.lowercase() == "countered" &&
                bid.counterStatus == "pending" &&
                bid.counterAmount != null
        }

        /**
         * The "Your bid" panel renders whenever a non-owner viewer has a
         * live bid. Suppressed once they became the assigned worker — the
         * active-task panel owns that surface (mirrors RN's `!isWorker`
         * guard, `BidPanel.tsx:540`).
         */
        fun showViewerBidPanel(): Boolean = !viewerIsOwner && !viewerIsWorker && viewerHasActiveBid()

        /**
         * Update the viewer's existing bid —
         * `PUT /api/gigs/:gigId/bids/:bidId` (`backend/routes/gigs.js:4143`).
         */
        fun updateViewerBid(
            amount: Double,
            message: String?,
            proposedTime: String? = null,
            onFailure: (NetworkError) -> Unit = {},
            onResult: (Boolean) -> Unit = {},
        ) {
            val bidId = _viewerBid.value?.id
            if (!viewerCanEditBid() || bidId == null || _viewerBidActionInFlight.value) {
                onResult(false)
                return
            }
            _viewerBidActionInFlight.value = true
            viewModelScope.launch {
                val result =
                    offersRepo.updateBid(
                        gigId = gigId,
                        bidId = bidId,
                        body =
                            UpdateBidBody(
                                bidAmount = amount,
                                message = message,
                                proposedTime = proposedTime,
                                readKey = formKey,
                            ),
                    )
                _viewerBidActionInFlight.value = false
                when (result) {
                    is NetworkResult.Success -> {
                        load()
                        onResult(true)
                    }
                    is NetworkResult.Failure -> {
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast(result.error.message, isError = true))
                        onFailure(result.error)
                        onResult(false)
                    }
                }
            }
        }

        /**
         * Withdraw the viewer's bid —
         * `DELETE /api/gigs/:gigId/bids/:bidId` (`backend/routes/gigs.js:5417`).
         * The backend soft-deletes to `withdrawn`, which drops the panel and
         * restores the "Place bid" dock on refresh.
         */
        fun withdrawViewerBid(reason: String? = null) {
            val bidId = _viewerBid.value?.id ?: return
            // While they are being booked the server says what became of it.
            val isBeingBooked = viewerIsBeingBooked()
            if (_viewerBidActionInFlight.value) return
            _viewerBidActionInFlight.value = true
            viewModelScope.launch {
                val result = offersRepo.withdrawBid(gigId = gigId, bidId = bidId, reason = reason)
                _viewerBidActionInFlight.value = false
                when (result) {
                    is NetworkResult.Success -> {
                        _viewerBid.value = null
                        val usual = if (isSetPrice()) "You took your offer back." else "${viewerOfferWord()} withdrawn."
                        val done = result.data.message?.takeIf { isBeingBooked && it.isNotBlank() } ?: usual
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast(done))
                        load()
                    }
                    is NetworkResult.Failure ->
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast(result.error.message, isError = true))
                }
            }
        }

        /** "Bid", or "Quote" on a task that asks for quotes. */
        fun viewerOfferWord(): String = offerWord(rawGig?.priceStyle, category = rawGig?.category).replaceFirstChar { it.uppercase() }

        /**
         * Accept the poster's counter-offer —
         * `POST .../bids/:bidId/counter/accept` (`backend/routes/gigs.js:5191`).
         * The bid amount becomes the counter amount and reverts to `pending`.
         */
        fun acceptViewerCounter() =
            respondToViewerCounter(success = "Counter-offer accepted.") { bidId ->
                // A yes counts for everything it asks for, exactly as it is on the screen.
                val include = _viewerBid.value?.counterInclude?.map { it.key }?.takeIf { DealSwitches.isScopeOn && it.isNotEmpty() }
                repo.acceptCounterOffer(gigId, bidId, include, readKey = rawGig?.readKey)
            }

        /**
         * Decline the poster's counter-offer —
         * `POST .../bids/:bidId/counter/decline` (`backend/routes/gigs.js:5267`).
         * The original bid stands.
         */
        fun declineViewerCounter() =
            respondToViewerCounter(success = "Counter-offer declined.") { bidId ->
                repo.declineCounterOffer(gigId, bidId)
            }

        private fun respondToViewerCounter(
            success: String,
            call: suspend (String) -> NetworkResult<Any>,
        ) {
            val bidId = _viewerBid.value?.id ?: return
            if (!viewerHasPendingCounter() || _viewerBidActionInFlight.value) return
            _viewerBidActionInFlight.value = true
            viewModelScope.launch {
                val result = call(bidId)
                _viewerBidActionInFlight.value = false
                when (result) {
                    is NetworkResult.Success -> {
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast(success))
                        load()
                    }
                    is NetworkResult.Failure ->
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast(result.error.message, isError = true))
                }
            }
        }

        private fun deriveActiveTask(
            gig: GigDto,
            uid: String?,
            noShowEligible: Boolean = false,
        ): GigActiveTaskUi? {
            val phase = activePhaseIndex(gig) ?: return null
            val isOwner = uid != null && uid == gig.userId
            val isWorker = uid != null && uid == gig.acceptedBy
            if (!isOwner && !isWorker) return null
            val status = gig.status?.lowercase()
            val runningLate = isLifecycleParticipantLate(gig, status)
            return GigActiveTaskUi(
                phaseIndex = phase,
                viewerIsOwner = isOwner,
                viewerIsWorker = isWorker,
                showWorkerAck = isWorker && awaitingStart(gig) && gig.workerAckStatus.isNullOrEmpty(),
                acked = isWorker && gig.workerAckStatus == "starting_now",
                showStartTask = isWorker && status == "assigned" && gig.automaticBooking?.startIsAhead != true,
                showMarkDelivered = canMarkDelivered,
                showConfirmCompletion = ownerCanConfirmCompletion(gig, uid),
                showNoShow = noShowEligible,
                // 5b — secondary "Running late" while assigned, unless already flagged.
                showRunningLate = isWorker && awaitingStart(gig) && gig.workerAckStatus != "running_late",
                runningLate = runningLate,
                lateEtaMinutes = if (runningLate) gig.workerAckEtaMinutes else null,
                // The card of an automatic booking has it, with what it costs.
                showCantMakeIt = workerCanRelease(gig, uid) && gig.automaticBooking?.cancel == null,
                needNowLine = helperNeedNowLine(gig, uid),
            )
        }

        private fun helperNeedNowLine(
            gig: GigDto,
            uid: String?,
        ): String? =
            if (gig.priceStyle == GigPriceStyle.NEED_NOW && workerCanRelease(gig, uid)) {
                needNowLine(gig.price, held = gig.paymentStatus?.lowercase() == "authorized")
            } else {
                null
            }

        /** 5b — late badge for both roles while the ack is still relevant. */
        private fun isLifecycleParticipantLate(
            gig: GigDto,
            status: String?,
        ): Boolean = status == "assigned" && gig.workerAckStatus == "running_late"

        /**
         * Phase 6b — mirror the active phase into the ongoing system
         * notification: post/update for participants while the task is
         * live, cancel once it resolves (owner-confirmed / cancelled) or
         * when the viewer isn't involved. Runs on every fresh gig — the
         * same transitions the phase strip uses, including `gig:*`
         * room-event refetches.
         */
        private fun syncActiveNotification(
            gig: GigDto,
            uid: String?,
        ) {
            val participant = uid != null && (uid == gig.userId || uid == gig.acceptedBy)
            val line = activeNotificationLine(gig)
            if (participant && line != null) {
                activeNotifier.post(
                    GigActiveNotification(
                        gigId = gigId,
                        title = gig.title,
                        phaseLine = line,
                        categoryKey = gig.category,
                        moving = gig.status?.lowercase() == "assigned" && gig.workerAckStatus in ON_THE_WAY,
                    ),
                )
            } else {
                activeNotifier.cancel(gigId)
            }
        }

        /**
         * Either party (`/report-no-show` gates poster + worker) on an
         * assigned / in-progress task: ask `GET /no-show-check` whether to
         * surface the affordance.
         */
        private fun refreshNoShowEligibility(
            gig: GigDto,
            uid: String?,
        ) {
            val participant = uid != null && (uid == gig.userId || uid == gig.acceptedBy)
            val status = gig.status?.lowercase()
            if (!participant || (status != "assigned" && status != "in_progress")) return
            val revision = detailRevision
            viewModelScope.launch {
                val result = repo.noShowCheck(gigId)
                if (revision != detailRevision || rawGig != gig || uid != currentUserId()) return@launch
                when (result) {
                    is NetworkResult.Success ->
                        if (result.data.canReport == true) {
                            _noShowConsequences.value = result.data.consequences.orEmpty()
                            _activeTask.value = deriveActiveTask(gig, uid, noShowEligible = true)
                        }
                    is NetworkResult.Failure -> Unit
                }
            }
        }

        /**
         * Completed gigs: resolve "Leave a review" vs "Reviewed ✓" from
         * `GET /api/reviews/my-pending`. Falls back to the counterparty
         * derived from the gig when the pending fetch fails (the backend
         * still rejects duplicate reviews with a 409).
         */
        private fun refreshReviewState(
            gig: GigDto,
            uid: String?,
        ) {
            if (!viewerCanReview(gig, uid)) {
                _reviewState.value = GigReviewState.Hidden
                return
            }
            viewModelScope.launch {
                when (val result = reviewsRepo.myPending()) {
                    is NetworkResult.Success -> {
                        val entry = result.data.pending.firstOrNull { it.gigId == gigId }
                        _reviewState.value =
                            if (entry != null) {
                                GigReviewState.Available(
                                    revieweeId = entry.revieweeId ?: fallbackRevieweeId(gig, uid).orEmpty(),
                                    revieweeName = entry.revieweeName,
                                )
                            } else {
                                GigReviewState.Submitted
                            }
                    }
                    is NetworkResult.Failure -> {
                        if (_reviewState.value !is GigReviewState.Submitted) {
                            val reviewee = fallbackRevieweeId(gig, uid)
                            _reviewState.value =
                                if (reviewee != null) {
                                    GigReviewState.Available(revieweeId = reviewee, revieweeName = null)
                                } else {
                                    GigReviewState.Hidden
                                }
                        }
                    }
                }
            }
        }

        /** Owner reviews the worker; worker reviews the poster. */
        private fun fallbackRevieweeId(
            gig: GigDto,
            uid: String?,
        ): String? = if (uid == gig.userId) gig.acceptedBy else gig.userId

        // MARK: - Phase 5b · payment card (work item 1)

        /**
         * The server admits the current owner or business manager on an assigned+ task; the card
         * silently hides on failure / 404 / no linked payment. Re-runs with
         * every gig refresh (including `gig:*` room events).
         */
        private fun refreshPayment(
            gig: GigDto,
            uid: String?,
        ) {
            val revision = ++paymentGeneration
            val mayReadPayerSummary = uid != null && uid != gig.acceptedBy
            val assignedPlus = gig.status?.lowercase() in listOf("assigned", "in_progress", "completed")
            // A cancelled task shows its card only for a charged no-show or cancellation fee.
            val cancelledWithPayment = gig.status?.lowercase() == "cancelled" && gig.paymentId != null
            refreshHelperMoney(gig, uid.takeIf { assignedPlus }, revision)
            if (!mayReadPayerSummary || !(assignedPlus || cancelledWithPayment)) {
                _payment.value = null
                return
            }
            viewModelScope.launch {
                if (!bidCheckout.isCurrentReadScope() || !assignedAuthorization.isCurrentReadScope() || uid != currentUserId()) {
                    return@launch
                }
                val result = repo.gigPayment(gigId)
                if (revision != paymentGeneration || !bidCheckout.isCurrentReadScope() ||
                    !assignedAuthorization.isCurrentReadScope() || uid != currentUserId()
                ) {
                    return@launch
                }
                when (result) {
                    is NetworkResult.Success -> _payment.value = result.data.takeIf { paymentCardMatches(it, gig, assignedPlus) }
                    is NetworkResult.Failure -> _payment.value = null
                }
            }
        }

        private fun refreshHelperMoney(
            gig: GigDto,
            uid: String?,
            revision: Int,
        ) {
            if (uid == null || uid != gig.acceptedBy || gig.paymentId == null) {
                _helperMoney.value = null
                return
            }
            viewModelScope.launch {
                val receipt = (repo.gigPayment(gigId) as? NetworkResult.Success)?.data?.payment
                if (revision != paymentGeneration || uid != currentUserId()) return@launch
                _helperMoney.value =
                    receipt?.takeIf { it.gigId == gig.id && it.gigFee == null }
                        ?.let { GigHelperMoney(it.amountToPayee?.takeIf { cents -> cents > 0 }, it.holdNote) }
            }
        }

        /** The gig's own payer receipt; a cancelled task keeps it only for a charged fee. */
        private fun paymentCardMatches(
            response: GigPaymentResponse,
            gig: GigDto,
            assignedPlus: Boolean,
        ): Boolean {
            val receipt = response.payment ?: return false
            return receipt.id == gig.paymentId && receipt.gigId == gig.id &&
                receipt.payerId == gig.userId && receipt.payeeId == gig.acceptedBy &&
                (assignedPlus || receipt.gigFee != null)
        }

        // MARK: - Phase 5b · change orders (work item 2)

        private fun clearChangeOrders() {
            _changeOrders.value = emptyList()
            _newPrice.value = null
        }

        /** Both participants while assigned / in progress; cleared otherwise. */
        private fun refreshChangeOrders(
            gig: GigDto,
            uid: String?,
        ) {
            val participant = uid != null && (uid == gig.userId || uid == gig.acceptedBy)
            val status = gig.status?.lowercase()
            if (!participant || (status != "assigned" && status != "in_progress")) {
                clearChangeOrders()
                return
            }
            val revision = detailRevision
            viewModelScope.launch {
                val orders = (repo.changeOrders(gigId) as? NetworkResult.Success)?.data?.changeOrders ?: return@launch
                // A late response must not restore an old assignment’s price or disable Start on the new one.
                if (!detailIsCurrent(revision) || rawGig != gig || uid != currentUserId()) return@launch
                if (orders.any { it.gigId != null && it.gigId != gigId }) return@launch
                // A new time has its own card.
                _changeOrders.value = orders.filter { it.type != "new_time" }
                _newPrice.value = gigNewPrice(gig, orders, uid)
                (_state.value as? ContentDetailUiState.Loaded)?.let { loaded ->
                    _state.value = loaded.copy(content = holdStart(loaded.content))
                }
            }
        }

        // MARK: - Bigger than described (docs/product/gigs-set-prices)

        /** The assigned helper asks for a new total before starting, once a task. */
        fun askForNewPrice(
            total: Double,
            why: String,
            onFailure: (String) -> Unit,
            onResult: (Boolean) -> Unit,
        ) {
            val price = rawGig?.price ?: return onResult(false)
            val more = Math.round((total - price) * 100.0) / 100.0
            viewModelScope.launch {
                val result = repo.createChangeOrder(gigId, GigChangeOrderType.PriceIncrease.wireValue, why, amountChange = more)
                when (result) {
                    is NetworkResult.Success -> {
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast("They'll see your new price."))
                        silentRefetch()
                    }
                    is NetworkResult.Failure -> refused(result.error, onFailure)
                }
                onResult(result is NetworkResult.Success)
            }
        }

        fun takeBackNewPrice(orderId: String) = changeOrderAction(orderId, "You took it back.") { repo.withdrawChangeOrder(gigId, orderId) }

        fun keepAgreedPrice(orderId: String) =
            changeOrderAction(orderId, "You're keeping it at ${gigMoney(rawGig?.price ?: 0.0)}.") { repo.rejectChangeOrder(gigId, orderId) }

        /**
         * The poster agrees: the server lets the first amount go and answers with the helper's offer at the new price,
         * which then goes straight through the usual accept and payment step. While the hold is being released it asks again.
         */
        fun agreeToNewPrice(orderId: String) {
            if (_changeOrderActionInFlight.value != null || bidCheckout.state.value.blocksNewBidActions) return
            _changeOrderActionInFlight.value = orderId
            viewModelScope.launch {
                var result = repo.approveChangeOrder(gigId, orderId)
                var asks = 0
                while (result is NetworkResult.Success && result.data.isReleasing && asks < RELEASE_ASKS) {
                    delay(RELEASE_WAIT_MS)
                    result = repo.approveChangeOrder(gigId, orderId)
                    asks++
                }
                _changeOrderActionInFlight.value = null
                when (result) {
                    is NetworkResult.Success -> {
                        val offer = result.data.next?.takeIf { it.action == "accept_offer" }?.bidId
                        if (offer != null) {
                            bidCheckout.start(gigId, offer)
                        } else if (result.data.isReleasing) {
                            val wait = result.data.message ?: "The first amount is still being released. Try again in a minute."
                            _lifecycleEvents.emit(GigLifecycleEvent.Toast(wait, isError = true))
                        }
                    }
                    is NetworkResult.Failure ->
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast(result.error.message, isError = true))
                }
                silentRefetch()
            }
        }

        // MARK: - Urgent live fulfillment stepper

        /**
         * Live fulfillment status for an urgent / starts-asap task, both
         * roles, while the task is assigned or in progress. The backend
         * 400s the route on non-urgent gigs and 403s non-participants, so
         * a failure just hides the stepper. Mirrors RN's `ActiveTaskPanel`
         * mount fetch (`ActiveTaskPanel.tsx:114`).
         */
        private fun refreshFulfillment(
            gig: GigDto,
            uid: String?,
        ) {
            val read = ++fulfillmentRead
            val participant = uid != null && (uid == gig.userId || uid == gig.acceptedBy)
            val status = gig.status?.lowercase()
            if (!gig.usesLiveFulfillment() || !participant || (status != "assigned" && status != "in_progress")) {
                _fulfillment.value = null
                return
            }
            // The action owns its preflight. No room read started before the write may publish after it.
            if (_fulfillmentActionInFlight.value) return
            val revision = detailRevision
            viewModelScope.launch {
                val result = ownerActionsRepo.activeStatus(gigId)
                if (!detailIsCurrent(revision) || read != fulfillmentRead || rawGig != gig || uid != currentUserId()) return@launch
                _fulfillment.value =
                    (result as? NetworkResult.Success)?.data?.takeIf {
                        it.gigId == gigId && it.gigStatus == gig.status && (it.fulfillmentStatus == null || it.status != null)
                    }
            }
        }

        /** True when the live stepper renders (urgent task, participant). */
        fun showFulfillmentPanel(): Boolean = _fulfillment.value != null

        /**
         * The next rung this viewer may set, with its CTA label. Worker:
         * nothing → `on_the_way` → `arrived`. Poster: `arrived` →
         * `in_progress` ("Confirm arrival"). Mirrors RN's status buttons
         * (`ActiveTaskPanel.tsx:280-326`).
         */
        fun nextFulfillmentAction(): Pair<GigFulfillmentStatus, String>? {
            if (_fulfillment.value == null) return null
            val current = _fulfillment.value?.status
            if (viewerIsWorker) {
                return when (current) {
                    null -> GigFulfillmentStatus.OnTheWay to "I'm on the way"
                    GigFulfillmentStatus.OnTheWay -> GigFulfillmentStatus.Arrived to "I've arrived"
                    else -> null
                }
            }
            if (viewerIsOwner &&
                (current == GigFulfillmentStatus.Arrived || current == GigFulfillmentStatus.PickedUp)
            ) {
                return GigFulfillmentStatus.InProgress to "Confirm arrival"
            }
            return null
        }

        /**
         * Advance the urgent-task fulfillment status
         * (`POST /api/gigs/:gigId/status`). Role gating is enforced
         * server-side; the panel only ever offers the caller's own next
         * rung.
         */
        fun advanceFulfillment(
            shown: GigActiveStatusResponse,
            status: GigFulfillmentStatus,
        ) {
            val original = gigSnapshot() ?: return
            val actor = currentUserId() ?: return
            if (_fulfillmentActionInFlight.value || _fulfillment.value !== shown || nextFulfillmentAction()?.first != status) return
            val session = checkoutIdentities.scopeMarker()
            fulfillmentRead++
            _fulfillmentActionInFlight.value = true
            viewModelScope.launch {
                try {
                    val confirmed = saveFulfillment(original, actor, session, shown, status)
                    // Our own room update can arrive before the receipt. Recheck the assignment after that read.
                    detailRead?.join()
                    if (currentStepScope(actor, session)) {
                        val saved = confirmed && !refetchInFlight && gigSnapshot()?.sameLiveAssignment(original) == true
                        val message = if (saved) "Status updated." else "Check the latest task before updating your progress."
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast(message, isError = !saved))
                    }
                } finally {
                    _fulfillmentActionInFlight.value = false
                    _fulfillment.value = null
                    silentRefetch()
                }
            }
        }

        private fun GigActiveStatusResponse.matchesShownStep(
            shown: GigActiveStatusResponse,
            current: GigDto,
        ): Boolean =
            this.gigId == current.id && this.gigId == shown.gigId && gigStatus == current.status && gigStatus == shown.gigStatus &&
                fulfillmentStatus == shown.fulfillmentStatus && fulfillmentStatusUpdatedAt == shown.fulfillmentStatusUpdatedAt

        private fun GigDto.sameLiveAssignment(original: GigDto): Boolean =
            sameStartAssignment(this, original) && startedAt == original.startedAt && status == original.status &&
                usesLiveFulfillment() && !acceptedBy.isNullOrBlank()

        private suspend fun saveFulfillment(
            original: GigDto,
            actor: String,
            session: String,
            shown: GigActiveStatusResponse,
            status: GigFulfillmentStatus,
        ): Boolean {
            if (!recheckTaskStep(actor, session)) return false
            val current = gigSnapshot() ?: return false
            if (!current.sameLiveAssignment(original) || _fulfillment.value !== shown) return false
            val revision = detailRevision
            val live = (ownerActionsRepo.activeStatus(gigId) as? NetworkResult.Success)?.data
            val sameStep = live?.matchesShownStep(shown, current) == true && nextFulfillmentAction()?.first == status
            if (!sameStep || !currentStepScope(actor, session) || revision != detailRevision) return false
            val receipt = (ownerActionsRepo.updateFulfillmentStatus(gigId, status) as? NetworkResult.Success)?.data
            val saved = receipt?.gig
            return receipt?.fulfillmentStatus == status.wire && saved?.id == gigId && saved.status == current.status
        }

        /** True when the "Changes" card renders (both roles, assigned/in_progress). */
        fun showChangeOrders(): Boolean {
            val gig = rawGig ?: return false
            val uid = currentUserId() ?: return false
            if (uid != gig.userId && uid != gig.acceptedBy) return false
            return gig.status?.lowercase() in listOf("assigned", "in_progress")
        }

        /**
         * Why a price change can't be proposed or approved on this task, or null when it can. The server refuses
         * every price change for now (`PAID_PRICE_CHANGE_UNAVAILABLE`); the sentence says whether the task has a
         * live payment hold (a payment that isn't canceled or fully refunded). Empty where the price is the poster's:
         * a new price has its own panel there ([GigNewPrice]), so there is nothing to explain.
         */
        fun priceChangeUnavailableReason(): String {
            val gig = rawGig
            if (gig?.hasPostedPrice == true && LaunchFeatures.openGigs) return ""
            val held = gig?.paymentId != null && gig.paymentStatus?.lowercase() !in setOf("canceled", "refunded_full")
            return if (held) {
                "Price changes aren't available once a task has a payment hold."
            } else {
                "Price changes aren't available for this task."
            }
        }

        /** Signed-in viewer id — the Changes card gates per-row actions on it. */
        fun viewerUserId(): String? = currentUserId()

        /** Propose a change order (`POST /change-orders`). */
        fun proposeChangeOrder(
            type: GigChangeOrderType,
            description: String,
            amountChange: Double?,
            timeChangeMinutes: Int?,
            onFailure: (String) -> Unit = {},
            onResult: (Boolean) -> Unit = {},
        ) {
            viewModelScope.launch {
                val result =
                    repo.createChangeOrder(
                        gigId = gigId,
                        type = type.wireValue,
                        description = description,
                        amountChange = amountChange?.takeIf { it != 0.0 },
                        timeChangeMinutes = timeChangeMinutes?.takeIf { it != 0 },
                    )
                when (result) {
                    is NetworkResult.Success -> {
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast("Change request sent"))
                        silentRefetch()
                        onResult(true)
                    }
                    is NetworkResult.Failure -> {
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast(result.error.message, isError = true))
                        onFailure(result.error.message)
                        onResult(false)
                    }
                }
            }
        }

        /** Counterparty approves; price deltas land on the gig server-side. */
        fun approveChangeOrder(orderId: String) = changeOrderAction(orderId, "Change approved") { repo.approveChangeOrder(gigId, orderId) }

        /** Counterparty declines the pending order. */
        fun rejectChangeOrder(orderId: String) = changeOrderAction(orderId, "Change declined") { repo.rejectChangeOrder(gigId, orderId) }

        /** Requester withdraws their own pending order. */
        fun withdrawChangeOrder(orderId: String) =
            changeOrderAction(orderId, "Change request withdrawn") { repo.withdrawChangeOrder(gigId, orderId) }

        private fun changeOrderAction(
            orderId: String,
            successToast: String,
            call: suspend () -> NetworkResult<GigChangeOrderMutationResponse>,
        ) {
            if (_changeOrderActionInFlight.value != null) return
            _changeOrderActionInFlight.value = orderId
            viewModelScope.launch {
                when (val result = call()) {
                    is NetworkResult.Success -> {
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast(successToast))
                    }
                    is NetworkResult.Failure ->
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast(result.error.message, isError = true))
                }
                // Refused too: it may have been answered, taken back or closed meanwhile.
                silentRefetch()
                _changeOrderActionInFlight.value = null
            }
        }

        fun placeBid(
            amount: Double,
            message: String?,
            proposedTime: String? = null,
            onFailure: (NetworkError) -> Unit = {},
            onResult: (Boolean) -> Unit = {},
        ) {
            if (rawGig?.status?.lowercase() != "open" || viewerIsOwner || viewerHasActiveBid()) {
                onResult(false)
                return
            }
            viewModelScope.launch {
                val result =
                    repo.placeBid(
                        gigId = gigId,
                        body =
                            PlaceBidBody(
                                bidAmount = amount,
                                message = message,
                                proposedTime = proposedTime,
                                readKey = formKey,
                            ),
                    )
                when (result) {
                    is NetworkResult.Success -> {
                        load()
                        onResult(true)
                    }
                    is NetworkResult.Failure -> {
                        onFailure(result.error)
                        onResult(false)
                    }
                }
            }
        }

        /**
         * Upload each proof photo via `POST /api/files/upload`, then mark
         * the task completed with the resulting URLs + the optional note.
         * Calls [onResult] with `true` so the Delivery Proof sheet can flip
         * to its SUBMITTED confirmation; refreshes the task on success.
         */
        private val completionUploads = mutableMapOf<String, String>()
        private var completionGeneration = 0L
        private var completionInFlight = false
        private var completionJob: Job? = null

        fun retireDeliveryProof() {
            completionGeneration++
            completionJob?.cancel()
            completionJob = null
            completionInFlight = false
            completionUploads.clear()
        }

        fun submitDeliveryProof(
            photos: List<DeliveryProofPhoto>,
            note: String?,
            onResult: (Boolean) -> Unit = {},
        ) {
            val gig = gigSnapshot()
            val original = deliveryAssignment()
            if (gig == null || original == null || completionInFlight || (original.photoRequired && photos.isEmpty())) {
                onResult(false)
                return
            }
            val actor = original.worker
            val marker = original.session
            val generation = completionGeneration
            completionInFlight = true
            completionJob =
                viewModelScope.launch {
                    var succeeded = false
                    try {
                        if (!bidCheckout.isCurrentReadScope()) {
                            retireDeliveryProof()
                            return@launch
                        }
                        val identity = checkoutIdentities.paymentIdentity() ?: return@launch

                        suspend fun current(): Boolean =
                            completionIsCurrent(identity, actor, marker, gig.id, generation) &&
                                sameStartAssignment(gigSnapshot(), gig) && deliveryAssignment() == original

                        if (!current()) return@launch
                        val urls = deliveryProofUrls(photos, gig.status?.lowercase() == "completed", ::current) ?: return@launch
                        if (!current()) return@launch
                        val result = repo.markCompleted(gigId, note, urls)
                        if (!current()) return@launch
                        if (result is NetworkResult.Success && matchesWorkerReceipt(result.data.gig, actor, note, urls)) {
                            completionUploads.clear()
                            load()
                            succeeded = true
                        }
                    } finally {
                        onResult(finishCompletionAttempt(succeeded, actor, marker, generation))
                    }
                }
        }

        private fun matchesWorkerReceipt(
            receipt: WorkerCompletionReceipt?,
            actor: String,
            note: String?,
            urls: List<String>,
        ): Boolean {
            if (receipt == null) return false
            val sameTask = receipt.id == gigId && receipt.status == "completed" && receipt.acceptedBy == actor
            val expectedNote = note?.take(2000)?.takeIf { it.isNotEmpty() }
            val sameProof = receipt.completionNote == expectedNote && receipt.completionPhotos.orEmpty() == urls
            return sameTask && sameProof && parseEpochMillis(receipt.workerCompletedAt) != null
        }

        private suspend fun completionIsCurrent(
            identity: GigCheckoutIdentity,
            actor: String,
            marker: String,
            taskId: String,
            generation: Long,
            owner: Boolean = false,
        ): Boolean {
            val latest = checkoutIdentities.paymentIdentity()
            val readable = bidCheckout.isCurrentReadScope()
            val sameSession = latest == identity && identity.userId == actor && marker == checkoutIdentities.scopeMarker()
            val sameTask = rawGig?.id == taskId && (if (owner) rawGig?.userId else rawGig?.acceptedBy) == actor
            val sameFrame = generation == completionGeneration && readable && actor == currentUserId()
            return sameSession && sameTask && sameFrame
        }

        private fun finishCompletionAttempt(
            succeeded: Boolean,
            actor: String,
            marker: String,
            generation: Long,
        ): Boolean {
            val ownsAttempt = generation == completionGeneration
            val current = actor == currentUserId() && marker == checkoutIdentities.scopeMarker()
            if (ownsAttempt) {
                completionInFlight = false
                completionJob = null
                if (!current) completionUploads.clear()
            }
            return succeeded && ownsAttempt && current
        }

        private suspend fun deliveryProofUrls(
            photos: List<DeliveryProofPhoto>,
            alreadyCompleted: Boolean,
            current: suspend () -> Boolean,
        ): List<String>? {
            val urls = mutableListOf<String>()
            for (photo in photos) {
                val (bytes, key) =
                    kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) {
                        val snapshot = photo.bytes.copyOf()
                        val hash =
                            java.security.MessageDigest.getInstance("SHA-256").digest(snapshot)
                                .joinToString("") { "%02x".format(it) }
                        snapshot to (photo.filename + "|" + photo.mimeType + "|" + hash)
                    }
                if (!current()) return null
                val saved = completionUploads[key]
                if (saved != null) {
                    urls.add(saved)
                    continue
                }
                if (alreadyCompleted) return null
                val uploaded =
                    filesRepo.uploadFile(
                        filename = photo.filename,
                        mimeType = photo.mimeType,
                        bytes = bytes,
                        fileType = "gig_completion",
                        visibility = "private",
                        gigId = gigId,
                    )
                if (!current()) return null
                if (uploaded !is NetworkResult.Success || uploaded.data.file.url.isBlank()) return null
                completionUploads[key] = uploaded.data.file.url
                urls.add(uploaded.data.file.url)
            }
            if (!current()) return null

            return urls
        }

        /** Returns the gig id wired from `SavedStateHandle`. */
        fun currentGigId(): String = gigId

        // MARK: - P1.C Save / bookmark

        /**
         * Toggle the bookmark optimistically: flip immediately, call the
         * endpoint, revert on failure; [onSettled] is told what happened.
         */
        fun toggleSave(onSettled: (words: String, isError: Boolean) -> Unit = { _, _ -> }) {
            if (saveInFlight) return
            saveInFlight = true
            val target = !_saved.value
            _saved.value = target
            viewModelScope.launch {
                val result = if (target) repo.save(gigId) else repo.unsave(gigId)
                if (result is NetworkResult.Failure) {
                    _saved.value = !target
                    onSettled(if (target) "Couldn't save this task. Try again." else SavedDoor.NOT_REMOVED, true)
                } else {
                    onSettled(if (target) SavedDoor.SAVED else SavedDoor.REMOVED, false)
                }
                saveInFlight = false
            }
        }

        // MARK: - Phase 5 · owner bid actions (work item 1)

        /**
         * Owner accepts a bid from the detail bids panel. Free gigs land
         * immediately; paid gigs return PaymentSheet params and stay in
         * `pending_payment` until `finalize-accept` (same flow as Mailbox
         * A17.6).
         */
        fun acceptBidAsOwner(bidId: String) {
            if (_bidActionInFlight.value != null || !viewerIsOwner) return
            val picked = _bids.value.firstOrNull { it.id == bidId }?.bidderIdentity()?.resolvedDisplayName()
            bidCheckout.start(gigId, bidId, helperName = picked)
        }

        /** Owner counters a pending bid; the row flips to "Countered $X". */
        fun counterBidAsOwner(
            bidId: String,
            amount: Double,
            message: String?,
            onFailure: (String) -> Unit = {},
            onResult: (Boolean) -> Unit = {},
        ) {
            if (_bidActionInFlight.value != null || bidCheckout.state.value.blocksNewBidActions) {
                onResult(false)
                return
            }
            _bidActionInFlight.value = bidId
            viewModelScope.launch {
                when (val result = repo.counterBid(gigId, bidId, amount, message)) {
                    is NetworkResult.Success -> {
                        applyOwnerBidReceipt(result.data.bid)
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast("Counter-offer sent"))
                        _bidActionInFlight.value = null
                        silentRefetch()
                        onResult(true)
                    }
                    is NetworkResult.Failure -> {
                        _bidActionInFlight.value = null
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast(result.error.message, isError = true))
                        onFailure(result.error.message)
                        onResult(false)
                    }
                }
            }
        }

        /** Owner rejects a bid after the confirm step; the row dims. */
        fun rejectBidAsOwner(
            bidId: String,
            done: String = "${viewerOfferWord()} rejected",
        ) {
            if (_bidActionInFlight.value != null || bidCheckout.state.value.blocksNewBidActions) return
            _bidActionInFlight.value = bidId
            viewModelScope.launch {
                when (val result = repo.rejectBid(gigId, bidId)) {
                    is NetworkResult.Success -> {
                        // This endpoint confirms the rejection with a message, not a bid payload.
                        _bids.value = _bids.value.map { if (it.id == bidId) it.copy(status = "rejected") else it }
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast(done))
                        _bidActionInFlight.value = null
                        silentRefetch()
                    }
                    is NetworkResult.Failure -> {
                        _bidActionInFlight.value = null
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast(result.error.message, isError = true))
                    }
                }
            }
        }

        /**
         * Poster withdraws the pending counter-offer they sent — the bid
         * reverts to its original amount and goes back to `pending`, so
         * the row flips from "Countered $X" back to Accept / Counter /
         * Reject. Mirrors RN `OffersPanel.handleWithdrawCounter`
         * (`OffersPanel.tsx:177`). Route `backend/routes/gigs.js:5342`.
         */
        fun withdrawCounterAsOwner(bidId: String) {
            if (_bidActionInFlight.value != null || bidCheckout.state.value.blocksNewBidActions) return
            _bidActionInFlight.value = bidId
            viewModelScope.launch {
                when (val result = ownerActionsRepo.withdrawCounterOffer(gigId, bidId)) {
                    is NetworkResult.Success -> {
                        applyOwnerBidReceipt(result.data.bid)
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast("Counter-offer withdrawn."))
                        _bidActionInFlight.value = null
                        silentRefetch()
                    }
                    is NetworkResult.Failure -> {
                        _bidActionInFlight.value = null
                        _lifecycleEvents.emit(
                            GigLifecycleEvent.Toast(
                                result.error.displayMessage("Failed to withdraw counter"),
                                isError = true,
                            ),
                        )
                    }
                }
            }
        }

        /** Keep confirmed server terms visible when the following list read is unavailable. */
        private fun applyOwnerBidReceipt(receipt: GigBidDto?) {
            if (receipt == null) return
            _bids.value =
                _bids.value.map { bid ->
                    if (bid.id == receipt.id) {
                        receipt.copy(bidder = receipt.bidder ?: bid.bidder, legacyBidder = receipt.legacyBidder ?: bid.legacyBidder)
                    } else {
                        bid
                    }
                }
        }

        // MARK: - Phase 5 · instant accept (work item 3)

        /** Helper claims an instant-accept task; PaymentSheet only when the payload demands it. */
        fun instantAccept() {
            if (!canInstantAccept || _instantAcceptInFlight.value) return
            _instantAcceptInFlight.value = true
            viewModelScope.launch {
                when (val result = repo.instantAccept(gigId)) {
                    is NetworkResult.Success -> {
                        val params = result.data.sheetParams()
                        if (result.data.requiresPaymentSetup == true && !params.clientSecret.isNullOrBlank()) {
                            pendingCheckout = PendingCheckout.InstantAccept
                            _lifecycleEvents.emit(GigLifecycleEvent.PresentPaymentSheet(params))
                        } else {
                            val held = result.data.paymentHeld ?: (result.data.requiresPaymentSetup != true)
                            val price = rawGig?.price
                            val isWaiting = !held && (price ?: 0.0) > 0.0
                            _lifecycleEvents.emit(GigLifecycleEvent.Toast(needNowLine(price, held), isError = isWaiting))
                            _instantAcceptInFlight.value = false
                        }
                        load()
                    }
                    is NetworkResult.Failure -> {
                        _instantAcceptInFlight.value = false
                        refused(result.error)
                    }
                }
            }
        }

        /** Stripe outcome for the lifecycle PaymentSheet (accept-bid / instant-accept). */
        fun onLifecycleCheckoutOutcome(outcome: CheckoutOutcome) {
            val pending = pendingCheckout ?: return
            pendingCheckout = null
            viewModelScope.launch {
                when (pending) {
                    is PendingCheckout.InstantAccept -> {
                        when (outcome) {
                            CheckoutOutcome.Paid ->
                                _lifecycleEvents.emit(GigLifecycleEvent.Toast("Task accepted — it's yours"))
                            CheckoutOutcome.Canceled ->
                                _lifecycleEvents.emit(
                                    GigLifecycleEvent.Toast("Payment setup pending — finish it to start", isError = true),
                                )
                            is CheckoutOutcome.Declined ->
                                _lifecycleEvents.emit(
                                    GigLifecycleEvent.Toast(
                                        outcome.message ?: "Your card was declined.",
                                        isError = true,
                                    ),
                                )
                        }
                        _instantAcceptInFlight.value = false
                    }
                }
                silentRefetch()
            }
        }

        // MARK: - Phase 5 · active task (work item 4)

        // The two arrival actions write the same record. Bind both to the assignment
        // and prior acknowledgement the helper actually saw, without retaining the task.
        data class ArrivalTarget(
            val assignment: Long,
            val actor: String,
            val session: String,
            val expectedAssignment: WorkerAckAssignment,
        )

        private var arrivalSession = 0L
        private var arrivalInFlight = false

        private fun awaitingStart(gig: GigDto): Boolean = gig.status == "assigned" && gig.startedAt.isNullOrEmpty()

        fun arrivalTarget(): ArrivalTarget? {
            val gig = gigSnapshot() ?: return null
            val actor = currentUserId() ?: return null
            if (actor != gig.acceptedBy || !awaitingStart(gig)) return null
            // A new time can be agreed before the first update. Echo every server timestamp at its original precision.
            val expected = WorkerAckAssignment(gig.acceptedAt, gig.workerAckStatus, gig.workerAckUpdatedAt, gig.scheduledStart)
            return ArrivalTarget(arrivalSession, actor, checkoutIdentities.scopeMarker(), expected)
        }

        private suspend fun currentStepScope(
            actor: String,
            session: String,
        ): Boolean =
            bidCheckout.isCurrentReadScope() && checkoutIdentities.paymentIdentity()?.userId == actor &&
                checkoutIdentities.scopeMarker() == session && currentUserId() == actor && !detailPaused

        private suspend fun recheckTaskStep(
            actor: String,
            session: String,
        ): Boolean {
            if (!currentStepScope(actor, session)) {
                if (!detailPaused) load()
                return false
            }
            silentRefetch()
            detailRead?.join()
            return currentStepScope(actor, session) && !refetchInFlight
        }

        private suspend fun currentArrival(target: ArrivalTarget): Boolean =
            currentStepScope(target.actor, target.session) && arrivalSession == target.assignment

        fun workerAck(target: ArrivalTarget) {
            if (target.expectedAssignment.workerAckStatus.isNullOrEmpty()) sendArrival(target, "starting_now")
        }

        fun workerRunningLate(
            target: ArrivalTarget,
            etaMinutes: Int,
            note: String?,
            onResult: (Boolean) -> Unit,
        ) = sendArrival(target, "running_late", etaMinutes, note, onResult)

        private fun sendArrival(
            target: ArrivalTarget,
            status: String,
            etaMinutes: Int? = null,
            note: String? = null,
            onResult: (Boolean) -> Unit = {},
        ) {
            if (arrivalInFlight || target != arrivalTarget() || target.expectedAssignment.workerAckStatus == "running_late") {
                onResult(false)
                return
            }
            arrivalInFlight = true
            viewModelScope.launch {
                try {
                    val saved = saveArrival(target, status, etaMinutes, note)
                    onResult(saved)
                    if (currentArrival(target)) {
                        val message =
                            when {
                                !saved -> "Check the task before sending another update."
                                status == "running_late" -> "Your delay was saved."
                                else -> "Your update was saved."
                            }
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast(message, isError = !saved))
                    }
                } finally {
                    arrivalInFlight = false
                }
            }
        }

        private suspend fun saveArrival(
            target: ArrivalTarget,
            status: String,
            etaMinutes: Int?,
            note: String?,
        ): Boolean {
            // A room event may have been missed while the helper drafted the note.
            if (!currentArrival(target)) return false
            silentRefetch()
            detailRead?.join()
            if (!currentArrival(target) || refetchInFlight || target != arrivalTarget()) return false
            val result = repo.workerAck(gigId, target.expectedAssignment, status, etaMinutes, note)
            if (!currentArrival(target)) return false
            silentRefetch()
            detailRead?.join()
            if (!currentArrival(target) || refetchInFlight || result !is NetworkResult.Success) return false
            val receipt = result.data
            val savedAt = receipt.workerAckUpdatedAt ?: return false
            val gig = gigSnapshot() ?: return false
            val refreshedAt = gig.workerAckUpdatedAt ?: return false
            return receipt.success == true && receipt.workerAckStatus == status &&
                gig.workerAckStatus == status && gig.workerAckEtaMinutes == etaMinutes &&
                runCatching { Instant.parse(refreshedAt) == Instant.parse(savedAt) }.getOrDefault(false)
        }

        private var startSequence = 0L
        private var startAttempt: Long? = null

        private fun sameStartAssignment(
            current: GigDto?,
            original: GigDto,
        ): Boolean =
            current?.id == original.id && current.userId == original.userId &&
                current.acceptedBy == original.acceptedBy && current.acceptedAt == original.acceptedAt &&
                current.paymentId == original.paymentId && current.price == original.price

        private fun matchesStartReceipt(
            receipt: GigDto,
            original: GigDto,
        ): Boolean =
            sameStartAssignment(receipt, original) && receipt.status == "in_progress" &&
                parseEpochMillis(receipt.startedAt) != null

        /** Worker `POST /start` — publish only the current assignment's saved receipt. */
        fun startTask() {
            val gig = rawGig ?: return
            val actor = currentUserId() ?: return
            if (startAttempt != null || gig.status != "assigned" || gig.acceptedBy != actor) return
            val attempt = ++startSequence
            val generation = completionGeneration
            val marker = checkoutIdentities.scopeMarker()
            startAttempt = attempt
            viewModelScope.launch {
                try {
                    val identity = checkoutIdentities.paymentIdentity() ?: return@launch

                    suspend fun current(): Boolean =
                        completionIsCurrent(identity, actor, marker, gig.id, generation) &&
                            startAttempt == attempt && sameStartAssignment(rawGig, gig)
                    if (!current()) return@launch
                    val displayed =
                        StartGigBody(
                            expectedAcceptedAt = gig.acceptedAt,
                            expectedPrice = gig.price,
                            expectedPaymentId = gig.paymentId,
                        )
                    val result = repo.startGig(gigId, displayed)
                    if (!current()) return@launch
                    when (result) {
                        is NetworkResult.Success -> {
                            val receipt = result.data.gig
                            if (matchesStartReceipt(receipt, gig)) {
                                _lifecycleEvents.emit(GigLifecycleEvent.Toast("Task started"))
                                silentRefetch()
                            } else {
                                _lifecycleEvents.emit(
                                    GigLifecycleEvent.Toast(
                                        "Start receipt unavailable. Reopen the task to check its current state.",
                                        isError = true,
                                    ),
                                )
                            }
                        }
                        is NetworkResult.Failure ->
                            _lifecycleEvents.emit(GigLifecycleEvent.Toast(result.error.message, isError = true))
                    }
                } finally {
                    if (startAttempt == attempt) startAttempt = null
                }
            }
        }

        /** Confirm the loaded work only within the original account and screen. */
        private val _confirmingCompletion = MutableStateFlow(false)

        /** True while the owner's confirm-completion request runs. */
        val confirmingCompletion: StateFlow<Boolean> = _confirmingCompletion.asStateFlow()

        /**
         * The check shown before [confirmCompletion]: the worker's name and, while the task's payment is still an
         * authorization hold, the amount that confirming charges.
         */
        fun completionConfirmation(): CompletionConfirmation? {
            val actor = currentUserId() ?: return null
            val gig = gigSnapshot()?.takeIf { ownerCanConfirmCompletion(it, actor) } ?: return null
            val review = gig.completionReview
            val payment = _payment.value?.takeIf { paymentCardMatches(it, gig, assignedPlus = true) }?.payment
            val authorized = payment?.paymentStatus == "authorized"
            val missingPayment = gig.paymentId != null && payment == null
            if (review.isNullOrBlank() || missingPayment || (authorized && payment?.amountTotal == null)) return null
            // The server's review binds the task, assignment, payment, price and submitted work.
            return CompletionConfirmation(
                workerName = Projection.awardWinnerName(gig, _bids.value) ?: "the worker",
                amountCents = payment?.amountTotal?.takeIf { authorized },
                actor = actor,
                session = checkoutIdentities.scopeMarker(),
                review = review,
            )
        }

        fun confirmCompletion(prompt: CompletionConfirmation? = completionConfirmation()) {
            if (prompt == null || completionInFlight || prompt != completionConfirmation()) return
            val actor = prompt.actor
            val review = prompt.review
            val generation = completionGeneration
            val marker = prompt.session
            completionInFlight = true
            _confirmingCompletion.value = true
            completionJob =
                viewModelScope.launch {
                    try {
                        val identity = checkoutIdentities.paymentIdentity() ?: return@launch

                        suspend fun current(): Boolean =
                            completionIsCurrent(identity, actor, marker, gigId, generation, owner = true) &&
                                rawGig?.completionReview == review
                        if (!current() || prompt != completionConfirmation()) return@launch
                        val result = repo.completeGigAsPoster(gigId, review)
                        if (!current()) return@launch
                        when (result) {
                            is NetworkResult.Success -> {
                                val receipt = result.data.gig
                                val confirmed = parseEpochMillis(receipt?.ownerConfirmedAt) != null
                                if (receipt?.id == gigId && receipt.status == "completed" && confirmed) {
                                    _lifecycleEvents.emit(GigLifecycleEvent.Toast("Completion confirmed"))
                                    silentRefetch()
                                } else {
                                    _lifecycleEvents.emit(
                                        GigLifecycleEvent.Toast(
                                            "Confirmation receipt unavailable. Reopen the task to check its current state.",
                                            isError = true,
                                        ),
                                    )
                                }
                            }
                            is NetworkResult.Failure -> {
                                _lifecycleEvents.emit(GigLifecycleEvent.Toast(result.error.message, isError = true))
                                // The bank may have ended the hold: the page then says how to hold the amount again.
                                silentRefetch()
                            }
                        }
                    } finally {
                        _confirmingCompletion.value = false
                        finishCompletionAttempt(false, actor, marker, generation)
                    }
                }
        }

        /** Either party `POST /report-no-show` — cancels the task with an incident. */
        fun reportNoShow(
            description: String?,
            onFailure: (String) -> Unit = {},
            onResult: (Boolean) -> Unit = {},
        ) {
            viewModelScope.launch {
                when (val result = repo.reportNoShow(gigId, description)) {
                    is NetworkResult.Success -> {
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast("No-show reported"))
                        silentRefetch()
                        onResult(true)
                    }
                    is NetworkResult.Failure -> {
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast(result.error.message, isError = true))
                        onFailure(result.error.message)
                        onResult(false)
                    }
                }
            }
        }

        /** "Report a problem" with work marked done: the three days stop, and support answers by email. */
        fun reportProblem(
            message: String,
            onFailure: (String) -> Unit,
            onResult: (Boolean) -> Unit,
        ) = taskStep(onFailure, onResult, { "We have your message and answer by email." }) { extrasRepo.reportProblem(gigId, message) }

        /** "Something went wrong": a person at Pantopus reads it. Sent again with the same [requestId], it stays one case. */
        fun openCase(
            message: String,
            leg: String?,
            requestId: String,
            onFailure: (String) -> Unit,
            onResult: (Boolean) -> Unit,
        ) {
            viewModelScope.launch {
                when (val result = extrasRepo.openCase(gigId, message, leg, requestId)) {
                    is NetworkResult.Success -> {
                        onResult(true)
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast(caseOpenedWords(result.data.now, message)))
                    }
                    is NetworkResult.Failure -> {
                        onFailure(caseFailedWords(result.error))
                        onResult(false)
                    }
                }
                silentRefetch()
            }
        }

        /** A suggestion belongs to the helper and booking shown when the poster opened the sheet. */
        data class NewTimeTarget(
            val assignment: Long,
            val actor: String,
            val session: String,
            val poster: String,
            val helper: String,
            val acceptedAt: String?,
            val previousSuggestion: String?,
        )

        private var suggestingTime = false

        fun newTimeTarget(shown: GigDto? = gigSnapshot()): NewTimeTarget? {
            val task = shown?.takeIf { it == gigSnapshot() && it.id == gigId && awaitingStart(it) } ?: return null
            val actor = currentUserId() ?: return null
            val poster = task.userId?.takeIf { it.isNotBlank() } ?: return null
            val helper = task.acceptedBy?.takeIf { it.isNotBlank() && it != actor } ?: return null
            if ("suggest" !in task.newTime?.can.orEmpty()) return null
            return NewTimeTarget(arrivalSession, actor, checkoutIdentities.scopeMarker(), poster, helper, task.acceptedAt, task.newTime?.id)
        }

        fun canSuggestNewTime(): Boolean = newTimeTarget() != null

        /** Suggests a new time for a booked task. The time they agreed on stands until the helper says yes. */
        fun suggestNewTime(
            target: NewTimeTarget?,
            startIso: String,
            note: String?,
            onFailure: (String) -> Unit,
            onResult: (Boolean) -> Unit,
        ) {
            val check = "Check the latest task before suggesting a new time."
            if (target == null || suggestingTime || target != newTimeTarget()) {
                onFailure(check)
                onResult(false)
                return
            }
            suggestingTime = true
            viewModelScope.launch {
                try {
                    if (!recheckTaskStep(target.actor, target.session) || target != newTimeTarget()) {
                        onFailure(check)
                        onResult(false)
                        return@launch
                    }
                    val result = extrasRepo.suggestNewTime(gigId, startIso, note)
                    val saved = (result as? NetworkResult.Success)?.data?.gig
                    val matches =
                        saved?.id == gigId && saved.status == "assigned" && saved.userId == target.poster &&
                            saved.acceptedBy == target.helper && saved.acceptedAt == target.acceptedAt
                    detailRead?.join()
                    val current = currentStepScope(target.actor, target.session) && !refetchInFlight && arrivalSession == target.assignment
                    if (matches && current) {
                        onResult(true)
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast("Your suggestion is out."))
                    } else {
                        val error = (result as? NetworkResult.Failure)?.error?.message
                        onFailure(if (current) error ?: "We couldn’t confirm your suggestion. Check the task again." else check)
                        onResult(false)
                    }
                    silentRefetch()
                } finally {
                    suggestingTime = false
                }
            }
        }

        /** [answer] to the suggestion [id]: yes, no or withdraw. */
        fun answerNewTime(
            id: String,
            answer: String,
            onFailure: (String) -> Unit,
            onResult: (Boolean) -> Unit,
        ) = taskStep(
            onFailure,
            onResult,
            {
                when (answer) {
                    "yes" -> "The new time counts for both of you."
                    "no" -> "They read that you can’t then."
                    else -> "Taken back."
                }
            },
        ) { extrasRepo.answerNewTime(gigId, id, answer) }

        /** Suggests ending a started task; the other side answers within a day, or support decides. */
        fun suggestEnding(
            reason: String,
            note: String?,
            onFailure: (String) -> Unit,
            onResult: (Boolean) -> Unit,
        ) = taskStep(onFailure, onResult, { "Your suggestion is out." }) { extrasRepo.suggestEnding(gigId, reason, note) }

        /** [answer]: agree, decline or withdraw. */
        fun answerEnding(
            answer: String,
            onFailure: (String) -> Unit,
            onResult: (Boolean) -> Unit,
        ) = taskStep(
            onFailure,
            onResult,
            { over ->
                when (answer) {
                    "agree" -> if (over) "The task has ended. Both of you are told." else "Saved. The task ends in a moment."
                    "decline" -> "Saved. Support looks at it."
                    else -> "Taken back. The task goes on."
                }
            },
        ) { extrasRepo.answerEnding(gigId, answer) }

        /** Sends one step and reads the page again, also after a refusal: the task may have moved on meanwhile. */
        private fun taskStep(
            onFailure: (String) -> Unit,
            onResult: (Boolean) -> Unit,
            done: (over: Boolean) -> String,
            send: suspend () -> NetworkResult<app.pantopus.android.data.api.models.gigs.GigStepResponse>,
        ) {
            viewModelScope.launch {
                when (val result = send()) {
                    is NetworkResult.Success -> {
                        onResult(true)
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast(done(result.data.gig?.status == "cancelled")))
                    }
                    is NetworkResult.Failure -> {
                        onFailure(result.error.message)
                        onResult(false)
                    }
                }
                silentRefetch()
            }
        }

        // MARK: - Phase 5 · reviews (work item 5)

        /** Submit the review draft from the sheet. Returns `true` on success. */
        suspend fun submitGigReview(
            rating: Int,
            comment: String?,
            onFailure: (String) -> Unit = {},
        ): Boolean {
            val target = _reviewState.value as? GigReviewState.Available ?: return false
            val body =
                CreateReviewBody(
                    gigId = gigId,
                    revieweeId = target.revieweeId,
                    rating = rating,
                    comment = comment,
                )
            return when (val result = reviewsRepo.create(body)) {
                is NetworkResult.Success -> {
                    _reviewState.value = GigReviewState.Submitted
                    _lifecycleEvents.emit(GigLifecycleEvent.Toast("Review submitted. Thanks!"))
                    true
                }
                is NetworkResult.Failure -> {
                    _lifecycleEvents.emit(GigLifecycleEvent.Toast(result.error.message, isError = true))
                    onFailure(result.error.message)
                    false
                }
            }
        }

        // MARK: - Phase 5 · report + cancel (work items 6–7)

        /** Flag the gig for moderation (`POST /report`). */
        fun submitReport(
            reason: GigReportReason,
            details: String?,
            onFailure: (String) -> Unit = {},
            onResult: (Boolean) -> Unit = {},
        ) {
            viewModelScope.launch {
                when (val result = repo.reportGig(gigId, reason.wireValue, details)) {
                    is NetworkResult.Success -> {
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast("Report sent — thanks for flagging"))
                        onResult(true)
                    }
                    is NetworkResult.Failure -> {
                        _lifecycleEvents.emit(GigLifecycleEvent.Toast(result.error.message, isError = true))
                        onFailure(result.error.message)
                        onResult(false)
                    }
                }
            }
        }

        /** Owner can cancel while the task is open / assigned / in progress. */

        /**
         * "Cancel task" overflow gate — the poster on a live gig.
         *
         * RN branches here (`gig/[id].tsx:412`): an **open** gig is
         * *closed* (`DELETE /api/gigs/:id`, the row disappears) while an
         * assigned / in-progress one is *cancelled* (`POST /cancel`, fees
         * may apply). [canCloseTask] covers the first branch.
         */
        fun canCancelTask(): Boolean {
            val gig = rawGig ?: return false
            if (!viewerIsOwner) return false
            return gig.status?.lowercase() in listOf("assigned", "in_progress")
        }

        /**
         * "Close task" overflow gate — the poster on a still-open gig.
         * `DELETE /api/gigs/:id` rejects any other status ("Can only
         * delete open gigs", `backend/routes/gigs.js:3755`).
         */
        fun canCloseTask(): Boolean {
            val gig = rawGig ?: return false
            if (!viewerIsOwner) return false
            return gig.status?.lowercase() == "open"
        }

        // MARK: - Pre-start release (reopen bidding / worker self-release)

        /** Overflow gate for "Replace worker" — poster, assigned, pre-start. */
        fun canReplaceWorker(): Boolean {
            val gig = rawGig ?: return false
            // "Cancel this booking" is the same request.
            // A visit asked of one helper in private has nobody else to go to.
            return gig.privateVisit != true && ownerCanReplaceWorker(gig, currentUserId()) && gig.automaticBooking?.cancel == null
        }

        /** Fetch the zone + fee preview when the cancel sheet opens. */
        fun requestCancelPreview() {
            _cancelPreview.value = null
            _cancelPreviewLoading.value = true
            viewModelScope.launch {
                val result = repo.cancellationPreview(gigId)
                if (!bidCheckout.isCurrentReadScope()) return@launch
                when (result) {
                    is NetworkResult.Success -> _cancelPreview.value = result.data
                    is NetworkResult.Failure -> Unit
                }
                _cancelPreviewLoading.value = false
            }
        }

        // MARK: - Phase 5 · realtime (work item 8)

        /**
         * Join the `gig:<id>` room (`backend/socket/chatSocketio.js:246`)
         * and silently refetch on any room event for this gig. Re-emits
         * the join on every reconnect via the connectionState replay.
         */
        fun joinRealtime() {
            if (realtimeJob != null) return
            rooms?.enter(gigId)
            realtimeJob =
                viewModelScope.launch {
                    launch {
                        socket.connectionState.collect { state ->
                            if (state == SocketManager.ConnectionState.Connected) {
                                socket.emit("gig:join", JSONObject().put("gigId", gigId))
                            }
                        }
                    }
                    GIG_ROOM_EVENTS.forEach { event ->
                        launch {
                            socket.eventsOf(event).collect { json ->
                                val target = json.optString("gigId")
                                if (target.isEmpty() || target == gigId) silentRefetch()
                            }
                        }
                    }
                }
        }

        /** Leave the room + stop collecting when the screen goes away. */
        fun leaveRealtime() {
            startAttempt = null
            retireDeliveryProof()
            val followed = realtimeJob != null
            realtimeJob?.cancel()
            realtimeJob = null
            if (rooms == null) {
                socket.emit("gig:leave", JSONObject().put("gigId", gigId))
            } else if (followed) {
                rooms.leave(gigId)
            }
        }

        // MARK: - Tip (Block 3D)

        /** Existing local payment discovery restores the old picker, without admitting a new charge. */
        private suspend fun hasHistoricalTipEntry(gig: GigDto): Boolean {
            val actor = currentUserId() ?: return false
            if (viewerCanTip(gig, actor) || gig.userId != actor || gig.status?.lowercase() != "completed") return false
            val marker = checkoutIdentities.scopeMarker()
            val identity = checkoutIdentities.paymentIdentity() ?: return false
            if (identity.userId != actor || checkoutIdentities.scopeMarker() != marker) return false
            val preview = (paymentsRepo.tipPreview(gig.id) as? NetworkResult.Success)?.data ?: return false
            if (checkoutIdentities.paymentIdentity() != identity || checkoutIdentities.scopeMarker() != marker) return false
            return TipValidation.preview(preview, gig.id, actor, null) &&
                (preview.activeRequestId != null || preview.legacyPaymentId != null)
        }

        /** Each screen opening owns its recovery callbacks; storage survives navigation. */
        fun createTipRecovery(scope: kotlinx.coroutines.CoroutineScope) =
            GigTipRecovery(
                gigId,
                paymentsRepo,
                tipStore,
                scope,
                checkoutIdentities::paymentIdentity,
                checkoutIdentities::scopeMarker,
                checkoutIdentities.changes,
                onReceipt = { silentRefetch() },
            )

        /**
         * Get-or-create the gig chat room, then emit navigation payload. A business's owner and staff open its
         * task's room as the business, headed by the worker (the task before anyone is assigned).
         */
        fun openGigChat() {
            val gig = rawGig ?: return
            // The poster writes to the helper they picked, everybody else to the poster.
            val isPoster = currentUserId()?.let { it == gig.userId } == true
            val poster = gig.posterIdentity().takeUnless { isPoster }
            viewModelScope.launch {
                when (val result = repo.chatRoom(gigId)) {
                    is NetworkResult.Success -> {
                        val asBusinessUserId = result.data.asBusinessUserId?.takeIf { it.isNotBlank() }
                        val name =
                            if (asBusinessUserId == null && isPoster) {
                                Projection.awardWinnerName(gig, _bids.value) ?: gig.title
                            } else if (asBusinessUserId == null) {
                                poster?.resolvedDisplayName() ?: gig.title
                            } else {
                                result.data.workerName ?: gig.title
                            }
                        _openChatEvents.emit(
                            GigOpenChatEvent(
                                roomId = result.data.roomId,
                                displayName = name,
                                initials = Projection.initialsFromName(name),
                                verified = asBusinessUserId == null && poster?.resolvedVerified() == true,
                                asBusinessUserId = asBusinessUserId,
                            ),
                        )
                    }
                    // A blocked person, or no connection: the button says why nothing opens.
                    is NetworkResult.Failure -> _lifecycleEvents.emit(GigLifecycleEvent.Toast(result.error.message, isError = true))
                }
            }
        }

        object Projection {
            /**
             * V2 ("Magic Task") is the default for open gigs. Legacy V1 is
             * used only when `is_v2 == false` or when an awarded terminal
             * state has no explicit V2 flag.
             */
            fun project(
                gig: GigDto,
                bids: List<GigBidDto>,
                canMarkDelivered: Boolean = false,
                canTip: Boolean = false,
                viewerUserId: String? = null,
                canInstantAccept: Boolean = false,
                suppressBidsModule: Boolean = false,
                viewerCanUpdateBid: Boolean = false,
                ownerBidsUnavailable: Boolean = false,
            ): ContentDetailContent {
                val content =
                    if (shouldProjectTaskV2(gig)) {
                        projectTaskV2(
                            gig,
                            bids,
                            canMarkDelivered,
                            canTip,
                            viewerUserId,
                            canInstantAccept,
                            suppressBidsModule,
                            viewerCanUpdateBid,
                        )
                    } else {
                        projectGigV1(gig, bids, canTip, viewerUserId, suppressBidsModule, viewerCanUpdateBid)
                    }
                val current = currentGigDetail(content, gig, viewerUserId, canMarkDelivered, canTip)
                // Launch cut #4 (Open Gigs): no bids to call unavailable.
                return if (ownerBidsUnavailable && gig.status?.lowercase() == "open" && LaunchFeatures.openGigs) {
                    val answers = offerWord(gig.priceStyle, 2, gig.category).replaceFirstChar { it.uppercase() }
                    current.copy(statusPill = current.statusPill?.copy(label = "Open · $answers unavailable"))
                } else {
                    current
                }
            }

            /**
             * The interactive owner bids panel (scroll footer, see
             * [app.pantopus.android.ui.screens.contentdetail.GigLifecycleSections])
             * supersedes the read-only "N bids" module — without this the
             * owner of an open gig sees the same bid list twice.
             */
            fun ownerPanelHandlesBids(
                gig: GigDto,
                viewerIsOwner: Boolean,
            ): Boolean = viewerIsOwner && gig.status?.lowercase() == "open"

            fun posterCounterparty(
                gig: GigDto,
                viewerUserId: String?,
            ): ContentDetailCounterparty? {
                val posterId = gig.userId?.takeIf { it.isNotEmpty() } ?: return null
                val creator = gig.posterIdentity()
                val name = creator?.resolvedDisplayName() ?: "Someone nearby"
                val handle = creator?.resolvedHandle()?.let { "@$it" }
                val showsButton = viewerUserId?.let { it != posterId } ?: true
                return ContentDetailCounterparty(
                    displayName = name,
                    initials = initialsFromName(name),
                    avatarUrl = creator?.resolvedAvatarUrl(),
                    identityKind = null,
                    verified = creator?.resolvedVerified() == true,
                    rating = null,
                    trailing = handle,
                    showsMessageButton = showsButton,
                    userId = posterId,
                )
            }

            fun initialsFromName(name: String): String =
                name.split(" ").take(2).mapNotNull { it.firstOrNull()?.toString() }.joinToString("").uppercase()

            /** `is_v2 == false` → V1; `true` → V2; `null` → V2 unless awarded. */
            private fun shouldProjectTaskV2(gig: GigDto): Boolean {
                if (gig.isV2 == false) return false
                if (gig.isV2 == true) return true
                return !isAwarded(gig)
            }

            /** Poster dock on a completed gig — primary becomes "Send a tip" (3D). */
            val tipDock =
                ContentDetailDock(
                    secondary = ContentDetailDockButton(label = "Message", icon = PantopusIcon.Send),
                    primary = ContentDetailDockButton(label = "Send a tip", icon = PantopusIcon.HandCoins),
                )

            /**
             * The bidder's dock once they already have a live bid — "Place
             * bid" would re-POST and 409, so the primary becomes "Update
             * bid" and the "Your bid" panel below carries Withdraw and the
             * counter responses.
             */
            private fun updateBidDock(gig: GigDto) =
                ContentDetailDock(
                    secondary = ContentDetailDockButton(label = "Message", icon = PantopusIcon.Send),
                    primary =
                        ContentDetailDockButton(
                            label = "Update ${offerWord(gig.priceStyle, category = gig.category)}",
                            icon = PantopusIcon.Pencil,
                        ),
                )

            @Suppress("CyclomaticComplexMethod", "LongParameterList")
            private fun projectTaskV2(
                gig: GigDto,
                bids: List<GigBidDto>,
                canMarkDelivered: Boolean,
                canTip: Boolean = false,
                viewerUserId: String? = null,
                canInstantAccept: Boolean = false,
                suppressBidsModule: Boolean = false,
                viewerCanUpdateBid: Boolean = false,
            ): ContentDetailContent {
                val category = GigsCategory.fromBackendKey(gig.category)
                val bidCount = gig.bidCount ?: bids.size
                // Phase 5 — the owner of an open task gets the interactive
                // bids panel (scroll footer) instead of the read-only module.
                val metaPieces =
                    listOfNotNull(
                        distanceLabel(gig.distanceMiles),
                        relativeAge(gig.createdAt)?.let { if (it == "now") "Just posted" else "posted $it ago" },
                    )
                val openToOffers = isOpenToOffers(gig.payType, gig.acceptedBy)
                val priceLine =
                    if (openToOffers) {
                        openToLabel(gig.priceStyle, gig.category)
                    } else {
                        gig.price?.let { priceLabel(it, gig.payType) }
                    }
                val hero =
                    ContentDetailHero(
                        title = gig.title,
                        categoryChip =
                            ContentDetailCategoryChip(
                                gig.category?.trim()?.takeIf(String::isNotEmpty) ?: category.label,
                                category,
                            ),
                        meta = metaPieces.takeIf { it.isNotEmpty() }?.joinToString(" · "),
                        priceLine = priceLine,
                        priceCaption = if (priceLine != null && !openToOffers) GigPriceCopy.priceCaption(gig) else null,
                    )
                val statStrip = statRows(gig)
                val modules =
                    buildList {
                        if (isForViewer(gig, viewerUserId)) add(awardedModule(gig, bids, viewerUserId))
                        gig.description?.takeIf { it.isNotEmpty() }?.let {
                            add(
                                ContentDetailModule.Description(
                                    id = "desc",
                                    title = "What needs doing",
                                    icon = PantopusIcon.ClipboardList,
                                    body = it,
                                ),
                            )
                        }
                        includedModule(gig)?.let { add(it) }
                        answersModule(gig, isPoster = viewerUserId != null && viewerUserId == gig.userId)?.let { add(it) }
                        addAll(locationModules(gig))
                        locationMapModule(gig)?.let { add(it) }
                        gig.scheduledStart?.takeIf { it.isNotEmpty() }?.let { iso ->
                            add(
                                ContentDetailModule.CaptionedText(
                                    id = "when",
                                    title = "When",
                                    icon = PantopusIcon.Calendar,
                                    label = gig.whenLine(formatScheduledStart(iso)),
                                ),
                            )
                        } ?: gig.deadline?.takeIf { it.isNotEmpty() }?.let { iso ->
                            add(
                                ContentDetailModule.CaptionedText(
                                    id = "by",
                                    title = "By",
                                    icon = PantopusIcon.Calendar,
                                    label = formatScheduledStart(iso),
                                ),
                            )
                        }
                        photoStripModule(gig)?.let { add(it) }
                        if (suppressBidsModule) {
                            // Owner sees the interactive panel below — skip
                            // both the read-only module and the bidder callout.
                        } else if (bidCount > 0 && bids.isNotEmpty()) {
                            add(
                                ContentDetailModule.Bids(
                                    id = "bids",
                                    title = offerCount(gig.priceStyle, bidCount, gig.category),
                                    sub = bidRangeSub(bids),
                                    bids = bids.map { projectBid(it, gig.acceptedBy?.takeIf { id -> id.isNotEmpty() }) },
                                ),
                            )
                        } else if (
                            // Only an open task nobody has bid on yet; a non-owner can't list the
                            // bids, so the count (not the empty list) decides.
                            bidCount == 0 &&
                            gig.status?.lowercase() == "open" &&
                            (viewerUserId == null || viewerUserId != gig.userId)
                        ) {
                            val (title, subtitle) = GigPriceCopy.beFirst(gig)
                            add(
                                ContentDetailModule.Callout(
                                    id = "be-first",
                                    style = ContentDetailModule.Callout.Style.Empty,
                                    tone = ContentDetailModule.Callout.Tone.Dashed,
                                    icon = PantopusIcon.HandCoins,
                                    iconTone = ContentDetailModule.Callout.IconTone.Primary,
                                    title = title,
                                    subtitle = subtitle,
                                ),
                            )
                        }
                    }
                val statusLabel =
                    when {
                        bidCount > 0 -> "Open · ${offerCount(gig.priceStyle, bidCount, gig.category)}"
                        gig.priceStyle == GigPriceStyle.NEED_NOW -> "Open · Need now"
                        else -> "Open · No ${offerWord(gig.priceStyle, 2, gig.category)} yet"
                    }
                // The assigned worker viewing an in-progress task gets the
                // completion affordance (→ Delivery Proof sheet) instead of
                // the bidder dock; everyone else sees "Place bid".
                val statusPill =
                    ContentDetailPill(
                        id = "status",
                        label = if (canMarkDelivered) "In progress" else statusLabel,
                        icon = PantopusIcon.Circle,
                        tone = ContentDetailPill.Tone.Warning,
                    )
                val dock =
                    if (canTip) {
                        tipDock
                    } else if (canMarkDelivered) {
                        ContentDetailDock(
                            secondary = ContentDetailDockButton(label = "Message", icon = PantopusIcon.Send),
                            primary = ContentDetailDockButton(label = "Mark as done", icon = PantopusIcon.CheckCheck),
                        )
                    } else if (canInstantAccept) {
                        // Phase 5 work item 3 — instant-accept primary CTA.
                        ContentDetailDock(
                            secondary = ContentDetailDockButton(label = "Message", icon = PantopusIcon.Send),
                            primary = ContentDetailDockButton(label = GigPriceCopy.acceptLabel(gig), icon = PantopusIcon.Zap),
                        )
                    } else if (viewerCanUpdateBid) {
                        updateBidDock(gig)
                    } else {
                        ContentDetailDock(
                            secondary = ContentDetailDockButton(label = "Message", icon = PantopusIcon.Send),
                            primary = ContentDetailDockButton(label = GigPriceCopy.answerLabel(gig)),
                        )
                    }
                return ContentDetailContent(
                    kind = ContentDetailKind.Gig,
                    statusPill = statusPill,
                    hero = hero,
                    statStrip = statStrip,
                    counterparty = posterCounterparty(gig, viewerUserId),
                    modules = modules,
                    trustCapsules = emptyList(),
                    dock = dock,
                )
            }

            /**
             * A09.1 "Photos · N" strip when the gig carries uploaded
             * attachments. Each tile renders the poster's real attachment;
             * the deterministic gradient keyed off the URL is the loading /
             * failure fallback.
             */
            private fun photoStripModule(gig: GigDto): ContentDetailModule.PhotoStrip? {
                val attachments = gig.attachments?.takeIf { it.isNotEmpty() } ?: return null
                return ContentDetailModule.PhotoStrip(
                    id = "photos",
                    title = "Photos",
                    icon = PantopusIcon.Image,
                    countLabel = "${attachments.size}",
                    tiles =
                        attachments.map { url ->
                            ContentDetailPhotoTile(
                                id = url,
                                gradient = ListingGradient.from(url),
                                icon = PantopusIcon.Image,
                                imageUrl = url,
                            )
                        },
                )
            }

            /**
             * A09.1 bids subheader — "low $X · high $Y" once two or more
             * live bids carry amounts; null otherwise.
             */
            private fun bidRangeSub(bids: List<GigBidDto>): String? {
                val amounts = bids.mapNotNull { it.bidAmount ?: it.amount }
                if (amounts.size < 2) return null
                return "low ${bidAmountLabel(amounts.min())} · high ${bidAmountLabel(amounts.max())}"
            }

            private fun bidAmountLabel(amount: Double): String =
                if (amount % 1.0 == 0.0) "$${amount.toInt()}" else String.format("$%.2f", amount)

            private fun locationModules(gig: GigDto): List<ContentDetailModule> {
                val pickup = gig.pickupAddress?.takeIf { it.isNotEmpty() }
                val dropoff = gig.dropoffAddress?.takeIf { it.isNotEmpty() }
                if (pickup != null && dropoff != null) {
                    return listOf(
                        ContentDetailModule.TwoStop(
                            id = "stops",
                            title = "Pickup → drop-off",
                            icon = PantopusIcon.MapPin,
                            stops =
                                listOf(
                                    ContentDetailModule.TwoStop.Stop(
                                        letter = "A",
                                        tone = ContentDetailModule.TwoStop.StopTone.Primary,
                                        address = pickup,
                                        distance = distanceLabel(gig.distanceMiles),
                                    ),
                                    ContentDetailModule.TwoStop.Stop(
                                        letter = "B",
                                        tone = ContentDetailModule.TwoStop.StopTone.Success,
                                        address = dropoff,
                                        distance = null,
                                    ),
                                ),
                        ),
                    )
                }
                if (pickup != null) {
                    return listOf(
                        ContentDetailModule.DetailRow(
                            id = "where",
                            title = "Where",
                            sectionIcon = PantopusIcon.MapPin,
                            rowIcon = PantopusIcon.MapPin,
                            label = pickup,
                            trailing = distanceLabel(gig.distanceMiles),
                            mapsAddress = pickup,
                        ),
                    )
                }
                val address = unlockedAddress(gig) ?: return emptyList()
                return listOf(
                    ContentDetailModule.DetailRow(
                        id = "where",
                        title = "Where",
                        sectionIcon = PantopusIcon.MapPin,
                        rowIcon = PantopusIcon.MapPin,
                        label = address,
                        mapsAddress = listOfNotNull(address, gig.exactState?.trim()?.takeIf { it.isNotEmpty() }).joinToString(", "),
                    ),
                )
            }

            /** The task's address in words, for its poster and the helper they picked: the server sends it to nobody else. */
            private fun unlockedAddress(gig: GigDto): String? {
                val street = gig.exactAddress?.trim()?.takeIf { it.isNotEmpty() && gig.locationUnlocked == true } ?: return null
                val city = gig.exactCity?.trim().orEmpty()
                return if (city.isEmpty() || street.contains(city, ignoreCase = true)) street else "$street, $city"
            }

            private fun locationMapModule(gig: GigDto): ContentDetailModule.LocationMap? {
                val coordinate = resolveMapCoordinate(gig) ?: return null
                val approximate = gig.locationUnlocked != true
                val footnote =
                    if (approximate) {
                        "Approximate area — the circle covers ~500m around the actual location. Tap to explore."
                    } else {
                        "Tap to pan and zoom the map."
                    }
                return ContentDetailModule.LocationMap(
                    latitude = coordinate.first,
                    longitude = coordinate.second,
                    isApproximate = approximate,
                    footnote = footnote,
                    category = GigsCategory.fromBackendKey(gig.category),
                )
            }

            private fun resolveMapCoordinate(gig: GigDto): Pair<Double, Double>? {
                val lat = gig.latitude ?: gig.location?.latitude ?: gig.approxLocation?.latitude
                val lng = gig.longitude ?: gig.location?.longitude ?: gig.approxLocation?.longitude
                return if (lat != null && lng != null) lat to lng else null
            }

            private fun projectGigV1(
                gig: GigDto,
                bids: List<GigBidDto>,
                canTip: Boolean = false,
                viewerUserId: String? = null,
                suppressBidsModule: Boolean = false,
                viewerCanUpdateBid: Boolean = false,
            ): ContentDetailContent {
                val awarded = isAwarded(gig)
                val bidCount = gig.bidCount ?: bids.size
                val metaPieces =
                    listOfNotNull(
                        distanceLabel(gig.distanceMiles),
                        gig.scheduledStart?.takeIf { it.isNotEmpty() }?.let { formatScheduledStart(it) },
                    )
                val openToOffers = isOpenToOffers(gig.payType, gig.acceptedBy)
                val priceLine =
                    if (openToOffers) {
                        openToLabel(gig.priceStyle, gig.category)
                    } else {
                        gig.price?.let { priceLabel(it, gig.payType) }
                    }
                val hero =
                    ContentDetailHero(
                        title = gig.title,
                        categoryChip = null,
                        meta = metaPieces.takeIf { it.isNotEmpty() }?.joinToString(" · "),
                        priceLine = priceLine,
                        priceCaption = if (openToOffers) null else gigV1PriceCaption(gig, priceLine, awarded),
                    )
                val modules =
                    buildList {
                        if (awarded || isForViewer(gig, viewerUserId)) add(awardedModule(gig, bids, viewerUserId))
                        gig.description?.takeIf { it.isNotEmpty() }?.let {
                            add(ContentDetailModule.Description(id = "desc", title = "Description", icon = null, body = it))
                        }
                        includedModule(gig)?.let { add(it) }
                        answersModule(gig, isPoster = viewerUserId != null && viewerUserId == gig.userId)?.let { add(it) }
                        addAll(locationModules(gig))
                        locationMapModule(gig)?.let { add(it) }
                        if (bids.isNotEmpty() && !suppressBidsModule) {
                            add(
                                ContentDetailModule.Bids(
                                    id = "bids",
                                    title = offerCount(gig.priceStyle, bidCount, gig.category),
                                    sub = if (awarded) "closed" else null,
                                    bids = bids.map { projectBid(it, if (awarded) gig.acceptedBy else null) },
                                ),
                            )
                        }
                    }
                return ContentDetailContent(
                    kind = ContentDetailKind.Gig,
                    statusPill = gigV1StatusPill(awarded),
                    hero = hero,
                    statStrip = emptyList(),
                    counterparty = posterCounterparty(gig, viewerUserId),
                    modules = modules,
                    trustCapsules = emptyList(),
                    dock = gigV1Dock(gig, canTip = canTip, awarded = awarded, viewerCanUpdateBid = viewerCanUpdateBid),
                )
            }

            /** Somebody was picked, and the viewer is one of the two. */
            private fun isForViewer(
                gig: GigDto,
                viewer: String?,
            ): Boolean =
                viewer != null && !gig.acceptedBy.isNullOrEmpty() && !gig.status.equals("cancelled", ignoreCase = true) &&
                    viewer in listOf(gig.acceptedBy, gig.userId)

            private fun awardedModule(
                gig: GigDto,
                bids: List<GigBidDto>,
                viewer: String?,
            ) = ContentDetailModule.Callout(
                id = "awarded",
                style = ContentDetailModule.Callout.Style.Banner,
                tone = ContentDetailModule.Callout.Tone.Success,
                icon = PantopusIcon.Check,
                iconTone = ContentDetailModule.Callout.IconTone.Success,
                title = awardedTitle(gig, bids, viewer),
                subtitle = awardedLine(gig, viewer),
            )

            /** The two who have the task read whose it is; everybody else, that it is taken. */
            private fun awardedTitle(
                gig: GigDto,
                bids: List<GigBidDto>,
                viewer: String?,
            ): String {
                val name = awardWinnerName(gig, bids)
                return when {
                    viewer != null && viewer == gig.acceptedBy -> "You’re the helper"
                    // Pantopus picked, not they: the card under it says how.
                    viewer != null && viewer == gig.userId && gig.automaticBooking != null -> "Your helper is ${name ?: "booked"}"
                    // The name comes with the offers, a moment after the page.
                    viewer != null && viewer == gig.userId -> "You picked ${name ?: "a helper"}"
                    else -> name?.let { "Awarded to $it" } ?: "Awarded"
                }
            }

            private fun awardedLine(
                gig: GigDto,
                viewer: String?,
            ): String {
                val ago = relativeAgo(gig.acceptedAt)
                if (viewer != null && viewer in listOf(gig.acceptedBy, gig.userId)) {
                    return ago?.let { if (gig.automaticBooking != null) "Booked $it" else "Picked $it" }.orEmpty()
                }
                return listOfNotNull(ago, if (gig.hasPostedPrice) "no longer taking offers" else "bidding now closed").joinToString(" · ")
            }

            private fun gigV1StatusPill(awarded: Boolean): ContentDetailPill =
                if (awarded) {
                    ContentDetailPill(
                        id = "status",
                        label = "Awarded",
                        icon = PantopusIcon.Check,
                        tone = ContentDetailPill.Tone.Success,
                    )
                } else {
                    ContentDetailPill(
                        id = "status",
                        label = "Open",
                        icon = PantopusIcon.Circle,
                        tone = ContentDetailPill.Tone.Warning,
                    )
                }

            private fun gigV1Dock(
                gig: GigDto,
                canTip: Boolean,
                awarded: Boolean,
                viewerCanUpdateBid: Boolean = false,
            ): ContentDetailDock =
                when {
                    canTip -> tipDock
                    awarded ->
                        ContentDetailDock(
                            secondary = ContentDetailDockButton(label = "Message", icon = PantopusIcon.Send),
                            primary = ContentDetailDockButton(label = "Bidding closed", icon = PantopusIcon.Lock, enabled = false),
                        )
                    viewerCanUpdateBid -> updateBidDock(gig)
                    else ->
                        ContentDetailDock(
                            secondary = ContentDetailDockButton(label = "Message", icon = PantopusIcon.Send),
                            primary = ContentDetailDockButton(label = GigPriceCopy.answerLabel(gig)),
                        )
                }

            private fun isAwarded(gig: GigDto): Boolean {
                if (gig.acceptedBy.isNullOrEmpty()) return false
                return gig.status in listOf("accepted", "awarded", "completed", "in_progress")
            }

            internal fun awardWinnerName(
                gig: GigDto,
                bids: List<GigBidDto>,
            ): String? {
                val winner = bids.firstOrNull { it.userId == gig.acceptedBy }
                return winner?.bidderIdentity()?.resolvedDisplayName()
            }

            private fun projectBid(
                bid: GigBidDto,
                acceptedBy: String? = null,
            ): ContentDetailBidRow {
                val bidder = bid.bidderIdentity()
                val name = bidder?.resolvedDisplayName() ?: "Bidder"
                val reviewCount = bidder?.reviewCount?.takeIf { it >= 0 }
                val initials =
                    name.split(" ").take(2).mapNotNull { it.firstOrNull()?.toString() }.joinToString("").uppercase()
                val amount = bid.bidAmount ?: bid.amount ?: 0.0
                val amountLabel = bidAmountLabel(amount)
                val won = acceptedBy != null && bid.userId == acceptedBy
                val dimmed = acceptedBy != null && !won
                return ContentDetailBidRow(
                    id = bid.id,
                    initials = initials.ifEmpty { "?" },
                    displayName = name,
                    ratingLine = formattedBidAverage(bidder?.averageRating, reviewCount),
                    amount = amountLabel,
                    verified = bid.hasVerifiedHome(),
                    won = won,
                    dimmed = dimmed,
                    userId = bid.userId?.takeIf { it.isNotEmpty() },
                    paidTaskCount = bid.bidder?.verifiedPaidCount(bid.bidderIsNew),
                    reviewCount = reviewCount,
                )
            }

            private fun priceLabel(
                price: Double,
                payType: String?,
            ): String {
                val base = if (price % 1.0 == 0.0) "$${price.toInt()}" else String.format("$%.2f", price)
                return when (payType) {
                    "hourly" -> "$base / hr"
                    "per_session" -> "$base / session"
                    "per_walk" -> "$base / walk"
                    "per_visit" -> "$base / visit"
                    else -> base
                }
            }

            private fun distanceLabel(miles: Double?): String? {
                if (miles == null) return null
                return when {
                    miles < 0.1 -> "< 0.1 mi"
                    miles < 10 -> String.format("%.1f mi", miles)
                    else -> "${miles.toInt()} mi"
                }
            }

            /** "3m ago", or "just now" under a minute (never "now ago"). */
            private fun relativeAgo(iso: String?): String? = relativeAge(iso)?.let { if (it == "now") "just now" else "$it ago" }

            private fun relativeAge(iso: String?): String? {
                if (iso.isNullOrEmpty()) return null
                return runCatching {
                    val instant = Instant.parse(iso)
                    val seconds = Duration.between(instant, Instant.now()).seconds
                    when {
                        seconds < 60 -> "now"
                        seconds < 3_600 -> "${seconds / 60}m"
                        seconds < 86_400 -> "${seconds / 3_600}h"
                        seconds < 604_800 -> "${seconds / 86_400}d"
                        else -> "${seconds / 604_800}w"
                    }
                }.getOrNull()
            }

            private fun statRows(gig: GigDto): List<ContentDetailStat> {
                val out = mutableListOf<ContentDetailStat>()
                gig.scheduledStart?.takeIf { it.isNotEmpty() }?.let { scheduled ->
                    out.add(ContentDetailStat(formatScheduledDate(scheduled), "fixed date"))
                } ?: gig.scheduleType?.takeIf { it.isNotEmpty() }?.let { schedule ->
                    out.add(
                        ContentDetailStat(
                            schedule.replace('_', ' ').replaceFirstChar { it.uppercase() },
                            "schedule",
                        ),
                    )
                }
                gig.taskArchetype?.takeIf { it.isNotEmpty() }?.let { archetype ->
                    out.add(
                        ContentDetailStat(
                            archetype.replace('_', ' ').replaceFirstChar { it.uppercase() },
                            "type",
                        ),
                    )
                }
                // Launch cut #4 (Open Gigs): the bidding format (instant accept / offers / quotes) isn't shown.
                GigPriceCopy.mode(gig)?.takeIf { LaunchFeatures.openGigs }?.let { out.add(ContentDetailStat(it, "mode")) }
                return out.take(3)
            }

            private fun formatScheduledStart(iso: String): String =
                parseInstant(iso)?.let { instant ->
                    DateTimeFormatter.ofPattern("EEE MMM d · h:mm a")
                        .withZone(ZoneId.systemDefault())
                        .format(instant)
                } ?: iso

            private fun formatScheduledDate(iso: String): String =
                parseInstant(iso)?.let { instant ->
                    DateTimeFormatter.ofPattern("EEE MMM d")
                        .withZone(ZoneId.systemDefault())
                        .format(instant)
                } ?: iso

            private fun parseInstant(iso: String): Instant? = runCatching { Instant.parse(iso) }.getOrNull()
        }
    }

private fun gigV1PriceCaption(
    gig: GigDto,
    priceLine: String?,
    awarded: Boolean,
): String? =
    when {
        priceLine == null -> null
        awarded && !gig.hasPostedPrice -> "winning ${offerWord(gig.priceStyle, category = gig.category)}"
        else -> GigPriceCopy.priceCaption(gig)
    }

/** Whether this helper is reserved, or was, stands beside the bid in the answer. */
private fun GigMyBidResponse.withReservation(): BidDto? =
    bid?.copy(
        reservation = reservation,
        endedReservation = endedReservation ?: bid?.endedReservation,
    )
