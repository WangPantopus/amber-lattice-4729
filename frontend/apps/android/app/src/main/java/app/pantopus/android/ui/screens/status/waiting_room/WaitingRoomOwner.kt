@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.status.waiting_room

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.homes.HomeOwnerCheck
import app.pantopus.android.ui.components.HaloCircleTone
import app.pantopus.android.ui.screens.place.PlacePresentation
import app.pantopus.android.ui.screens.status.StatusCta
import app.pantopus.android.ui.screens.status.StatusHalo
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/*
 * The owner's check by ID and the county record in the waiting room (VERIFY2, `~/pantopus-home-verify/SPEC-2.md`
 * sections 3.4 and 4): the room keeps its chrome, halo, address and "Manage this claim"; the checklist, the timeline and
 * the pill give way to what has been confirmed. Drawn only while the server sends an owner state.
 */

/** What the room shows for an owner's check in place of the review's checklist, timeline and pill. */
@Immutable
data class WaitingRoomOwnerFrame(
    /** "ID confirmed", "Name matches the county record", "Opens December 31". */
    val checks: List<WaitingRoomOwnerCheckLine> = emptyList(),
    /** Stripe couldn't read the last photo. */
    val alert: String? = null,
    /** What Stripe and the records service are sent. */
    val consent: String? = null,
    /** Nothing to do but wait: the dock has the way back and no second button. */
    val onlyWayBack: Boolean = false,
)

/** One line of the card: done, or still to come. */
@Immutable
data class WaitingRoomOwnerCheckLine(
    val text: String,
    val done: Boolean,
)

/** What the claim itself says beside the owner's check. */
internal data class WaitingRoomOwnerClaim(
    val address: String,
    val claimRef: String,
    /** The claimant sent a document. */
    val hasEvidence: Boolean,
    /** Stripe couldn't read the last photo (`approval.identity`). */
    val photoUnreadable: Boolean,
    /** "December 31": when the owner's tools open. */
    val opensOn: String?,
    val mailAvailable: Boolean,
    val canOpenHome: Boolean,
    /** The room stopped asking by itself while the server was still checking: "Check again" asks once more. */
    val checkAgain: Boolean = false,
)

/** The room's words for one state of the owner's check. */
private data class OwnerWords(
    val halo: StatusHalo,
    val headline: String,
    val body: String,
    val frame: WaitingRoomOwnerFrame = WaitingRoomOwnerFrame(),
    /** The dock's button; null leaves only the way back. */
    val action: StatusCta? = null,
    /** "Upload documents" under "Manage this claim" (a document is another way, or helps the review). */
    val offersDocument: Boolean = false,
)

internal object WaitingRoomOwner {
    const val CONFIRM_ID = "confirm_with_id"
    const val ADD_DOCUMENT = "add_document"
    const val CHECK_AGAIN = "check_again"

    private const val TITLE = "Your ownership claim"

    /** The states the server moves on from by itself, in seconds. */
    val CHECKING = setOf("id_processing", "checking_title")

    /** The states an ID check can still move on from: worth reading from Stripe again. */
    val BEFORE_ANSWER = CHECKING + "id_needed"

    /**
     * What an owner's claim waits on, in a few words (My homes, Place and Today), beside [WaitingRoomApproval.summary];
     * null for a state this build doesn't know.
     */
    fun summary(owner: HomeOwnerCheck): String? =
        when (owner.state) {
            "can_start", "id_needed" -> "ID needed".takeIf { owner.idCheckAvailable }
            "id_processing", "checking_title" -> "Checking your ID"
            "waiting" -> PlacePresentation.fmtMonthDay(owner.opensAt)?.let { "Opens $it" }
            "person_review" -> if (owner.needsDocument) "Document needed" else "With a person at Pantopus"
            else -> null
        }

    /** The line over a Home while the seven days run; null in every other state, which waits "in review". */
    fun waitingSentence(owner: HomeOwnerCheck): String? {
        val opens = PlacePresentation.fmtMonthDay(owner.opensAt)?.takeIf { owner.state == "waiting" } ?: return null
        return "You're confirmed as the owner of record. Your owner tools open on $opens."
    }

    /** The room for [owner]; null for a state this build doesn't know (or a check that can't start): today's room. */
    fun content(
        owner: HomeOwnerCheck,
        claim: WaitingRoomOwnerClaim,
    ): WaitingRoomContent? {
        val words = words(owner, claim) ?: return null
        val base = WaitingRoomContent.active(address = claim.address, claimRef = claim.claimRef, canOpenHome = claim.canOpenHome)
        return base.copy(
            title = TITLE,
            halo = words.halo,
            headline = words.headline,
            subcopy = words.body,
            timeline = emptyList(),
            inlineActions =
                base.inlineActions.mapNotNull { action ->
                    when (action.actionKey) {
                        "update_evidence" ->
                            action
                                .copy(label = if (claim.hasEvidence) "Update evidence" else "Upload documents")
                                .takeIf { words.offersDocument }
                        "verify_postcard" -> action.takeIf { claim.mailAvailable }
                        else -> action
                    }
                },
            // Nothing here waits on the person: the way back is the one button. "View claim" speaks of documents.
            primaryCta = words.action ?: base.secondaryCta,
            owner = words.frame.copy(onlyWayBack = words.action == null),
        )
    }

