@file:Suppress("PackageNaming")
@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package app.pantopus.android.ui.screens.gigs.stop

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.gigs.GigStopPreview
import app.pantopus.android.data.api.models.gigs.GigStopReason
import app.pantopus.android.data.gigs.GigStopValidation
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.handover.SafetyWays
import app.pantopus.android.ui.screens.gigs.offerWord
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing

@Composable
fun GigStopSheet(
    coordinator: GigStopCoordinator,
    onReschedule: (() -> Unit)? = null,
    /** The task's `price_style`: only the older bidding is worded as bidding. */
    priceStyle: String? = null,
) {
    val state by coordinator.state.collectAsStateWithLifecycle()
    DisposableEffect(coordinator) { onDispose { coordinator.close() } }
    if (!state.visible) return
    ModalBottomSheet(onDismissRequest = coordinator::close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(Spacing.s5).testTag("gigStop.sheet"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Text("Task action status", fontWeight = FontWeight.Bold)
            if (state.invalidated) {
                Text("Your session or connection changed. Reopen the task to continue.", Modifier.testTag("gigStop.invalidated"))
            } else {
                GigStopContent(state, coordinator, onReschedule, bidding = offerWord(priceStyle) == "bid")
            }
            TextButton(onClick = coordinator::close) { Text("Close") }
        }
    }
}

@Composable
private fun GigStopContent(
    state: GigStopState,
    coordinator: GigStopCoordinator,
    onReschedule: (() -> Unit)?,
    bidding: Boolean,
) {
    state.progress?.let { Text(GigStopPresentation.message(it, bidding), Modifier.testTag("gigStop.status")) }
    val original = state.request
    val preview = state.preview
    val terms = original?.terms ?: preview?.terms
    val action = original?.action ?: preview?.action
    if (action != null) Text(GigStopPresentation.label(action, bidding))
    if (terms != null) Text("Task amount: ${GigStopPresentation.money(terms.amountCents)}")
    if (original != null && state.progress == null) {
        Text("The original request is not confirmed. Check status before starting another action.")
    }
    // Above the form: below its last button nobody sees that the terms changed, and the next tap would confirm them unread.
    state.error?.let { Text(it, color = PantopusColors.error, modifier = Modifier.testTag("gigStop.error")) }
    if (original == null && preview != null) GigStopPreviewForm(state, preview, coordinator, onReschedule, bidding)
    if (state.busy) Text("Checking task action…")
    TextButton(
        onClick = coordinator::checkStatus,
        enabled = !state.busy,
        modifier = Modifier.testTag("gigStop.check"),
    ) { Text("Check status") }
    if (state.canRetry && original != null && state.progress?.status != "completed") {
        TextButton(
            onClick = { coordinator.submit() },
            enabled = !state.busy,
            modifier = Modifier.testTag("gigStop.retry"),
        ) { Text("Retry original request") }
    }
}

