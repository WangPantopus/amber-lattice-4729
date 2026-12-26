@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.plans.host

import app.pantopus.android.data.api.models.chats.AgreedTimeDto
import app.pantopus.android.data.plans.PlanFormat
import java.time.ZoneId

/** One of the two made the plan already, in words for this person. */
internal val AgreedTimeDto.alreadyMade: String
    get() =
        if (canOpen == false) {
            "${with.name} already made a plan for this time. You can open it once they invite you."
        } else {
            "This time already has a plan. Open it from your chat."
        }

/**
 * The composer's draft filled from a time two people agreed on in their chat ("Make it a plan"), once its kind is chosen:
 * what it is for, the time, an hour's length, and the other person invited. The person may change any of it.
 */
internal fun HostDraft.filledFrom(
    agreed: AgreedTimeDto,
    zone: ZoneId,
    privateOn: Boolean,
): HostDraft {
    val start = PlanFormat.instant(agreed.startsAt)?.atZone(zone)?.toLocalDateTime()
    return copy(
        title = agreed.title.ifBlank { title },
        titleEdited = titleEdited || agreed.title.isNotBlank(),
        start = start ?: this.start,
        end = start?.plusHours(1) ?: end,
        pickupNow = pickupNow && start == null,
        isPrivate = privateOn || isPrivate,
        inviteIds = if (privateOn) listOf(agreed.with.id) else inviteIds,
    )
}
