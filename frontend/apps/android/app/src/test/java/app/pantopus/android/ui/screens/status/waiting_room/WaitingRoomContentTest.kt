@file:Suppress("MagicNumber", "PackageNaming")

package app.pantopus.android.ui.screens.status.waiting_room

import androidx.lifecycle.SavedStateHandle
import app.pantopus.android.data.api.models.homes.MyOwnershipClaimsResponse
import app.pantopus.android.data.api.models.homes.OwnershipClaimDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.homes.HomeResidencyProgressRepository
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.data.tenant.TenantRepository
import app.pantopus.android.ui.components.HaloCircleTone
import app.pantopus.android.ui.screens.homes.HomeDashboardAccessFactory
import app.pantopus.android.ui.screens.status.StatusPillTone
import app.pantopus.android.ui.screens.status.StatusStepState
import app.pantopus.android.ui.theme.PantopusIcon
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Mirrors iOS [WaitingRoomContentTests]. Pins the slot output of the A18.4
 * active wait + the "more info requested · review paused" secondary state so
 * design tweaks can't silently drop a required slot, and keeps the copy
 * byte-identical to the iOS twin.
 */
class WaitingRoomContentTest {
    // ── Active wait ───────────────────────────────────────────────────────

    @Test
    fun active_fills_all_required_slots() {
        val content = WaitingRoomContent.active()
        assertEquals("Waiting for approval", content.title)
        // Info-toned, pulsing halo — review isn't done, so not success green.
        assertEquals(HaloCircleTone.Info, content.halo.tone)
        assertEquals(PantopusIcon.Hourglass, content.halo.icon)
        assertTrue(content.halo.isPulsing)
        assertEquals("Under review", content.headline)
        assertTrue(content.subcopy.contains("waiting for a Pantopus reviewer"))
        assertEquals("418 Linden Ave · Apt 3B", content.address)
        assertEquals("CLM-4F2A", content.claimRef)
        assertNull(content.reviewerNote)
        assertEquals(listOf("Submitted", "Under review", "Approved"), content.timeline.map { it.label })
        assertEquals(
            listOf(StatusStepState.Done, StatusStepState.Current, StatusStepState.Pending),
            content.timeline.map { it.state },
        )
        assertEquals("Started 9h ago", content.timeline[1].sub)
        assertFalse(content.timelinePaused)
        assertEquals(StatusPillTone.Primary, content.etaPill.tone)
        assertEquals("We'll notify you when it's decided", content.etaPill.text)
        assertEquals(PantopusIcon.Bell, content.etaPill.icon)
        assertEquals("Manage this claim", content.manageSectionTitle)
        assertEquals("View claim", content.primaryCta.label)
        assertEquals(PantopusIcon.FileText, content.primaryCta.icon)
        assertEquals("Back to home", content.secondaryCta.label)
    }

    @Test
    fun active_inline_actions_are_standard_update_and_danger_cancel() {
        val actions = WaitingRoomContent.active().inlineActions
        assertEquals(listOf("updateEvidence", "verifyByMail", "cancelClaim"), actions.map { it.id })
        assertEquals(listOf("Update evidence", "Verify address by mail", "Cancel claim"), actions.map { it.label })
        assertEquals(listOf(PantopusIcon.FilePlus2, PantopusIcon.Mail, PantopusIcon.XCircle), actions.map { it.icon })
        assertEquals(
            listOf(WaitingRoomActionTone.Standard, WaitingRoomActionTone.Standard, WaitingRoomActionTone.Danger),
            actions.map { it.tone },
        )
        assertEquals(listOf("update_evidence", "verify_postcard", "cancel_claim"), actions.map { it.actionKey })
    }

    // ── More info requested · review paused ───────────────────────────────

