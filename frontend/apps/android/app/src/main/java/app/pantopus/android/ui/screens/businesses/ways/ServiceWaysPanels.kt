package app.pantopus.android.ui.screens.businesses.ways

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.scheduling.ServiceWayChoiceDto
import app.pantopus.android.data.api.models.scheduling.ServiceWayDto
import app.pantopus.android.data.api.models.scheduling.ServiceWaysRequest
import app.pantopus.android.data.api.models.scheduling.ServiceWaysSheetDto
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.screens.businesses.money.MoneySwitchRow
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing

/** The ways as the sheet opened with them, and what was switched there since. */
data class ServiceWaysDraft(
    val saved: ServiceWaysSheetDto,
    val wanted: Set<String>,
) {
    /** Something differs from what is saved. Never for someone who may only look. */
    val isNew: Boolean get() = saved.chosen?.let { wanted != it.toSet() } ?: false

    /** In the sheet's order. */
    val request: ServiceWaysRequest
        get() =
            ServiceWaysRequest(
                ways = saved.choices.orEmpty().map(ServiceWayChoiceDto::key).filter { it in wanted },
                seen = saved.chosen.orEmpty(),
            )

    fun with(
        key: String,
        on: Boolean,
    ): ServiceWaysDraft = copy(wanted = if (on) wanted + key else wanted - key)

    companion object {
        /** [keeping]: a draft whose switches stay, over what the server says now. Null: that part of the sheet isn't there. */
        fun of(
            saved: ServiceWaysSheetDto?,
            keeping: ServiceWaysDraft? = null,
        ): ServiceWaysDraft? {
            if (saved == null) return null
            val kept = keeping?.takeIf(ServiceWaysDraft::isNew)?.wanted
            return ServiceWaysDraft(saved, kept ?: saved.chosen.orEmpty().toSet())
        }
    }
}

/** What the ways' part of the "Online booking" sheet needs to know about the rest of it. */
internal data class ServiceWaysPanelState(
    val isSaving: Boolean,
    /** Something in the sheet, or in the item's form under it, isn't saved. */
    val hasUnsaved: Boolean,
)

/** What else customers can do with a service: a switch for each way, why one isn't shown, and what customers see now. */
@Composable
internal fun ServiceWaysPanels(
    draft: ServiceWaysDraft,
    state: ServiceWaysPanelState,
    onSet: (key: String, on: Boolean) -> Unit,
    /** The words of the button that leads to what mends it; null where nothing does. */
    fixWords: (fix: String?) -> String?,
    onFix: (fix: String) -> Unit,
) {
    // Asked before unsaved changes are left for the page that mends something.
    var leavingFor by remember { mutableStateOf<String?>(null) }
    val fix: (String) -> Unit = { if (state.hasUnsaved) leavingFor = it else onFix(it) }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s4)) {
        val choices = draft.saved.choices.orEmpty().takeIf { draft.saved.chosen != null }.orEmpty()
        if (choices.isNotEmpty()) {
            Column(modifier = Modifier.testTag("serviceBooking.ways"), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                PanelTitle(
                    title = "What else customers can do",
                    detail = "With or without online booking. What you switch on takes the place of “Ask for a quote” on this service.",
                )
                choices.forEach { choice -> WayChoice(choice, choice.key in draft.wanted, state.isSaving, onSet, fixWords, fix) }
            }
        }
        WaysPreview(draft)
    }
    leavingFor?.let { where ->
        AlertDialog(
            onDismissRequest = { leavingFor = null },
            title = { Text(text = "Leave without saving?") },
            text = { Text(text = "What you changed here isn’t saved yet.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        leavingFor = null
                        onFix(where)
                    },
                ) { Text(text = "Leave", color = PantopusColors.error) }
            },
            dismissButton = { TextButton(onClick = { leavingFor = null }) { Text(text = "Stay") } },
        )
    }
}

@Composable
private fun PanelTitle(
    title: String,
    detail: String?,
) {
    Column {
        Text(
            text = title,
            color = PantopusColors.appText,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.semantics { heading() },
        )
        detail?.let { Text(text = it, color = PantopusColors.appTextSecondary, fontSize = 12.5.sp) }
    }
}

@Composable
private fun WayChoice(
    choice: ServiceWayChoiceDto,
    isOn: Boolean,
    isSaving: Boolean,
    onSet: (key: String, on: Boolean) -> Unit,
    fixWords: (fix: String?) -> String?,
    onFix: (fix: String) -> Unit,
) {
    val why = choice.whyNot?.takeIf { it.isNotBlank() }
    // One that lacks what it needs can't be switched on; one that is on can always be switched off, and back again.
    val isLocked = why != null && !choice.on && !isOn
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        MoneySwitchRow(
            title = choice.label,
            subtitle = choice.detail,
            checked = isOn,
            onCheckedChange = { onSet(choice.key, it) },
            testTag = "serviceBooking.ways.${choice.key}",
            enabled = !isLocked && !isSaving,
        )
        if (why != null) {
            Text(
                text = if (choice.on) "Customers don’t see it now. $why" else why,
                color = if (choice.on) PantopusColors.warning else PantopusColors.appTextSecondary,
                fontSize = 12.5.sp,
            )
            fixWords(choice.fix)?.let { words ->
                GhostButton(
                    title = words,
                    onClick = { onFix(choice.fix.orEmpty()) },
                    isEnabled = !isSaving,
                    modifier = Modifier.fillMaxWidth().testTag("serviceBooking.ways.${choice.key}.fix"),
                )
            }
        }
    }
}

/** The same words as on the page, as it is saved now. */
@Composable
private fun WaysPreview(draft: ServiceWaysDraft) {
    val signedOut = draft.saved.preview?.signedOut.orEmpty()
    if (signedOut.isEmpty()) return
    val askedFirst = signedOut.keysAskedToSignIn() - draft.saved.preview?.signedIn.orEmpty().keysAskedToSignIn()
    Column(modifier = Modifier.testTag("serviceBooking.ways.preview"), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        PanelTitle("What customers see", "As it is saved now. Save to see your changes.".takeIf { draft.isNew })
        signedOut.forEach { way ->
            Column(modifier = Modifier.semantics(mergeDescendants = true) {}) {
                ServiceWayLine(
                    label = way.label,
                    detail = way.detail,
                    isBooking = way.key == "book" || way.key == "request_time",
                    leavesPantopus = way.key == "provider_page",
                )
                if (way.key in askedFirst) {
                    Text(
                        text = "Someone who isn’t signed in is asked to sign in first.",
                        color = PantopusColors.appTextSecondary,
                        fontSize = 12.sp,
                    )
                }
            }
        }
    }
}

private fun List<ServiceWayDto>.keysAskedToSignIn(): Set<String> = filter { it.needsSignIn == true }.map { it.key }.toSet()
