@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.homes.claim_ownership

import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.homes.HomeFastVerifyRepository
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.ui.screens.status.waiting_room.WaitingRoomViewModel

/**
 * "Confirm with your ID" for an owner (VERIFY2, SPEC-2 3.4): whether the wizard offers it, and Stripe's page for the
 * owner claim. Offered only for an answer with `version: 2`; without [fastVerify] or the answer, the wizard is today's.
 */
internal class ClaimOwnerCheck(
    private val homeId: String,
    private val homes: HomesRepository,
    private val fastVerify: HomeFastVerifyRepository?,
) {
    /** How the wizard starts for this owner. */
    enum class Start {
        /** "Confirm with your ID" comes before the deed. */
        OFFERED,

        /** The check is running, or its seven days are: the claim's status says where it stands. */
        UNDER_WAY,

        /** The ID is done and a person needs a document: the wizard opens on the upload. */
        DOCUMENT,
    }

    /** What "Continue to Stripe" leads to. */
    sealed interface Page {
        data class Open(
            val event: ClaimOwnershipOutboundEvent,
        ) : Page

        data class Refused(
            val words: String,
        ) : Page
    }

    /** The person's open owner claim, when the server already has one: the ID check goes on it. */
    var claimId: String? = null
        private set

    /** The server answered `version: 2`: the wizard says nothing about other people's claims or ownership here. */
    var confirmsWithoutDocuments: Boolean = false
        private set

    /** Null for today's start: the switch is off, or the ID check can't run here. */
    suspend fun read(): Start? {
        val options = fastVerify?.refresh(homeId)?.takeIf { it.confirmsWithoutDocuments } ?: return null
        confirmsWithoutDocuments = true
        // No owner role or claim here yet: the start is offered, and the server says if the check can't run.
        val owner = options.owner ?: return Start.OFFERED
        claimId = owner.claimId
        return when {
            owner.state in UNDER_WAY -> Start.UNDER_WAY
            owner.state in CAN_CONFIRM && owner.idCheckAvailable -> Start.OFFERED
            owner.state == "person_review" -> Start.DOCUMENT
            else -> null
        }
    }

    /** Stripe's page for [claimId], or the claim's status when Stripe already has everything. */
    suspend fun stripePage(claimId: String): Page =
        when (val result = homes.startClaimIdentityCheck(homeId, claimId)) {
            is NetworkResult.Success -> {
                val url = result.data.verificationUrl?.takeIf(ExternalLinks::isIdentityPage)
                Page.Open(url?.let(ClaimOwnershipOutboundEvent::OpenIdentityPage) ?: ClaimOwnershipOutboundEvent.OpenStatus)
            }
            is NetworkResult.Failure -> Page.Refused(WaitingRoomViewModel.identityFailureMessage(result.error))
        }

    private companion object {
        val CAN_CONFIRM = setOf("can_start", "id_needed")
        val UNDER_WAY = setOf("id_processing", "checking_title", "waiting", "confirmed")
    }
}