    @Test
    fun moreInfo_swaps_halo_headline_and_pause() {
        val content = WaitingRoomContent.moreInfoRequested()
        assertEquals("Waiting for approval", content.title)
        assertEquals(HaloCircleTone.Warning, content.halo.tone)
        assertEquals(PantopusIcon.FileWarning, content.halo.icon)
        assertFalse(content.halo.isPulsing)
        assertEquals("We need one more thing", content.headline)
        assertTrue(content.subcopy.contains("A Pantopus reviewer asked for something"))
        assertEquals("418 Linden Ave · Apt 3B", content.address)
        assertEquals("CLM-4F2A", content.claimRef)
        assertTrue(content.timelinePaused)
        assertEquals(
            listOf(StatusStepState.Done, StatusStepState.Current, StatusStepState.Pending),
            content.timeline.map { it.state },
        )
        assertEquals("Action needed", content.timeline[1].sub)
        assertEquals(StatusPillTone.Warning, content.etaPill.tone)
        assertEquals("Paused · waiting for you", content.etaPill.text)
        assertEquals(PantopusIcon.AlertCircle, content.etaPill.icon)
    }

    @Test
    fun moreInfo_shows_reviewer_note() {
        val note = WaitingRoomContent.moreInfoRequested(note = "Doc please", askedOn = "Oct 30").reviewerNote
        assertNotNull(note)
        assertEquals("Note from Pantopus · Oct 30", note?.eyebrow)
        assertEquals("\u201CDoc please\u201D", note?.body)
    }

    @Test
    fun moreInfo_promotes_update_evidence_to_primary() {
        val actions = WaitingRoomContent.moreInfoRequested().inlineActions
        assertEquals(listOf("updateEvidence", "cancelClaim"), actions.map { it.id })
        assertEquals(
            listOf(WaitingRoomActionTone.Primary, WaitingRoomActionTone.Danger),
            actions.map { it.tone },
        )
        assertEquals(listOf("update_evidence", "cancel_claim"), actions.map { it.actionKey })
    }

    // ── Cross-frame invariants ────────────────────────────────────────────

    @Test
    fun dock_is_constant_across_both_frames() {
        for (content in listOf(WaitingRoomContent.active(), WaitingRoomContent.moreInfoRequested())) {
            assertEquals("view_claim", content.primaryCta.actionKey)
            assertEquals("back_to_home", content.secondaryCta.actionKey)
            assertEquals("Manage this claim", content.manageSectionTitle)
        }
    }

    @Test
    fun state_seeds_the_matching_frame() {
        assertEquals("Under review", WaitingRoomState.Active.content().headline)
        assertEquals("We need one more thing", WaitingRoomState.MoreInfoRequested.content().headline)
        withLoadedClaim("2026-06-12T12:00:00Z") { model ->
            assertEquals(WaitingRoomViewModel.dayCaption("2026-06-12T12:00:00Z"), model.content.value.timeline[0].sub)
            assertNotNull(model.content.value.timeline[0].sub)
            assertNull(model.content.value.timeline[1].sub)
        }
        withLoadedClaim("invalid-date") { model ->
            assertNull(model.content.value.timeline[0].sub)
            assertNull(model.content.value.timeline[1].sub)
        }
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    private fun withLoadedClaim(
        createdAt: String,
        assertion: (WaitingRoomViewModel) -> Unit,
    ) = runTest {
        Dispatchers.setMain(UnconfinedTestDispatcher(testScheduler))
        try {
            val repository = mockk<HomesRepository>()
            coEvery { repository.myOwnershipClaims() } returns
                NetworkResult.Success(
                    MyOwnershipClaimsResponse(
                        listOf(
                            OwnershipClaimDto(
                                id = "claim-1",
                                homeId = "home-1",
                                claimType = "owner",
                                method = "invite",
                                status = "under_review",
                                createdAt = createdAt,
                                updatedAt = "2026-07-18T12:00:00Z",
                            ),
                        ),
                    ),
                )
            coEvery { repository.detail("home-1") } returns NetworkResult.Failure(NetworkError.Forbidden)
            val model =
                WaitingRoomViewModel(
                    repository,
                    mockk<HomeDashboardAccessFactory>(relaxed = true),
                    SavedStateHandle(mapOf(WAITING_ROOM_HOME_ID_KEY to "home-1")),
                    mockk<TenantRepository>(relaxed = true),
                    mockk<HomeResidencyProgressRepository>(relaxed = true),
                )
            model.refresh()
            advanceUntilIdle()
            assertEquals(WaitingRoomPhase.Loaded, model.phase.value)
            assertEquals("CLAIM-1", model.content.value.claimRef)
            assertion(model)
        } finally {
            Dispatchers.resetMain()
        }
    }
}
