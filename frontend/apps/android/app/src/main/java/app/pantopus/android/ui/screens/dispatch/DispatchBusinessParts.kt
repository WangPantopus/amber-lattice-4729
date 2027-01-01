package app.pantopus.android.ui.screens.dispatch

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.dispatch.DispatchDto
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.screens.place.components.placeSurface
import app.pantopus.android.ui.screens.place.detail.TodayHairline
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing

// A business's side of a "What do you need?" request (Track A 2A): the private request to quote or pass, the kind line
// once it went to someone else, and the job it got. Before it quotes a business reads the area, the facts the server
// allows and photos without location: never a name, a street or a home (D2-INV-2).

/** The request to quote: Send a quote and Pass while open; "Quote sent" with Change once it quoted. */
@Composable
internal fun InviteAnswer(
    dispatch: DispatchDto,
    busy: Boolean,
    onQuote: () -> Unit,
    onDecline: () -> Unit,
) {
    val invite = dispatch.invite
    val actions = dispatch.actions
    Column(
        modifier = Modifier.fillMaxWidth().placeSurface().padding(14.dp).testTag("dispatch.invite"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        when (invite?.status) {
            "quoted" -> {
                Text("Quote sent", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
                invite.quoteText?.takeIf { it.isNotBlank() }?.let {
                    Text(it, fontSize = 22.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
                }
                Text(
                    "It's in your conversation with them too. We'll let you know if they choose you.",
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                    color = PantopusColors.appTextSecondary,
                )
            }
            else -> {
                Text("A private request for a quote", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
                Text(
                    "You'll see their name when you send a quote, and their address only once they book you.",
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                    color = PantopusColors.appTextSecondary,
                )
            }
        }
        if (actions?.quote == true) {
            PrimaryButton(
                title = if (invite?.status == "quoted") "Change quote" else "Send a quote",
                onClick = onQuote,
                isEnabled = !busy,
                modifier = Modifier.fillMaxWidth().testTag("dispatch.invite.quote"),
            )
        }
        if (actions?.decline == true) {
            GhostButton(
                title = "Pass",
                onClick = onDecline,
                isLoading = busy,
                modifier = Modifier.fillMaxWidth().testTag("dispatch.invite.pass"),
            )
            Text("Passing is private. They're never told.", fontSize = 12.5.sp, color = PantopusColors.appTextSecondary)
        }
    }
}

/** Another business got the job, or the request closed: a short, kind line, and nothing else to do. */
@Composable
internal fun ReleasedLine(dispatch: DispatchDto) {
    val closed = dispatch.invite?.status == "expired"
    Column(
        modifier = Modifier.fillMaxWidth().placeSurface().padding(14.dp).testTag("dispatch.released"),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(
            if (closed) "This request has closed" else "This request was filled",
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
        )
        Text("Thanks for looking at it. Nothing else is needed.", fontSize = 13.sp, color = PantopusColors.appTextSecondary)
    }
}

/** The job this business got: the customer, when, the price, and the address and access note inside their window. */
@Composable
internal fun BusinessJob(
    dispatch: DispatchDto,
    onMessage: (() -> Unit)?,
) {
    val rows =
        listOf(
            "Customer" to dispatch.customer?.name,
            "When" to windowText(dispatch.scheduledWindow),
            "Price" to dispatch.priceText,
            "Deposit" to dispatch.depositText?.takeIf { (dispatch.depositCents ?: 0) > 0 },
            "Address" to addressText(dispatch.address),
            "Getting in" to accessKindWords(dispatch.access?.kind),
            "Note" to dispatch.access?.instructions,
        ).mapNotNull { (label, value) -> value?.takeIf { it.isNotBlank() }?.let { label to it } }
    if (rows.isNotEmpty()) {
        Column(modifier = Modifier.fillMaxWidth().placeSurface().padding(horizontal = 14.dp).testTag("dispatch.job")) {
            rows.forEachIndexed { index, (label, value) ->
                if (index > 0) TodayHairline()
                DetailRow(label, value)
            }
        }
    }
    if (dispatch.address == null && dispatch.status in setOf("scheduled", "in_motion")) {
        Text(
            "The address shows here from a day before the visit.",
            fontSize = 12.5.sp,
            color = PantopusColors.appTextSecondary,
        )
    }
    val name = dispatch.customer?.name?.takeIf { it.isNotBlank() }
    onMessage?.let {
        GhostButton(
            title = if (name != null) "Message $name" else "Message",
            onClick = it,
            modifier = Modifier.fillMaxWidth().testTag("dispatch.message"),
        )
    }
}

/** "On my way" and "Mark done", when the server allows them. */
@Composable
internal fun JobActions(
    dispatch: DispatchDto,
    busy: Boolean,
    onTheWay: () -> Unit,
    onDone: () -> Unit,
) {
    val actions = dispatch.actions ?: return
    if (actions.markInMotion == true) {
        PrimaryButton(
            title = "On my way",
            onClick = onTheWay,
            isLoading = busy,
            modifier = Modifier.fillMaxWidth().testTag("dispatch.job.onTheWay"),
        )
    }
    if (actions.reportDone == true) {
        val primary = actions.markInMotion != true
        if (primary) {
            PrimaryButton(
                title = "Mark done",
                onClick = onDone,
                isEnabled = !busy,
                modifier = Modifier.fillMaxWidth().testTag("dispatch.job.done"),
            )
        } else {
            GhostButton(
                title = "Mark done",
                onClick = onDone,
                isEnabled = !busy,
                modifier = Modifier.fillMaxWidth().testTag("dispatch.job.done"),
            )
        }
    }
}