@Composable
private fun GigStopPreviewForm(
    state: GigStopState,
    preview: GigStopPreview,
    coordinator: GigStopCoordinator,
    onReschedule: (() -> Unit)?,
    bidding: Boolean,
) {
    var chosen by remember(preview.action, preview.terms) { mutableStateOf(state.suggestedReason) }
    val reason = chosen.takeUnless { it == NOT_SAID }
    // An older server has one list, and no word about who reads what.
    val listed = preview.reasons != null && preview.privateReasons != null
    if (!preview.eligible) {
        Text(
            GigStopPresentation.startedFreeTaskMessage(preview)
                ?: "This action needs review before it can continue. No cancellation or fee charge has been confirmed.",
        )
    } else {
        Text(
            when (preview.financialAction) {
                "refund" -> "This requests the remaining charge refund. The action stays pending until the refund is confirmed."
                "release" -> "This releases the verified payment hold. The action stays pending until the release is confirmed."
                "fee" ->
                    "This charges the ${GigStopPresentation.money(preview.terms.policyFeeCents)} cancellation fee from the " +
                        "verified payment hold and releases the rest. The action stays pending until the charge is confirmed."
                else -> "The verified preview requires no payment operation. Confirm to finish this task action."
            },
        )
        if (listed) {
            StopReasons(preview, chosen, state.maySubmit) { chosen = it }
        } else {
            OlderReasons(preview.action, chosen, state.maySubmit) { chosen = it }
        }
        if (reason == GigStopValidation.BIGGER_THAN_DESCRIBED) {
            Text(
                "They'll be told it was bigger than described. This leaves no mark against you.",
                Modifier.testTag("gigStop.biggerThanDescribed"),
            )
        }
        TextButton(
            onClick = { coordinator.submit(reason) },
            enabled = state.maySubmit && (!listed || chosen != null),
            modifier = Modifier.testTag("gigStop.confirm"),
        ) { Text("Confirm ${GigStopPresentation.label(preview.action, bidding).lowercase()}") }
    }
    if (preview.action == "cancel" && onReschedule != null && !state.busy) {
        TextButton(onClick = {
            coordinator.close()
            onReschedule()
        }) { Text("Reschedule instead") }
    }
}

/** "I’d rather not say": chosen here, and sent as no reason at all. */
private const val NOT_SAID = "not_said"

/**
 * Why, in two lists (docs/product/deal-agent/17-founder-review.md, 2.4): what the other one reads, and what only Pantopus does.
 * Nothing is chosen at first.
 */
@Composable
private fun StopReasons(
    preview: GigStopPreview,
    chosen: String?,
    enabled: Boolean,
    onChoose: (String) -> Unit,
) {
    val isOwner = preview.actorId == preview.terms.ownerId
    val them = if (isOwner) "helper" else "poster"
    // Leaving a job that turned out bigger says so to the poster, and leaves no mark.
    val bigger =
        GigStopReason(GigStopValidation.BIGGER_THAN_DESCRIBED, "It’s bigger than described")
            .takeIf { one -> preview.action == "worker_release" && preview.reasons.orEmpty().none { it.key == one.key } }
    val hidden = preview.privateReasons ?: return
    DealGroup(Modifier.testTag("gigStop.reasons")) {
        // Before somebody has the task there is nobody to read it.
        DealLabel(if (preview.terms.workerId == null) "Why?" else "The $them reads this")
        (preview.reasons.orEmpty() + listOfNotNull(bigger)).forEach {
            StopReason(it.key, it.label, chosen, enabled, onChoose)
        }
        DealLabel(hidden.line.removeSuffix("."), Modifier.padding(top = Spacing.s1))
        hidden.choices.forEach { StopReason(it.key ?: NOT_SAID, it.label, chosen, enabled, onChoose) }
        hidden.choices.firstOrNull { it.key != null && it.key == chosen }?.safety?.let {
            SafetyWays(it, if (isOwner) preview.terms.workerId else preview.terms.ownerId, "this $them", releases = false)
        }
    }
}

@Composable
private fun StopReason(
    key: String,
    label: String,
    chosen: String?,
    enabled: Boolean,
    onChoose: (String) -> Unit,
) = DealChoice(
    label,
    null,
    key == chosen,
    { onChoose(key) },
    Modifier.testTag("gigStop.reason_$key"),
    enabled = enabled,
    radio = true,
)

@Composable
private fun OlderReasons(
    action: String,
    chosen: String?,
    enabled: Boolean,
    onChoose: (String) -> Unit,
) {
    Text("Reason (optional)")
    val leaving = action == "worker_release"
    GigStopValidation.reasons.filter { leaving || it != GigStopValidation.BIGGER_THAN_DESCRIBED }.forEach { option ->
        Row(verticalAlignment = Alignment.CenterVertically) {
            RadioButton(
                selected = chosen == option,
                onClick = { onChoose(option) },
                enabled = enabled,
                modifier = Modifier.testTag("gigStop.reason_$option"),
            )
            Text(option.replace('_', ' ').replaceFirstChar { it.uppercase() })
        }
    }
}
