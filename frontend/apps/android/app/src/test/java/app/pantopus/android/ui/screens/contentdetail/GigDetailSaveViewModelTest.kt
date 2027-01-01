@file:Suppress("PackageNaming", "FunctionNaming", "MagicNumber")

package app.pantopus.android.ui.screens.contentdetail

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.LaunchFeature
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.core.notifications.GigActiveNotification
import app.pantopus.android.core.notifications.GigActiveNotifier
import app.pantopus.android.data.api.models.gigs.CompleteGigResponse
import app.pantopus.android.data.api.models.gigs.GigBidAcceptResponse
import app.pantopus.android.data.api.models.gigs.GigBidDto
import app.pantopus.android.data.api.models.gigs.GigBidMutationResponse
import app.pantopus.android.data.api.models.gigs.GigBidsResponse
import app.pantopus.android.data.api.models.gigs.GigChangeOrderDto
import app.pantopus.android.data.api.models.gigs.GigChangeOrderMutationResponse
import app.pantopus.android.data.api.models.gigs.GigChangeOrderType
import app.pantopus.android.data.api.models.gigs.GigChangeOrdersResponse
import app.pantopus.android.data.api.models.gigs.GigDetailResponse
import app.pantopus.android.data.api.models.gigs.GigDto
import app.pantopus.android.data.api.models.gigs.GigMyBidResponse
import app.pantopus.android.data.api.models.gigs.GigNewTimeDto
import app.pantopus.android.data.api.models.gigs.GigPaymentDto
import app.pantopus.android.data.api.models.gigs.GigPaymentResponse
import app.pantopus.android.data.api.models.gigs.GigQuestionsResponse
import app.pantopus.android.data.api.models.gigs.GigSaveResponse
import app.pantopus.android.data.api.models.gigs.GigStepDto
import app.pantopus.android.data.api.models.gigs.GigStepResponse
import app.pantopus.android.data.api.models.gigs.MarkCompletedResponse
import app.pantopus.android.data.api.models.gigs.MyGigDto
import app.pantopus.android.data.api.models.gigs.NoShowCheckResponse
import app.pantopus.android.data.api.models.gigs.StartGigBody
import app.pantopus.android.data.api.models.gigs.WorkerAckAssignment
import app.pantopus.android.data.api.models.gigs.WorkerAckResponse
import app.pantopus.android.data.api.models.gigs.WorkerCompletionReceipt
import app.pantopus.android.data.api.models.homes.FileUploadResponse
import app.pantopus.android.data.api.models.offers.MyBidsResponse
import app.pantopus.android.data.api.models.users.UserDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.files.FilesRepository
import app.pantopus.android.data.gigs.GigViewerBidRepository
import app.pantopus.android.data.gigs.GigsRepository
import app.pantopus.android.data.offers.OffersRepository
import app.pantopus.android.data.payments.PaymentsRepository
import app.pantopus.android.data.realtime.SocketManager
import app.pantopus.android.data.reviews.ReviewsRepository
import app.pantopus.android.ui.screens.gigs.authorization.GigAssignedAuthorizationFactory
import app.pantopus.android.ui.screens.gigs.authorization.GigAssignedAuthorizationState
import app.pantopus.android.ui.screens.gigs.checkout.gigIdentityFixture
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * P1.C — save/bookmark toggle on the gig detail: initial state from
 * `viewer_has_saved`, optimistic flip with the matching endpoint, and a
 * revert + error callback on failure.
 */

/**
 * Phase 6b — recording fake for the ongoing active-task notification;
 * keeps the VM tests JVM-only (the real impl talks to NotificationManager).
 */
private class RecordingActiveNotifier : GigActiveNotifier {
    val posted = mutableListOf<GigActiveNotification>()
    val cancelled = mutableListOf<String>()

    override fun post(notification: GigActiveNotification) {
        posted += notification
    }

    override fun cancel(gigId: String) {
        cancelled += gigId
    }
}

