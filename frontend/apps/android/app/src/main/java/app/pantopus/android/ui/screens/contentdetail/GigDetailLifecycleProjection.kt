package app.pantopus.android.ui.screens.contentdetail

import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.models.gigs.GigDto
import app.pantopus.android.ui.theme.PantopusIcon

/** Both layouts render current server lifecycle, never inferred openness. */
internal fun currentGigDetail(
    content: ContentDetailContent,
    gig: GigDto,
    viewer: String?,
    canDeliver: Boolean,
    canTip: Boolean,
): ContentDetailContent =
    launchScopedGigDetail(
        content.copy(
            statusPill = currentGigStatus(gig, content.statusPill),
            dock = currentGigDock(content.dock, gig, viewer, canDeliver, canTip),
        ),
        gig,
        viewer,
    )

/**
 * Launch cut #4 (Open Gigs): a task's detail shows no bids, bid counts or "Be the first to bid", and on an open task
 * nobody but the poster gets a dock (no bid, no accept), as on iOS. A business's owner and staff reach this view.
 */
private fun launchScopedGigDetail(
    content: ContentDetailContent,
    gig: GigDto,
    viewer: String?,
): ContentDetailContent {
    if (LaunchFeatures.openGigs) return content
    val stranger = gig.status?.lowercase() == "open" && (viewer == null || viewer != gig.userId)
    return content.copy(
        statusPill = content.statusPill?.let { pill -> if (pill.label.startsWith("Open · ")) pill.copy(label = "Open") else pill },
        modules = content.modules.filterNot { it is ContentDetailModule.Bids || it.id == "be-first" },
        dock =
            if (stranger) {
                ContentDetailDock(primary = ContentDetailDockButton("Not available", PantopusIcon.Lock, enabled = false))
            } else {
                content.dock
            },
    )
}

private fun currentGigStatus(
    gig: GigDto,
    fallback: ContentDetailPill?,
): ContentDetailPill {
    val label =
        when (gig.status?.lowercase()) {
            "open" -> return fallback ?: ContentDetailPill("status", "Open", PantopusIcon.Circle, ContentDetailPill.Tone.Warning)
            "assigned" -> "Assigned"
            "accepted", "awarded" -> "Awarded"
            "in_progress" -> "In progress"
            "completed" -> "Completed"
            "cancelled", "canceled" -> "Cancelled"
            else -> "Status unavailable"
        }
    val tone =
        when (label) {
            "Assigned", "Awarded", "Completed" -> ContentDetailPill.Tone.Success
            "In progress" -> ContentDetailPill.Tone.Warning
            else -> ContentDetailPill.Tone.Neutral
        }
    return ContentDetailPill("status", label, if (label == "Cancelled") PantopusIcon.Ban else PantopusIcon.Circle, tone)
}

private fun currentGigDock(
    dock: ContentDetailDock,
    gig: GigDto,
    viewer: String?,
    canDeliver: Boolean,
    canTip: Boolean,
): ContentDetailDock {
    val status = gig.status?.lowercase()
    val owner = viewer != null && viewer == gig.userId
    val secondary = dock.secondary.takeUnless { owner && gig.acceptedBy.isNullOrEmpty() }
    val primary =
        when {
            status == "completed" && canTip -> dock.primary
            status == "in_progress" && canDeliver -> ContentDetailDockButton("Mark as done", PantopusIcon.CheckCheck)
            // Booked by Pantopus, and not before the agreed time: the line under it says from when.
            startWaits(gig, viewer) -> ContentDetailDockButton("Assigned", PantopusIcon.Lock, enabled = false)
            // The assigned worker's next step, as in the Task progress panel.
            status == "assigned" && viewer != null && viewer == gig.acceptedBy ->
                ContentDetailDockButton("Start task", PantopusIcon.Play)
            status == "open" && !owner -> dock.primary
            else -> ContentDetailDockButton(lockedDockLabel(gig, status, owner, viewer), PantopusIcon.Lock, enabled = false)
        }
    val note = gig.automaticBooking?.startLine.takeIf { startWaits(gig, viewer) }
    return ContentDetailDock(secondary, primary, dock.quiet.takeIf { status == "open" && !owner }, note)
}

private fun startWaits(
    gig: GigDto,
    viewer: String?,
): Boolean = gig.status?.lowercase() == "assigned" && viewer == gig.acceptedBy && gig.automaticBooking?.startIsAhead == true

/**
 * The locked dock names where the task stands for this viewer. Bidding is a launch cut, so
 * "Bidding closed" described a step nobody takes; a helper who delivered waits on the poster,
 * and a poster with work to review confirms it in the Task progress panel.
 */
private fun lockedDockLabel(
    gig: GigDto,
    status: String?,
    owner: Boolean,
    viewer: String?,
): String =
    when (status) {
        "open" -> "Your task"
        "cancelled", "canceled" -> "Cancelled"
        "assigned" -> "Assigned"
        "accepted", "awarded" -> "Awarded"
        "in_progress" -> "In progress"
        "completed" ->
            when {
                gig.ownerConfirmedAt != null -> "Completed"
                owner -> "Awaiting your confirmation"
                viewer != null && viewer == gig.acceptedBy -> "Waiting for the poster"
                else -> "Completed"
            }
        else -> "Closed"
    }
