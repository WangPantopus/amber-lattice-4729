package app.pantopus.android.ui.screens.plans.host

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.plans.PlanKind
import app.pantopus.android.ui.theme.PantopusColors

/**
 * The host's own words and choices in a draft. What the app fills in by itself (an automatic title, an occasion's time
 * and room) isn't among them, so a form nobody touched closes at once.
 */
data class HostInput(
    val title: String = "",
    val about: String = "",
    val note: String = "",
    val subject: String = "",
    val link: String = "",
    val place: PickedPlace? = null,
    val people: List<String> = emptyList(),
    val bringing: List<Pair<String, String>> = emptyList(),
)

internal fun HostDraft.input() =
    HostInput(
        title = if (titleEdited) title.trim() else "",
        about = about.trim(),
        note = note.trim(),
        subject = subject.trim(),
        link = link.trim(),
        place = place,
        people = inviteIds,
        bringing = bring?.items.orEmpty().map { it.label to it.note },
    )

/** Something of the host's own is in the draft since it was started (or copied, with "Host again"). */
internal val HostUi.hasOwnInput: Boolean get() = draft.input() != startedWith

/** Picking what the draft already is, after Back: the form opens as it was left. */
internal fun HostUi.isAlready(
    kind: PlanKind,
    occasion: String?,
): Boolean = hasOwnInput && draft.kind == kind && draft.occasion == occasion && draft.hostAs == chosenBusiness?.userId

/** A new kind or occasion was picked over a draft the host had written in: their words and place come along. */
internal fun HostDraft.carrying(before: HostUi): HostDraft {
    val old = before.draft
    val ownTitle = old.input().title.takeIf { it.isNotEmpty() && it != before.startedWith.title }
    return copy(
        title = ownTitle ?: title,
        titleEdited = ownTitle != null || titleEdited,
        about = old.about.ifBlank { about },
        note = old.note.ifBlank { note },
        place = place ?: old.place.takeIf { !atHome && !online && hostAs == null },
    )
}

/** Asks before a plan that isn't posted yet is dropped, in the iPhone's words. */
@Composable
internal fun DiscardPlanDialog(
    onDiscard: () -> Unit,
    onKeep: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onKeep,
        title = { Text("Discard this plan?") },
        text = { Text("What you filled in here won’t be kept.") },
        confirmButton = {
            TextButton(onClick = onDiscard, modifier = Modifier.testTag("plansHost.discard")) {
                Text("Discard", color = PantopusColors.error)
            }
        },
        dismissButton = {
            TextButton(onClick = onKeep, modifier = Modifier.testTag("plansHost.keep")) { Text("Keep editing") }
        },
    )
}