// Lifecycle regressions share the existing task/session fixture.
@Suppress("LargeClass")
@OptIn(ExperimentalCoroutinesApi::class)
class GigDetailSaveViewModelTest {
    private val repo: GigsRepository = mockk()
    private val extrasRepo: app.pantopus.android.data.gigs.GigExtrasRepository = mockk()
    private val viewerBidRepo: GigViewerBidRepository = mockk()
    private val ownerActionsRepo: app.pantopus.android.data.gigs.GigOwnerActionsRepository = mockk()
    private val offersRepo: OffersRepository = mockk()
    private val authRepo: AuthRepository = mockk()
    private val filesRepo: FilesRepository = mockk()
    private val paymentsRepo: PaymentsRepository = mockk()
    private val reviewsRepo: ReviewsRepository = mockk()
    private val gigsV2Repo: app.pantopus.android.data.gigs.GigsV2Repository = mockk(relaxed = true)
    private val socket: SocketManager = mockk(relaxed = true)
    private val activeNotifier = RecordingActiveNotifier()
    private val viewModels = mutableListOf<GigDetailViewModel>()

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        val signed =
            AuthRepository.State.SignedIn(
                user = UserDto(id = "viewer-1", email = "v@example.com", displayName = "Viewer", avatarUrl = null),
            )
        every { authRepo.state } returns MutableStateFlow<AuthRepository.State>(signed)
        // Bidder-side lookup: unless a test says otherwise, this viewer has
        // no bid of their own on the gig.
        coEvery { viewerBidRepo.myBid(any()) } returns NetworkResult.Success(GigMyBidResponse(bid = null))
        coEvery { offersRepo.myBids(any()) } returns NetworkResult.Success(MyBidsResponse(bids = emptyList()))
    }

    @After
    fun tearDown() {
        runBlocking {
            val jobs = viewModels.mapNotNull { it.viewModelScope.coroutineContext[Job] }
            jobs.forEach { it.cancel() }
            jobs.joinAll()
        }
        Dispatchers.resetMain()
        LaunchFeatures.overrideForTesting = null
    }

    private fun openGig(savedByUser: Boolean?) =
        GigDto(
            id = "g1",
            title = "Hang shelves",
            userId = "poster-1",
            status = "open",
            savedByUser = savedByUser,
        )

    private fun loadedVm(savedByUser: Boolean?): GigDetailViewModel {
        coEvery { repo.detail("g1") } returns NetworkResult.Success(GigDetailResponse(gig = openGig(savedByUser)))
        coEvery { repo.bids("g1") } returns NetworkResult.Success(GigBidsResponse(bids = emptyList()))
        coEvery { repo.questions("g1") } returns NetworkResult.Success(GigQuestionsResponse(questions = emptyList()))
        val vm =
            GigDetailViewModel(
                repo,
                extrasRepo,
                viewerBidRepo,
                ownerActionsRepo,
                offersRepo,
                authRepo,
                filesRepo,
                paymentsRepo,
                reviewsRepo,
                socket,
                activeNotifier,
                gigsV2Repo,
                SavedStateHandle(mapOf(GigDetailViewModel.GIG_ID_KEY to "g1")),
                checkoutIdentities = gigIdentityFixture(),
                refundFactory = mockk(relaxed = true),
                authorizationFactory = authorizationFactory(),
                stopFactory = mockk(relaxed = true),
                tipStore = mockk(relaxed = true),
                businessTeamRepo = mockk(relaxed = true),
            )
        viewModels.add(vm)
        vm.load()
        return vm
    }

    @Test
    fun initial_saved_state_comes_from_viewer_has_saved() =
        runTest {
            assertTrue(loadedVm(savedByUser = true).saved.value)
            assertFalse(loadedVm(savedByUser = false).saved.value)
            assertFalse(loadedVm(savedByUser = null).saved.value)
        }

    @Test
    fun toggle_save_flips_optimistically_and_posts() =
        runTest {
            coEvery { repo.save("g1") } returns NetworkResult.Success(GigSaveResponse(saved = true))
            val vm = loadedVm(savedByUser = false)
            vm.toggleSave()
            assertTrue(vm.saved.value)
            coVerify(exactly = 1) { repo.save("g1") }
        }

    @Test
    fun toggle_from_saved_calls_unsave() =
        runTest {
            coEvery { repo.unsave("g1") } returns NetworkResult.Success(GigSaveResponse(saved = false))
            val vm = loadedVm(savedByUser = true)
            vm.toggleSave()
            assertFalse(vm.saved.value)
            coVerify(exactly = 1) { repo.unsave("g1") }
        }

    @Test
    fun failed_save_reverts_and_reports() =
        runTest {
            coEvery { repo.save("g1") } returns NetworkResult.Failure(NetworkError.Server(500, null))
            val vm = loadedVm(savedByUser = false)
            var error: String? = null
            vm.toggleSave { words, isError -> if (isError) error = words }
            assertFalse("Optimistic flip must revert on failure", vm.saved.value)
            assertEquals("Couldn't save this task. Try again.", error)
        }

    @Test
    fun failed_unsave_reverts_back_to_saved() =
        runTest {
            coEvery { repo.unsave("g1") } returns NetworkResult.Failure(NetworkError.Server(500, null))
            val vm = loadedVm(savedByUser = true)
            var error: String? = null
            vm.toggleSave { words, isError -> if (isError) error = words }
            assertTrue(vm.saved.value)
            assertEquals("Couldn't take it off Saved. Try again.", error)
        }

    // MARK: - Phase 5 · lifecycle gates (pure)

    @Test
    fun instant_accept_gate() {
        val gig = openGig(savedByUser = false).copy(engagementMode = "instant_accept")
        assertTrue(GigDetailViewModel.viewerCanInstantAccept(gig, "viewer-1"))
        assertFalse("Owner can't self-accept", GigDetailViewModel.viewerCanInstantAccept(gig, "poster-1"))
        assertFalse("Needs instant_accept mode", GigDetailViewModel.viewerCanInstantAccept(gig.copy(engagementMode = "bids"), "viewer-1"))
        assertFalse("Must be open", GigDetailViewModel.viewerCanInstantAccept(gig.copy(status = "assigned"), "viewer-1"))
        assertFalse("Needs a signed-in viewer", GigDetailViewModel.viewerCanInstantAccept(gig, null))
    }

    @Test
    fun active_phase_index_maps_lifecycle() {
        val base = openGig(savedByUser = false)
        assertNull(GigDetailViewModel.activePhaseIndex(base))
        assertEquals(0, GigDetailViewModel.activePhaseIndex(base.copy(status = "assigned")))
        assertEquals(1, GigDetailViewModel.activePhaseIndex(base.copy(status = "in_progress")))
        assertEquals(2, GigDetailViewModel.activePhaseIndex(base.copy(status = "completed")))
        assertEquals(
            3,
            GigDetailViewModel.activePhaseIndex(
                base.copy(status = "completed", ownerConfirmedAt = "2026-06-01T00:00:00Z"),
            ),
        )
    }

    @Test
    fun owner_confirm_and_review_gates() {
        val markedDone = openGig(savedByUser = false).copy(status = "completed", acceptedBy = "worker-9")
        assertTrue(GigDetailViewModel.ownerCanConfirmCompletion(markedDone, "poster-1"))
        assertFalse(GigDetailViewModel.ownerCanConfirmCompletion(markedDone, "worker-9"))
        assertFalse(
            GigDetailViewModel.ownerCanConfirmCompletion(
                markedDone.copy(ownerConfirmedAt = "2026-06-01T00:00:00Z"),
                "poster-1",
            ),
        )
        assertTrue(GigDetailViewModel.viewerCanReview(markedDone, "poster-1"))
        assertTrue(GigDetailViewModel.viewerCanReview(markedDone, "worker-9"))
        assertFalse(GigDetailViewModel.viewerCanReview(markedDone, "stranger"))
        assertFalse(GigDetailViewModel.viewerCanReview(markedDone.copy(status = "open"), "poster-1"))
        // The share link must sit on the domain the app actually claims —
        // pantopus.com, per the manifest's autoVerify filter.
        assertEquals("https://pantopus.com/gigs/g1", GigDetailViewModel.shareUrl("g1"))
    }

    // MARK: - Phase 5 · owner bids panel + instant accept (flows)

    private fun ownerOpenGigVm(bids: List<GigBidDto>): GigDetailViewModel {
        val gig = openGig(savedByUser = false).copy(userId = "viewer-1")
        coEvery { repo.detail("g1") } returns NetworkResult.Success(GigDetailResponse(gig = gig))
        coEvery { repo.bids("g1") } returns NetworkResult.Success(GigBidsResponse(bids = bids))
        coEvery { repo.questions("g1") } returns NetworkResult.Success(GigQuestionsResponse(questions = emptyList()))
        val vm =
            GigDetailViewModel(
                repo,
                extrasRepo,
                viewerBidRepo,
                ownerActionsRepo,
                offersRepo,
                authRepo,
                filesRepo,
                paymentsRepo,
                reviewsRepo,
                socket,
                activeNotifier,
                gigsV2Repo,
                SavedStateHandle(mapOf(GigDetailViewModel.GIG_ID_KEY to "g1")),
                checkoutIdentities = gigIdentityFixture(),
                refundFactory = mockk(relaxed = true),
                authorizationFactory = authorizationFactory(),
                stopFactory = mockk(relaxed = true),
                tipStore = mockk(relaxed = true),
                businessTeamRepo = mockk(relaxed = true),
            )
        viewModels.add(vm)
        vm.load()
        return vm
    }

    @Test
    fun owner_open_gig_exposes_raw_bids_and_hides_static_module() =
        runTest {
            val vm = ownerOpenGigVm(bids = listOf(GigBidDto(id = "b1", userId = "u2", bidAmount = 40.0)))
            assertEquals(1, vm.bids.value.size)
            assertTrue(vm.viewerIsOwner())
            val content = (vm.state.value as ContentDetailUiState.Loaded).content
            assertTrue(
                "Owner sees the interactive panel instead of the read-only module",
                content.modules.none { it is ContentDetailModule.Bids },
            )
        }

    @Test
    fun accept_bid_paid_path_presents_payment_sheet_then_finalizes() =
        runTest {
            val vm = ownerOpenGigVm(bids = listOf(GigBidDto(id = "b1", userId = "u2", bidAmount = 40.0)))
            coEvery { repo.acceptBid("g1", "b1") } returns
                NetworkResult.Success(
                    GigBidAcceptResponse(
                        bid = GigBidDto(id = "b1", gigId = "g1", status = "pending_payment"),
                        requiresPaymentSetup = true, clientSecret = "cs_test", publishableKey = "pk", paymentIntentId = "pi_test",
                        amountCents = 4000, currency = "usd",
                    ),
                )
            coEvery { repo.finalizeAcceptBid("g1", "b1") } returns
                NetworkResult.Success(GigBidAcceptResponse(bid = GigBidDto(id = "b1", gigId = "g1", status = "accepted")))
            val events = mutableListOf<GigLifecycleEvent>()
            backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) {
                vm.lifecycleEvents.toList(events)
            }
            vm.acceptBidAsOwner("b1")
            val presentation = checkNotNull(vm.bidCheckout.state.value.presentation)
            vm.bidCheckout.onSheetResult(
                presentation.token,
                app.pantopus.android.ui.screens.settings.payments.CheckoutOutcome.Paid,
            )
            coVerify(exactly = 1) { repo.finalizeAcceptBid("g1", "b1") }
        }

    @Test
    fun counter_and_reject_hit_their_endpoints() =
        runTest {
            val vm = ownerOpenGigVm(bids = listOf(GigBidDto(id = "b1", userId = "u2", bidAmount = 40.0)))
            coEvery { repo.counterBid("g1", "b1", 55.0, "msg") } returns
                NetworkResult.Success(GigBidMutationResponse())
            var counterOk = false
            vm.counterBidAsOwner("b1", 55.0, "msg") { counterOk = it }
            assertTrue(counterOk)
            coVerify(exactly = 1) { repo.counterBid("g1", "b1", 55.0, "msg") }

            coEvery { repo.rejectBid("g1", "b1") } returns NetworkResult.Success(GigBidMutationResponse())
            vm.rejectBidAsOwner("b1")
            coVerify(exactly = 1) { repo.rejectBid("g1", "b1") }
        }

    @Test
    fun instant_accept_calls_endpoint_and_reloads() =
        runTest {
            // Instant accept is Open Gigs (launch cut #4): with it off, nobody but the poster gets a dock on an open task.
            LaunchFeatures.overrideForTesting = setOf(LaunchFeature.OPEN_GIGS)
            val gig = openGig(savedByUser = false).copy(engagementMode = "instant_accept")
            coEvery { repo.detail("g1") } returns NetworkResult.Success(GigDetailResponse(gig = gig))
            coEvery { repo.bids("g1") } returns NetworkResult.Success(GigBidsResponse(bids = emptyList()))
            coEvery { repo.questions("g1") } returns NetworkResult.Success(GigQuestionsResponse(questions = emptyList()))
            coEvery { repo.instantAccept("g1") } returns
                NetworkResult.Success(app.pantopus.android.data.api.models.gigs.GigInstantAcceptResponse())
            val vm =
                GigDetailViewModel(
                    repo,
                    extrasRepo,
                    viewerBidRepo,
                    ownerActionsRepo,
                    offersRepo,
                    authRepo,
                    filesRepo,
                    paymentsRepo,
                    reviewsRepo,
                    socket,
                    activeNotifier,
                    gigsV2Repo,
                    SavedStateHandle(mapOf(GigDetailViewModel.GIG_ID_KEY to "g1")),
                    checkoutIdentities = gigIdentityFixture(),
                    refundFactory = mockk(relaxed = true),
                    authorizationFactory = authorizationFactory(),
                    stopFactory = mockk(relaxed = true),
                    tipStore = mockk(relaxed = true),
                    businessTeamRepo = mockk(relaxed = true),
                )
            viewModels.add(vm)
            vm.load()
            assertTrue(vm.canInstantAccept())
            val content = (vm.state.value as ContentDetailUiState.Loaded).content
            assertEquals("Accept this task", content.dock.primary.label)
            vm.instantAccept()
            coVerify(exactly = 1) { repo.instantAccept("g1") }
        }

    // MARK: - Phase 5b · lifecycle completers

    private fun authorizationFactory(): GigAssignedAuthorizationFactory =
        mockk {
            every { create(any(), any()) } returns
                mockk(relaxed = true) {
                    coEvery { isCurrentReadScope() } returns true
                    every { state } returns MutableStateFlow(GigAssignedAuthorizationState())
                }
        }

    private fun assignedGig(
        acceptedBy: String,
        ownerId: String = "poster-1",
    ) = GigDto(
        id = "g1",
        title = "Hang shelves",
        paymentId = "11111111-1111-4111-8111-111111111111",
        userId = ownerId,
        status = "assigned",
        acceptedBy = acceptedBy,
    )

    private fun lifecycleVm(
        gig: GigDto,
        noShowCanReport: Boolean = false,
        checkoutIdentity: () -> Pair<String, String?>? = { "u1" to "test-session" },
        changeOrders: List<GigChangeOrderDto> = emptyList(),
        payment: NetworkResult<GigPaymentResponse> =
            NetworkResult.Success(
                GigPaymentResponse(
                    payment =
                        GigPaymentDto(
                            id = gig.paymentId,
                            gigId = gig.id,
                            payerId = gig.userId,
                            payeeId = gig.acceptedBy,
                            amountTotal = 5_000,
                            amountSubtotal = 5_000,
                        ),
                ),
            ),
    ): GigDetailViewModel {
        coEvery { repo.detail("g1") } returns NetworkResult.Success(GigDetailResponse(gig = gig))
        coEvery { repo.bids("g1") } returns NetworkResult.Success(GigBidsResponse(bids = emptyList()))
        coEvery { repo.questions("g1") } returns NetworkResult.Success(GigQuestionsResponse(questions = emptyList()))
        coEvery { repo.noShowCheck("g1") } returns NetworkResult.Success(NoShowCheckResponse(canReport = noShowCanReport))
        coEvery { repo.changeOrders("g1") } returns
            NetworkResult.Success(GigChangeOrdersResponse(changeOrders = changeOrders))
        coEvery { repo.gigPayment("g1") } returns payment
        // Completed gigs resolve the review affordance; failure falls back.
        coEvery { reviewsRepo.myPending() } returns NetworkResult.Failure(NetworkError.Server(500, null))
        val vm =
            GigDetailViewModel(
                repo,
                extrasRepo,
                viewerBidRepo,
                ownerActionsRepo,
                offersRepo,
                authRepo,
                filesRepo,
                paymentsRepo,
                reviewsRepo,
                socket,
                activeNotifier,
                gigsV2Repo,
                SavedStateHandle(mapOf(GigDetailViewModel.GIG_ID_KEY to "g1")),
                checkoutIdentities = gigIdentityFixture(checkoutIdentity),
                refundFactory = mockk(relaxed = true),
                authorizationFactory = authorizationFactory(),
                stopFactory = mockk(relaxed = true),
                tipStore = mockk(relaxed = true),
                businessTeamRepo = mockk(relaxed = true),
            )
        viewModels.add(vm)
        vm.load()
        return vm
    }

    @Test
    fun changed_screen_identity_shows_reopen_error_without_fetching_new_account_data() =
        runTest {
            var identity: Pair<String, String?>? = "u1" to "session-1"
            val vm = lifecycleVm(openGig(savedByUser = false), checkoutIdentity = { identity })
            assertTrue(vm.state.value is ContentDetailUiState.Loaded)
            identity = "u2" to "session-2"
            vm.silentRefetch()
            assertTrue(vm.state.value is ContentDetailUiState.Error)
            coVerify(exactly = 1) { repo.detail("g1") }
            vm.bidCheckout.start("g1", "b1")
            coVerify(exactly = 0) { repo.acceptBid(any(), any()) }
        }

    @Test
    fun anonymous_and_legacy_session_reads_still_load_without_payment_admission() =
        runTest {
            for (identity in listOf(null, "u1" to null)) {
                val vm = lifecycleVm(openGig(savedByUser = false), checkoutIdentity = { identity })
                assertTrue(vm.state.value is ContentDetailUiState.Loaded)
                vm.bidCheckout.start("g1", "b1")
                assertEquals(app.pantopus.android.ui.screens.gigs.checkout.GigBidCheckoutPhase.Idle, vm.bidCheckout.state.value.phase)
            }
            coVerify(exactly = 0) { repo.acceptBid(any(), any()) }
        }

    @Test
    fun worker_running_late_gate_and_endpoint() =
        runTest {
            val acceptedAt = "2026-09-15T12:00:00.123456+00:00"
            val scheduledStart = "2026-09-15T14:00:00.654321Z"
            val gig = assignedGig(acceptedBy = "viewer-1").copy(acceptedAt = acceptedAt, scheduledStart = scheduledStart)
            val expected = WorkerAckAssignment(acceptedAt, null, null, scheduledStart)
            val vm = lifecycleVm(gig, checkoutIdentity = { "viewer-1" to "worker-session" })
            val panel = vm.activeTask.value!!
            assertTrue("Assigned worker may flag running late", panel.showRunningLate)
            assertFalse(panel.runningLate)

            val savedAt = "2026-09-15T13:00:00Z"
            val saved = gig.copy(workerAckStatus = "running_late", workerAckUpdatedAt = savedAt, workerAckEtaMinutes = 25)
            coEvery { repo.detail("g1") } returnsMany
                listOf(NetworkResult.Success(GigDetailResponse(gig)), NetworkResult.Success(GigDetailResponse(saved)))
            coEvery { repo.workerAck("g1", expected, "running_late", 25, "stuck in traffic") } returns
                NetworkResult.Success(WorkerAckResponse(success = true, workerAckStatus = "running_late", workerAckUpdatedAt = savedAt))
            var ok = false
            vm.workerRunningLate(vm.arrivalTarget()!!, 25, "stuck in traffic") { ok = it }
            assertTrue(ok)
            coVerify(exactly = 1) { repo.workerAck("g1", expected, "running_late", 25, "stuck in traffic") }
        }

    @Test
    fun late_badge_surfaces_for_worker_and_owner() =
        runTest {
            val lateWorkerSide =
                lifecycleVm(
                    assignedGig(acceptedBy = "viewer-1")
                        .copy(workerAckStatus = "running_late", workerAckEtaMinutes = 30),
                ).activeTask.value!!
            assertTrue(lateWorkerSide.runningLate)
            assertEquals(30, lateWorkerSide.lateEtaMinutes)
            assertFalse("Already flagged — hide the secondary", lateWorkerSide.showRunningLate)
            assertFalse("running_late isn't the started chip", lateWorkerSide.acked)

            val lateOwnerSide =
                lifecycleVm(
                    assignedGig(acceptedBy = "worker-9", ownerId = "viewer-1")
                        .copy(workerAckStatus = "running_late", workerAckEtaMinutes = 45),
                ).activeTask.value!!
            assertTrue("Owner sees the late badge too", lateOwnerSide.runningLate)
            assertEquals(45, lateOwnerSide.lateEtaMinutes)
            assertFalse("Owner never gets the worker buttons", lateOwnerSide.showRunningLate)
        }

    @Test
    fun owner_payment_card_loads_and_silently_hides_on_failure() =
        runTest {
            val gig = assignedGig(acceptedBy = "worker-9", ownerId = "viewer-1")
            val vm =
                lifecycleVm(
                    gig,
                    payment =
                        NetworkResult.Success(
                            GigPaymentResponse(
                                payment =
                                    GigPaymentDto(
                                        id = gig.paymentId,
                                        gigId = gig.id,
                                        payerId = gig.userId,
                                        payeeId = gig.acceptedBy,
                                        amountTotal = 7_000,
                                        amountSubtotal = 7_000,
                                        tipAmount = 500,
                                    ),
                            ),
                        ),
                )
            assertEquals(7_000, vm.payment.value?.payment?.amountTotal)

            val failVm = lifecycleVm(gig, payment = NetworkResult.Failure(NetworkError.Server(500, null)))
            assertNull("Card hides silently on failure", failVm.payment.value)
        }

    /** What they get after the fee, and until when it is held, are sentences of their own (`helperMoney`). */
    @Test
    fun worker_gets_no_payment_card() =
        runTest {
            val vm = lifecycleVm(assignedGig(acceptedBy = "viewer-1"))
            assertNull(vm.payment.value)
        }

    @Test
    fun payer_refund_entry_opens_only_the_exact_owned_payment() =
        runTest {
            val gig = assignedGig(acceptedBy = "worker-9", ownerId = "viewer-1")
            val payment =
                GigPaymentDto(
                    id = "11111111-1111-4111-8111-111111111111",
                    gigId = "g1",
                    payerId = "viewer-1",
                    payeeId = "worker-9",
                    amountTotal = 1000,
                    currency = "usd",
                )
            val vm = lifecycleVm(gig, payment = NetworkResult.Success(GigPaymentResponse(payment)))
            assertTrue(vm.canOpenRefunds())
            vm.openRefunds()
            verify(exactly = 1) { vm.refunds.open("g1", payment) }
            for (invalid in listOf(payment.copy(payerId = "other"), payment.copy(gigId = "other"), payment.copy(id = null))) {
                val invalidVm = lifecycleVm(gig, payment = NetworkResult.Success(GigPaymentResponse(invalid)))
                assertFalse(invalidVm.canOpenRefunds())
                invalidVm.openRefunds()
                verify(exactly = 0) { invalidVm.refunds.open(any(), any()) }
            }
        }

    @Test
    fun change_orders_load_and_actions_hit_endpoints() =
        runTest {
            val pending =
                GigChangeOrderDto(
                    id = "co1",
                    requestedBy = "poster-1",
                    type = "price_increase",
                    description = "Extra shelf",
                    amountChange = 15.0,
                    status = "pending",
                )
            val vm = lifecycleVm(assignedGig(acceptedBy = "viewer-1"), changeOrders = listOf(pending))
            assertTrue(vm.showChangeOrders())
            assertEquals(listOf("co1"), vm.changeOrders.value.map { it.id })

            coEvery { repo.approveChangeOrder("g1", "co1") } returns
                NetworkResult.Success(GigChangeOrderMutationResponse())
            vm.approveChangeOrder("co1")
            coVerify(exactly = 1) { repo.approveChangeOrder("g1", "co1") }

            coEvery { repo.rejectChangeOrder("g1", "co1") } returns
                NetworkResult.Success(GigChangeOrderMutationResponse())
            vm.rejectChangeOrder("co1")
            coVerify(exactly = 1) { repo.rejectChangeOrder("g1", "co1") }

            coEvery { repo.withdrawChangeOrder("g1", "co1") } returns
                NetworkResult.Success(GigChangeOrderMutationResponse())
            vm.withdrawChangeOrder("co1")
            coVerify(exactly = 1) { repo.withdrawChangeOrder("g1", "co1") }

            coEvery {
                repo.createChangeOrder("g1", "timeline_extension", "Need one more hour", null, 60)
            } returns NetworkResult.Success(GigChangeOrderMutationResponse())
            var proposed = false
            vm.proposeChangeOrder(GigChangeOrderType.TimelineExtension, "Need one more hour", null, 60) {
                proposed = it
            }
            assertTrue(proposed)
        }

    @Test
    fun worker_no_show_affordance_when_check_allows() =
        runTest {
            val vm = lifecycleVm(assignedGig(acceptedBy = "viewer-1"), noShowCanReport = true)
            assertTrue("Worker-side no-show mirrors the owner gating", vm.activeTask.value!!.showNoShow)

            val tooEarly = lifecycleVm(assignedGig(acceptedBy = "viewer-1"), noShowCanReport = false)
            assertFalse(tooEarly.activeTask.value!!.showNoShow)
        }

    // MARK: - Phase 6b · ongoing active-task notification

    @Test
    fun active_notification_phase_lines() {
        val base = assignedGig(acceptedBy = "worker-9")
        assertEquals("Assigned — waiting for worker", GigDetailViewModel.activeNotificationLine(base))
        assertEquals(
            "Worker on the way",
            GigDetailViewModel.activeNotificationLine(base.copy(workerAckStatus = "starting_now")),
        )
        assertEquals(
            "Running ~20 min late",
            GigDetailViewModel.activeNotificationLine(
                base.copy(workerAckStatus = "running_late", workerAckEtaMinutes = 20),
            ),
        )
        assertEquals("In progress", GigDetailViewModel.activeNotificationLine(base.copy(status = "in_progress")))
        assertEquals(
            "Marked done — confirm completion",
            GigDetailViewModel.activeNotificationLine(base.copy(status = "completed")),
        )
        assertNull(
            "Owner-confirmed completion resolves the notification",
            GigDetailViewModel.activeNotificationLine(
                base.copy(status = "completed", ownerConfirmedAt = "2026-06-01T00:00:00Z"),
            ),
        )
        assertNull(GigDetailViewModel.activeNotificationLine(base.copy(status = "cancelled")))
        assertNull(GigDetailViewModel.activeNotificationLine(base.copy(status = "open")))
    }

    @Test
    fun active_notification_posts_for_participants_on_load() =
        runTest {
            lifecycleVm(assignedGig(acceptedBy = "viewer-1"))
            val posted = activeNotifier.posted.last()
            assertEquals("g1", posted.gigId)
            assertEquals("Hang shelves", posted.title)
            assertEquals("Assigned — waiting for worker", posted.phaseLine)
            assertTrue(activeNotifier.cancelled.isEmpty())
        }

    @Test
    fun active_notification_updates_on_phase_transitions() =
        runTest {
            lifecycleVm(
                assignedGig(acceptedBy = "viewer-1").copy(workerAckStatus = "starting_now"),
            )
            assertEquals("Worker on the way", activeNotifier.posted.last().phaseLine)

            lifecycleVm(
                assignedGig(acceptedBy = "viewer-1")
                    .copy(workerAckStatus = "running_late", workerAckEtaMinutes = 20),
            )
            assertEquals("Running ~20 min late", activeNotifier.posted.last().phaseLine)

            lifecycleVm(assignedGig(acceptedBy = "viewer-1").copy(status = "in_progress"))
            assertEquals("In progress", activeNotifier.posted.last().phaseLine)

            lifecycleVm(
                assignedGig(acceptedBy = "worker-9", ownerId = "viewer-1").copy(status = "completed"),
            )
            assertEquals("Marked done — confirm completion", activeNotifier.posted.last().phaseLine)
        }

    @Test
    fun active_notification_cancels_when_resolved_or_not_participant() =
        runTest {
            // Owner-confirmed completion → cancel.
            lifecycleVm(
                assignedGig(acceptedBy = "worker-9", ownerId = "viewer-1")
                    .copy(status = "completed", ownerConfirmedAt = "2026-06-01T00:00:00Z"),
            )
            assertEquals(listOf("g1"), activeNotifier.cancelled)
            assertTrue(activeNotifier.posted.isEmpty())

            // Cancelled task → cancel.
            lifecycleVm(assignedGig(acceptedBy = "worker-9", ownerId = "viewer-1").copy(status = "cancelled"))
            assertEquals(2, activeNotifier.cancelled.size)

            // Bystander on someone else's assigned task → never posted.
            lifecycleVm(assignedGig(acceptedBy = "worker-9", ownerId = "poster-1"))
            assertEquals(3, activeNotifier.cancelled.size)
            assertTrue(activeNotifier.posted.isEmpty())
        }

    // MARK: - Phase 6b · a new time

    private fun bookedWithNewTime(
        state: String,
        vararg can: String,
    ) = assignedGig(acceptedBy = "worker-9", ownerId = "viewer-1")
        .copy(newTime = GigNewTimeDto(id = "n1", state = state, mine = true, line = "You suggested another day.", can = can.toList()))

    @Test
    fun a_new_time_is_suggested_and_answered_where_the_server_offers_it() =
        runTest {
            val vm = lifecycleVm(bookedWithNewTime("asked", "suggest", "withdraw"), checkoutIdentity = { "viewer-1" to "test-session" })
            assertTrue(vm.canSuggestNewTime())
            coEvery { extrasRepo.suggestNewTime("g1", "2026-07-01T16:00:00Z", "running behind") } returns
                NetworkResult.Success(GigStepResponse(GigStepDto("g1", "assigned", userId = "viewer-1", acceptedBy = "worker-9")))
            coEvery { extrasRepo.answerNewTime("g1", "n1", "withdraw") } returns NetworkResult.Success(GigStepResponse())
            var ok = 0
            vm.suggestNewTime(vm.newTimeTarget(), "2026-07-01T16:00:00Z", "running behind", onFailure = {}) { if (it) ok++ }
            vm.answerNewTime("n1", "withdraw", onFailure = {}) { if (it) ok++ }
            assertEquals(2, ok)
        }

    @Test
    fun a_new_time_that_is_refused_says_why() =
        runTest {
            val unavailable = lifecycleVm(assignedGig(acceptedBy = "worker-9", ownerId = "viewer-1"))
            assertFalse(unavailable.canSuggestNewTime())
            var refused = false
            unavailable.suggestNewTime(unavailable.newTimeTarget(), "2026-07-01T16:00:00Z", null, onFailure = {}) { refused = !it }
            assertTrue(refused)
            coVerify(exactly = 0) { extrasRepo.suggestNewTime("g1", any(), null) }

            val vm = lifecycleVm(bookedWithNewTime("asked", "suggest"), checkoutIdentity = { "viewer-1" to "test-session" })
            assertTrue(vm.canSuggestNewTime())
            coEvery { extrasRepo.suggestNewTime("g1", any(), null) } returns
                NetworkResult.Failure(NetworkError.ClientError(400, """{"error":"Pick a time that is still ahead."}"""))
            var ok = true
            var said: String? = null
            vm.suggestNewTime(vm.newTimeTarget(), "2026-07-01T16:00:00Z", null, onFailure = { said = it }) { ok = it }
            assertFalse(ok)
            assertEquals("Pick a time that is still ahead.", said)
        }

    @Test
    fun realtime_room_events_include_rescheduled() {
        assertTrue(GigDetailViewModel.GIG_ROOM_EVENTS.contains("gig:rescheduled"))
    }

    private fun deliveryPhoto() = DeliveryProofPhoto("photo-one", "synthetic proof".toByteArray(), "work.jpg", "image/jpeg")

    private fun uploadedProof(suffix: String = "one") =
        NetworkResult.Success(FileUploadResponse("Uploaded", FileUploadResponse.FileRef("file-$suffix", "https://proof.test/$suffix.jpg")))

    @Test
    fun owner_confirmation_sends_the_loaded_review() =
        runTest {
            val gig =
                assignedGig(acceptedBy = "worker-9", ownerId = "viewer-1")
                    .copy(status = "completed", completionReview = "original-loaded-review")
            coEvery { paymentsRepo.tipPreview("g1") } returns NetworkResult.Failure(NetworkError.Server(503, null))
            val vm = lifecycleVm(gig, checkoutIdentity = { "viewer-1" to "owner-session" })
            coEvery { repo.completeGigAsPoster("g1", "original-loaded-review") } returns NetworkResult.Success(CompleteGigResponse())
            vm.confirmCompletion()
            coVerify(exactly = 1) { repo.completeGigAsPoster("g1", "original-loaded-review") }
        }

    private fun ownerConfirmationVm(identity: () -> Pair<String, String?>? = { "viewer-1" to "owner-session" }): GigDetailViewModel {
        coEvery { paymentsRepo.tipPreview("g1") } returns NetworkResult.Failure(NetworkError.Server(503, null))
        return lifecycleVm(
            assignedGig(acceptedBy = "worker-9", ownerId = "viewer-1").copy(status = "completed", completionReview = "owner-review"),
            checkoutIdentity = identity,
        )
    }

    private fun startGigFixture() = assignedGig(acceptedBy = "viewer-1").copy(acceptedAt = "2026-09-15T12:00:00Z")

    @Test
    fun start_invalid_receipts_do_not_report_success_or_refresh() =
        runTest {
            val gig = startGigFixture()
            val receipt = gig.copy(status = "in_progress", startedAt = "2026-09-15T12:01:00Z")
            val invalid =
                listOf(
                    receipt.copy(id = "other"),
                    receipt.copy(acceptedBy = "other"),
                    receipt.copy(status = "assigned"),
                    receipt.copy(startedAt = "invalid"),
                    receipt.copy(startedAt = null),
                    receipt.copy(acceptedAt = "2026-09-15T13:00:00Z"),
                    receipt.copy(paymentId = "other-payment"),
                    receipt.copy(userId = "other-owner"),
                    receipt.copy(price = 99.0),
                )
            val vm = lifecycleVm(gig, checkoutIdentity = { "viewer-1" to "worker-session" })
            val events = mutableListOf<GigLifecycleEvent>()
            backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { vm.lifecycleEvents.toList(events) }
            invalid.forEach { bad ->
                coEvery { repo.startGig("g1", any()) } returns NetworkResult.Success(GigDetailResponse(bad))
                vm.startTask()
            }
            assertFalse(events.contains(GigLifecycleEvent.Toast("Task started")))
            coVerify(exactly = 1) { repo.detail("g1") }
        }

    @Test
    fun start_sends_the_displayed_assignment_terms() =
        runTest {
            val gig = startGigFixture().copy(price = 25.0, paymentId = "pay-1")
            val vm = lifecycleVm(gig, checkoutIdentity = { "viewer-1" to "worker-session" })
            coEvery { repo.startGig("g1", any()) } returns
                NetworkResult.Success(GigDetailResponse(gig.copy(status = "in_progress", startedAt = "2026-09-15T12:01:00Z")))
            vm.startTask()
            coVerify(exactly = 1) {
                repo.startGig(
                    "g1",
                    StartGigBody(expectedAcceptedAt = "2026-09-15T12:00:00Z", expectedPrice = 25.0, expectedPaymentId = "pay-1"),
                )
            }
        }

    @Test
    fun start_duplicate_pending_tap_sends_one_request() =
        runTest {
            val gig = startGigFixture()
            val vm = lifecycleVm(gig, checkoutIdentity = { "viewer-1" to "worker-session" })
            val reply = CompletableDeferred<NetworkResult<GigDetailResponse>>()
            coEvery { repo.startGig("g1", any()) } coAnswers { reply.await() }
            vm.startTask()
            vm.startTask()
            reply.complete(NetworkResult.Success(GigDetailResponse(gig.copy(status = "in_progress", startedAt = "2026-09-15T12:01:00Z"))))
            coVerify(exactly = 1) { repo.startGig("g1", any()) }
        }

    @Test
    fun start_late_session_reply_does_not_report_or_refresh() =
        runTest {
            var identity: Pair<String, String?>? = "viewer-1" to "worker-session"
            val gig = startGigFixture()
            val vm = lifecycleVm(gig, checkoutIdentity = { identity })
            val events = mutableListOf<GigLifecycleEvent>()
            backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { vm.lifecycleEvents.toList(events) }
            val reply = CompletableDeferred<NetworkResult<GigDetailResponse>>()
            coEvery { repo.startGig("g1", any()) } coAnswers { reply.await() }
            vm.startTask()
            identity = "viewer-1" to "replacement-session"
            reply.complete(NetworkResult.Success(GigDetailResponse(gig.copy(status = "in_progress", startedAt = "2026-09-15T12:01:00Z"))))
            assertTrue(events.isEmpty())
            coVerify(exactly = 1) { repo.detail("g1") }
        }

    @Test
    fun start_departure_retires_pending_reply() =
        runTest {
            val gig = startGigFixture()
            val vm = lifecycleVm(gig, checkoutIdentity = { "viewer-1" to "worker-session" })
            val events = mutableListOf<GigLifecycleEvent>()
            backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { vm.lifecycleEvents.toList(events) }
            val reply = CompletableDeferred<NetworkResult<GigDetailResponse>>()
            coEvery { repo.startGig("g1", any()) } coAnswers { reply.await() }
            vm.startTask()
            vm.leaveRealtime()
            reply.complete(NetworkResult.Success(GigDetailResponse(gig.copy(status = "in_progress", startedAt = "2026-09-15T12:01:00Z"))))
            assertTrue(events.isEmpty())
            coVerify(exactly = 1) { repo.detail("g1") }
        }

    @Test
    fun start_reassignment_retires_the_old_reply() =
        runTest {
            val gig = startGigFixture()
            val vm = lifecycleVm(gig, checkoutIdentity = { "viewer-1" to "worker-session" })
            val events = mutableListOf<GigLifecycleEvent>()
            backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { vm.lifecycleEvents.toList(events) }
            val reply = CompletableDeferred<NetworkResult<GigDetailResponse>>()
            coEvery { repo.startGig("g1", any()) } coAnswers { reply.await() }
            vm.startTask()
            coEvery { repo.detail("g1") } returns NetworkResult.Success(GigDetailResponse(gig.copy(acceptedAt = "2026-09-15T13:00:00Z")))
            vm.load()
            reply.complete(NetworkResult.Success(GigDetailResponse(gig.copy(status = "in_progress", startedAt = "2026-09-15T12:01:00Z"))))
            assertTrue(events.isEmpty())
            coVerify(exactly = 2) { repo.detail("g1") }
        }

    @Test
    fun start_current_receipt_reports_success_and_refreshes() =
        runTest {
            val gig = startGigFixture()
            val vm = lifecycleVm(gig, checkoutIdentity = { "viewer-1" to "worker-session" })
            val events = mutableListOf<GigLifecycleEvent>()
            backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { vm.lifecycleEvents.toList(events) }
            coEvery {
                repo.startGig("g1", any())
            } returns NetworkResult.Success(GigDetailResponse(gig.copy(status = "in_progress", startedAt = "2026-09-15T12:01:00Z")))
            vm.startTask()
            assertEquals(listOf(GigLifecycleEvent.Toast("Task started")), events)
            coVerify(exactly = 2) { repo.detail("g1") }
        }

    @Test
    fun start_failed_request_can_retry_the_saved_receipt() =
        runTest {
            val gig = startGigFixture()
            val vm = lifecycleVm(gig, checkoutIdentity = { "viewer-1" to "worker-session" })
            val events = mutableListOf<GigLifecycleEvent>()
            backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { vm.lifecycleEvents.toList(events) }
            coEvery { repo.startGig("g1", any()) } returns NetworkResult.Failure(NetworkError.Server(503, "Retry"))
            vm.startTask()
            coEvery {
                repo.startGig("g1", any())
            } returns NetworkResult.Success(GigDetailResponse(gig.copy(status = "in_progress", startedAt = "2026-09-15T12:01:00Z")))
            vm.startTask()
            assertEquals(1, events.count { it == GigLifecycleEvent.Toast("Task started") })
            coVerify(exactly = 2) { repo.startGig("g1", any()) }
            coVerify(exactly = 2) { repo.detail("g1") }
        }

    @Test
    fun start_old_failure_cannot_release_a_new_assignment_request() =
        runTest {
            val gig = startGigFixture()
            val vm = lifecycleVm(gig, checkoutIdentity = { "viewer-1" to "worker-session" })
            val events = mutableListOf<GigLifecycleEvent>()
            backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { vm.lifecycleEvents.toList(events) }
            val oldReply = CompletableDeferred<NetworkResult<GigDetailResponse>>()
            val currentReply = CompletableDeferred<NetworkResult<GigDetailResponse>>()
            coEvery { repo.startGig("g1", any()) } coAnswers { oldReply.await() }
            vm.startTask()
            val replacement = gig.copy(acceptedAt = "2026-09-15T13:00:00Z")
            coEvery { repo.detail("g1") } returns NetworkResult.Success(GigDetailResponse(replacement))
            vm.load()
            coEvery { repo.startGig("g1", any()) } coAnswers { currentReply.await() }
            vm.startTask()
            oldReply.complete(NetworkResult.Failure(NetworkError.Server(503, "Old failure")))
            vm.startTask()
            coVerify(exactly = 2) { repo.startGig("g1", any()) }
            assertTrue(events.isEmpty())
            currentReply.complete(
                NetworkResult.Success(GigDetailResponse(replacement.copy(status = "in_progress", startedAt = "2026-09-15T13:01:00Z"))),
            )
            assertEquals(listOf(GigLifecycleEvent.Toast("Task started")), events)
        }

    @Test
    fun owner_missing_receipt_does_not_report_success() =
        runTest {
            val vm = ownerConfirmationVm()
            val events = mutableListOf<GigLifecycleEvent>()
            backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { vm.lifecycleEvents.toList(events) }
            coEvery { repo.completeGigAsPoster("g1", "owner-review") } returns NetworkResult.Success(CompleteGigResponse())
            vm.confirmCompletion()
            assertFalse(events.contains(GigLifecycleEvent.Toast("Completion confirmed")))
            coVerify(exactly = 1) { repo.detail("g1") }
        }

    @Test
    fun owner_late_session_reply_does_not_report_or_refresh() =
        runTest {
            var identity: Pair<String, String?>? = "viewer-1" to "owner-session"
            val vm = ownerConfirmationVm { identity }
            val events = mutableListOf<GigLifecycleEvent>()
            backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { vm.lifecycleEvents.toList(events) }
            val reply = CompletableDeferred<NetworkResult<CompleteGigResponse>>()
            coEvery { repo.completeGigAsPoster("g1", "owner-review") } coAnswers { reply.await() }
            vm.confirmCompletion()
            identity = "viewer-1" to "replacement-session"
            reply.complete(NetworkResult.Success(CompleteGigResponse()))
            assertTrue(events.isEmpty())
            coVerify(exactly = 1) { repo.detail("g1") }
        }

    @Test
    fun owner_duplicate_pending_tap_sends_one_confirmation() =
        runTest {
            val vm = ownerConfirmationVm()
            val reply = CompletableDeferred<NetworkResult<CompleteGigResponse>>()
            coEvery { repo.completeGigAsPoster("g1", "owner-review") } coAnswers { reply.await() }
            vm.confirmCompletion()
            vm.confirmCompletion()
            reply.complete(NetworkResult.Success(CompleteGigResponse()))
            coVerify(exactly = 1) { repo.completeGigAsPoster("g1", "owner-review") }
        }

    @Test
    fun owner_departure_retires_pending_confirmation() =
        runTest {
            val vm = ownerConfirmationVm()
            val events = mutableListOf<GigLifecycleEvent>()
            backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { vm.lifecycleEvents.toList(events) }
            val reply = CompletableDeferred<NetworkResult<CompleteGigResponse>>()
            coEvery { repo.completeGigAsPoster("g1", "owner-review") } coAnswers { reply.await() }
            vm.confirmCompletion()
            vm.leaveRealtime()
            reply.complete(NetworkResult.Success(CompleteGigResponse()))
            assertTrue(events.isEmpty())
            coVerify(exactly = 1) { repo.detail("g1") }
        }

    @Test
    fun owner_current_receipt_reports_success_and_refreshes() =
        runTest {
            val vm = ownerConfirmationVm()
            val events = mutableListOf<GigLifecycleEvent>()
            backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { vm.lifecycleEvents.toList(events) }
            val receipt = MyGigDto(id = "g1", title = "Existing task", status = "completed", ownerConfirmedAt = "2026-09-15T12:00:00Z")
            coEvery { repo.completeGigAsPoster("g1", "owner-review") } returns NetworkResult.Success(CompleteGigResponse(gig = receipt))
            vm.confirmCompletion()
            assertEquals(listOf(GigLifecycleEvent.Toast("Completion confirmed")), events)
            coVerify(exactly = 2) { repo.detail("g1") }
        }

    private fun deliveryVm(
        identity: () -> Pair<String, String?>? = { "u1" to "proof-session" },
        status: String = "in_progress",
    ): GigDetailViewModel {
        every { authRepo.state } returns
            MutableStateFlow<AuthRepository.State>(
                AuthRepository.State.SignedIn(
                    UserDto(id = "u1", email = "proof@example.invalid", displayName = "Worker", avatarUrl = null),
                ),
            )
        coEvery { filesRepo.uploadFile(any(), any(), any(), any(), any(), "g1") } returns uploadedProof()
        coEvery { repo.markCompleted(any(), any(), any()) } coAnswers {
            NetworkResult.Success(completedProof(secondArg(), thirdArg()))
        }
        return lifecycleVm(assignedGig(acceptedBy = "u1").copy(status = status), checkoutIdentity = identity)
    }

    private suspend fun submitProof(
        vm: GigDetailViewModel,
        photos: List<DeliveryProofPhoto>,
    ): Boolean {
        val response = CompletableDeferred<Boolean>()
        vm.submitDeliveryProof(photos, "Original note") { response.complete(it) }
        return response.await()
    }

    private fun completedProof(
        note: String? = "Original note",
        urls: List<String> = listOf("https://proof.test/one.jpg"),
    ): MarkCompletedResponse =
        MarkCompletedResponse(
            gig = WorkerCompletionReceipt("g1", "completed", "u1", "2026-09-15T12:00:00Z", note, urls),
        )

    @Test
    fun empty_completion_receipt_cannot_report_delivery_submitted() =
        runTest {
            val vm = deliveryVm()
            coEvery { repo.markCompleted(any(), any(), any()) } returns NetworkResult.Success(MarkCompletedResponse())
            assertFalse(submitProof(vm, listOf(deliveryPhoto())))
        }

    @Test
    fun mismatched_completion_receipts_preserve_uploads_for_retry() =
        runTest {
            val receipt = requireNotNull(completedProof().gig)
            val invalid =
                listOf(
                    receipt.copy(id = "other"),
                    receipt.copy(status = "in_progress"),
                    receipt.copy(acceptedBy = "other"),
                    receipt.copy(workerCompletedAt = null),
                    receipt.copy(workerCompletedAt = "invalid"),
                    receipt.copy(completionNote = "Different note"),
                    receipt.copy(completionPhotos = listOf("other")),
                )
            invalid.forEach { changed ->
                // A successful retry reloads the assignment. Start each independent
                // mismatch on a loaded task, then retry on that same view model.
                val vm = deliveryVm()
                try {
                    coEvery { repo.markCompleted(any(), any(), any()) } returnsMany
                        listOf(
                            NetworkResult.Success(MarkCompletedResponse(gig = changed)),
                            NetworkResult.Success(completedProof()),
                        )
                    val photos = listOf(deliveryPhoto())
                    assertFalse(submitProof(vm, photos))
                    assertTrue(submitProof(vm, photos))
                } finally {
                    // The successful save schedules a detail refresh. Finish this
                    // assignment before the next one reconfigures the same repositories.
                    vm.viewModelScope.coroutineContext[Job]?.cancelAndJoin()
                }
            }
            coVerify(exactly = invalid.size) { filesRepo.uploadFile(any(), any(), any(), "gig_completion", "private", "g1") }
            coVerify(exactly = invalid.size * 2) { repo.markCompleted("g1", "Original note", listOf("https://proof.test/one.jpg")) }
        }

    @Test
    fun worker_completion_response_decodes_the_existing_saved_proof_fields() {
        val adapter = com.squareup.moshi.Moshi.Builder().build().adapter(MarkCompletedResponse::class.java)
        val response =
            adapter.fromJson(
                """
                {"gig":{"id":"g1","status":"completed","accepted_by":"u1",
                "worker_completed_at":"2026-09-15T12:00:00Z","completion_note":"Original note",
                "completion_photos":["https://proof.test/one.jpg"]}}
                """.trimIndent(),
            )
        assertEquals(completedProof(), response)
        assertEquals(null, adapter.fromJson("{}")?.gig)
    }

    @Test
    fun worker_receipt_preserves_the_existing_server_note_limit() =
        runTest {
            val vm = deliveryVm()
            val note = "🙂".repeat(1001)
            coEvery { repo.markCompleted(any(), any(), any()) } returns NetworkResult.Success(completedProof(note = note.take(2000)))
            val result = CompletableDeferred<Boolean>()
            vm.submitDeliveryProof(listOf(deliveryPhoto()), note) { result.complete(it) }
            assertTrue(result.await())
        }

    @Test
    fun delivery_proof_retry_reuses_the_original_upload() =
        runTest {
            val vm = deliveryVm()
            coEvery { repo.markCompleted(any(), any(), any()) } returnsMany
                listOf(
                    NetworkResult.Failure(NetworkError.Server(503, null)), NetworkResult.Success(completedProof()),
                )
            val photos = listOf(deliveryPhoto())
            assertFalse(submitProof(vm, photos))
            assertTrue(submitProof(vm, photos))
            coVerify(exactly = 1) { filesRepo.uploadFile(any(), any(), any(), "gig_completion", "private", "g1") }
            coVerify(exactly = 2) { repo.markCompleted("g1", "Original note", listOf("https://proof.test/one.jpg")) }
        }

    @Test
    fun partial_delivery_upload_keeps_the_first_file_for_retry() =
        runTest {
            val vm = deliveryVm()
            coEvery { filesRepo.uploadFile(any(), any(), any(), any(), any(), "g1") } returnsMany
                listOf(
                    uploadedProof(), NetworkResult.Failure(NetworkError.Server(503, null)), uploadedProof("two"),
                )
            val photos = listOf(deliveryPhoto(), DeliveryProofPhoto("two", "second proof".toByteArray(), "two.jpg", "image/jpeg"))
            assertFalse(submitProof(vm, photos))
            coVerify(exactly = 0) { repo.markCompleted(any(), any(), any()) }
            assertTrue(submitProof(vm, photos))
            coVerify(exactly = 3) { filesRepo.uploadFile(any(), any(), any(), any(), any(), "g1") }
            coVerify(
                exactly = 1,
            ) { repo.markCompleted("g1", "Original note", listOf("https://proof.test/one.jpg", "https://proof.test/two.jpg")) }
        }

    @Test
    fun late_delivery_upload_cannot_submit_after_identity_change() =
        runTest {
            var identity: Pair<String, String?>? = "u1" to "proof-session"
            val vm = deliveryVm(identity = { identity })
            val started = CompletableDeferred<Unit>()
            val held = CompletableDeferred<NetworkResult<FileUploadResponse>>()
            coEvery { filesRepo.uploadFile(any(), any(), any(), any(), any(), "g1") } coAnswers {
                started.complete(Unit)
                held.await()
            }
            val result = CompletableDeferred<Boolean>()
            vm.submitDeliveryProof(listOf(deliveryPhoto()), null) { result.complete(it) }
            started.await()
            identity = "u2" to "other-session"
            held.complete(uploadedProof())
            assertFalse(result.await())
            coVerify(exactly = 0) { repo.markCompleted(any(), any(), any()) }
        }

    @Test
    fun delivery_departure_and_duplicate_submit_do_not_create_another_request() =
        runTest {
            val vm = deliveryVm()
            val started = CompletableDeferred<Unit>()
            val held = CompletableDeferred<NetworkResult<FileUploadResponse>>()
            coEvery { filesRepo.uploadFile(any(), any(), any(), any(), any(), "g1") } coAnswers {
                started.complete(Unit)
                held.await()
            }
            val result = CompletableDeferred<Boolean>()
            vm.submitDeliveryProof(listOf(deliveryPhoto()), null) { result.complete(it) }
            started.await()
            assertFalse(submitProof(vm, listOf(deliveryPhoto())))
            vm.retireDeliveryProof()
            held.complete(uploadedProof())
            assertFalse(result.await())
            coVerify(exactly = 1) { filesRepo.uploadFile(any(), any(), any(), any(), any(), "g1") }
            coVerify(exactly = 0) { repo.markCompleted(any(), any(), any()) }
        }

    @Test
    fun changed_photo_bytes_with_same_picker_id_get_a_new_upload() =
        runTest {
            val vm = deliveryVm()
            val uploads = listOf(uploadedProof(), uploadedProof("changed"))
            coEvery { filesRepo.uploadFile(any(), any(), any(), any(), any(), "g1") } returnsMany uploads
            coEvery { repo.markCompleted(any(), any(), any()) } returnsMany
                listOf(
                    NetworkResult.Failure(NetworkError.Server(503, null)),
                    NetworkResult.Success(completedProof(urls = listOf("https://proof.test/changed.jpg"))),
                )
            val photo = deliveryPhoto()
            assertFalse(submitProof(vm, listOf(photo)))
            photo.bytes[0] = 1
            assertTrue(submitProof(vm, listOf(photo)))
            coVerify(exactly = 2) { filesRepo.uploadFile(any(), any(), any(), any(), any(), "g1") }
            coVerify(exactly = 1) { repo.markCompleted("g1", "Original note", listOf("https://proof.test/changed.jpg")) }
        }

    @Test
    fun completed_cold_entry_does_not_upload_replacement_proof() =
        runTest {
            val vm = deliveryVm(status = "completed")
            assertFalse(submitProof(vm, listOf(deliveryPhoto())))
            coVerify(exactly = 0) { filesRepo.uploadFile(any(), any(), any(), any(), any(), "g1") }
            coVerify(exactly = 0) { repo.markCompleted(any(), any(), any()) }
        }

    @Test
    fun missing_upload_reference_does_not_mark_work_complete() =
        runTest {
            val vm = deliveryVm()
            coEvery { filesRepo.uploadFile(any(), any(), any(), any(), any(), "g1") } returns
                NetworkResult.Success(FileUploadResponse("Uploaded", FileUploadResponse.FileRef("file-one", "")))
            assertFalse(submitProof(vm, listOf(deliveryPhoto())))
            coVerify(exactly = 0) { repo.markCompleted(any(), any(), any()) }
        }

    @Test
    fun late_completion_response_cannot_refresh_a_replacement_session() =
        runTest {
            var identity: Pair<String, String?>? = "u1" to "proof-session"
            val vm = deliveryVm(identity = { identity })
            val started = CompletableDeferred<Unit>()
            val held = CompletableDeferred<NetworkResult<MarkCompletedResponse>>()
            coEvery { repo.markCompleted(any(), any(), any()) } coAnswers {
                started.complete(Unit)
                held.await()
            }
            val result = CompletableDeferred<Boolean>()
            vm.submitDeliveryProof(listOf(deliveryPhoto()), null) { result.complete(it) }
            started.await()
            identity = "u2" to "replacement"
            held.complete(NetworkResult.Success(MarkCompletedResponse()))
            assertFalse(result.await())
            coVerify(exactly = 1) { repo.detail("g1") }
        }
}