    private fun words(
        owner: HomeOwnerCheck,
        claim: WaitingRoomOwnerClaim,
    ): OwnerWords? =
        when (owner.state) {
            "can_start", "id_needed" -> if (owner.idCheckAvailable) confirmWithId(claim) else null
            "id_processing" -> checking("Checking your ID", idConfirmed = false, claim.checkAgain)
            "checking_title" -> checking("Checking the county record", idConfirmed = true, claim.checkAgain)
            "waiting" -> waiting(claim)
            // No match, or the record couldn't be asked: a person can't decide before a document is in.
            "person_review" -> if (owner.needsDocument) noMatch() else withPerson()
            else -> null
        }

    private fun confirmWithId(claim: WaitingRoomOwnerClaim) =
        OwnerWords(
            halo = StatusHalo(tone = HaloCircleTone.Info, icon = PantopusIcon.IdCard),
            headline = "Confirm with your ID",
            body = "No deed needed. We compare the name on your ID with the county's owner of record.",
            frame =
                WaitingRoomOwnerFrame(
                    alert = "Stripe couldn't read that. Try again in good light.".takeIf { claim.photoUnreadable },
                    consent =
                        "Stripe checks your ID. We send only this address to a property-records service and compare the owner's " +
                            "name ourselves. We keep yes or no, never the name.",
                ),
            action = StatusCta(label = "Continue to Stripe", actionKey = CONFIRM_ID, icon = PantopusIcon.IdCard),
            offersDocument = true,
        )

    private fun checking(
        headline: String,
        idConfirmed: Boolean,
        checkAgain: Boolean,
    ) = OwnerWords(
        halo = StatusHalo(tone = HaloCircleTone.Info, icon = PantopusIcon.Hourglass, isPulsing = !checkAgain),
        headline = headline,
        body = "This usually takes under a minute.",
        frame = WaitingRoomOwnerFrame(checks = if (idConfirmed) listOf(ID_CONFIRMED) else emptyList()),
        action = StatusCta(label = "Check again", actionKey = CHECK_AGAIN, icon = PantopusIcon.RefreshCw).takeIf { checkAgain },
    )

    private fun waiting(claim: WaitingRoomOwnerClaim): OwnerWords {
        val opens = claim.opensOn?.let { "Your owner tools open on $it. " }.orEmpty()
        return OwnerWords(
            halo = StatusHalo(tone = HaloCircleTone.Success, icon = PantopusIcon.BadgeCheck),
            headline = "You're confirmed as the owner of record",
            // The same words whoever is at the home: a claimant mustn't learn whether anyone is.
            body = "${opens}We tell anyone on Pantopus at this home. If nobody objects, there's nothing else to do.",
            frame =
                WaitingRoomOwnerFrame(
                    checks =
                        listOfNotNull(
                            ID_CONFIRMED,
                            WaitingRoomOwnerCheckLine("Name matches the county record", done = true),
                            claim.opensOn?.let { WaitingRoomOwnerCheckLine("Opens $it", done = false) },
                        ),
                ),
        )
    }

    private fun noMatch() =
        OwnerWords(
            halo = StatusHalo(tone = HaloCircleTone.Info, icon = PantopusIcon.FilePlus2),
            headline = "We couldn't match your name to the county record",
            body =
                "That's common with a trust, a company or a recent sale. Add a deed, closing statement or tax bill and a person " +
                    "will review it.",
            action = StatusCta(label = "Add a document", actionKey = ADD_DOCUMENT, icon = PantopusIcon.FilePlus2),
        )

    private fun withPerson() =
        OwnerWords(
            halo = StatusHalo(tone = HaloCircleTone.Info, icon = PantopusIcon.Hourglass, isPulsing = true),
            headline = "A person at Pantopus is looking at this",
            body = "We'll tell you when it's done.",
            offersDocument = true,
        )

    private val ID_CONFIRMED = WaitingRoomOwnerCheckLine("ID confirmed", done = true)
}

/** The owner's part of the room, under the address: what's confirmed, an unreadable photo, the consent line, a refusal. */
@Composable
internal fun WaitingRoomOwnerSection(
    frame: WaitingRoomOwnerFrame,
    notice: String?,
) {
    if (frame.checks.isNotEmpty()) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Radii.lg))
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                    .padding(Spacing.s4)
                    .testTag("waitingRoomOwnerChecks"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            frame.checks.forEach { line ->
                Row(
                    modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    PantopusIconImage(
                        icon = if (line.done) PantopusIcon.CheckCircle else PantopusIcon.Clock,
                        contentDescription = null,
                        size = 20.dp,
                        tint = if (line.done) PantopusColors.success else PantopusColors.info,
                    )
                    Text(text = line.text, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appText)
                }
            }
        }
    }
    frame.alert?.let { OwnerNote(it, PantopusIcon.Info, sky = true, tag = "waitingRoomOwnerAlert") }
    frame.consent?.let { OwnerNote(it, PantopusIcon.Lock, sky = false, tag = "waitingRoomOwnerConsent") }
    notice?.let {
        Text(
            text = it,
            fontSize = 13.sp,
            lineHeight = 18.sp,
            color = PantopusColors.error,
            modifier = Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }.testTag("waitingRoomOwnerNotice"),
        )
    }
}

@Composable
private fun OwnerNote(
    text: String,
    icon: PantopusIcon,
    sky: Boolean,
    tag: String,
) {
    val tint = if (sky) PantopusColors.primary700 else PantopusColors.appTextSecondary
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(if (sky) PantopusColors.infoBg else PantopusColors.appSurfaceSunken)
                .padding(Spacing.s4)
                .testTag(tag),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 17.dp, tint = tint, modifier = Modifier.padding(top = 1.dp))
        Text(text = text, fontSize = 13.sp, lineHeight = 19.sp, color = tint)
    }
}
