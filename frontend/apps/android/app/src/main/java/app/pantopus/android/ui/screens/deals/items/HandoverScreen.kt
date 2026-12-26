@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.HandoverDto
import app.pantopus.android.data.api.models.deals.HandoverStepDto
import app.pantopus.android.data.api.models.listing_offers.ListingConfirmDto
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealBadge
import app.pantopus.android.ui.screens.deals.DealButtons
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.settings.rules.CarePage

/** The ways from a handover. */
class HandoverRoutes(
    val onBack: () -> Unit,
    val onListing: () -> Unit,
    val onMessage: (userId: String, name: String) -> Unit,
    /** Blocking and reporting are on their profile. */
    val onProfile: (handle: String) -> Unit,
)

/** The handover, for whichever of the two reads it (59, 62, 82, 83). What it says at the top is the server's, word for word. */
@Composable
fun HandoverScreen(
    routes: HandoverRoutes,
    viewModel: HandoverViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.follow() }
    LifecycleEventEffect(Lifecycle.Event.ON_PAUSE) { viewModel.unfollow() }
    DisposableEffect(Unit) { onDispose { viewModel.unfollow() } }
    CarePage(
        title =
            when {
                ui.sells -> "Handover to ${ui.otherName}"
                ui.title.isBlank() -> "Your purchase"
                else -> "Your ${ui.title.trim().replaceFirstChar { it.lowercase() }}"
            },
        onBack = routes.onBack,
        modifier = Modifier.testTag("handover.page"),
    ) {
        val now = ui.now
        ui.said?.let { DealSaid(it, Modifier.testTag("handover.said")) }
        when {
            now != null -> HandoverBody(now, ui, online, viewModel, routes)
            ui.loading -> CareRowsPlaceholder(rows = 4)
            ui.failed -> {
                DealCouldntLoad(viewModel::follow)
                // At a door without a connection the code is all that is needed.
                if (ui.code != null) CodeWay(ui, viewModel)
            }
            else -> DealCard("Nothing waits here any more.", "The listing says how it stands.", onClick = routes.onListing, live = true)
        }
    }
    HandoverSheets(ui, online, viewModel, routes)
}

private val TONES =
    mapOf(
        HandoverDto.PAID to DealTone.Good,
        HandoverDto.HELD to DealTone.Info,
        "asked" to DealTone.Warn,
        "problem" to DealTone.Warn,
    )

@Composable
private fun HandoverBody(
    now: HandoverDto,
    ui: HandoverUi,
    online: Boolean,
    viewModel: HandoverViewModel,
    routes: HandoverRoutes,
) {
    val can = online && ui.isFree
    // Over everything else on a seller's page, all the time.
    now.warning?.let { DealCard(it, null, Modifier.testTag("handover.warning"), tone = DealTone.Warn) }
    DealGroup {
        DealCard(now.title, now.line, Modifier.testTag("handover.state"), tone = TONES[now.state] ?: DealTone.Plain, live = true)
        DealBadge(ui.offer?.badge)
        now.note?.let { DealNote(it) }
    }
    if (!online) DealSaid(DealWords.OFFLINE)
    ui.offer?.view?.rows?.takeIf { it.isNotEmpty() }?.let { DealRows(it, Modifier.testTag("handover.rows")) }
    ui.confirm?.takeIf { !ui.sells && !now.isChecking }?.let { ConfirmPart(it, ui, can, viewModel) }
    if (ui.sells) SellerSteps(now, ui, can, viewModel) else BuyerSteps(now, ui, viewModel)
    WayOut(now, ui, can, viewModel)
    now.cancel?.let { cancel ->
        DealGroup {
            DealNoteAction(null, cancel.label, { viewModel.ask(HandoverAsk.Cancel) }, Modifier.testTag("handover.cancel"))
            cancel.line?.let { DealNote(it) }
        }
    }
    val other = if (ui.sells) ui.offer?.buyer else ui.offer?.seller
    val id = other?.id ?: if (ui.sells) ui.offer?.buyerId else ui.offer?.sellerId
    if (id != null) {
        DealNoteAction(null, "Message ${ui.otherName}", {
            routes.onMessage(id, other?.displayName.orEmpty())
        }, Modifier.testTag("handover.message"))
    }
}

/** "Have you received and looked at it?" Only this charges the card, and only with each thing looked at. */
@Composable
private fun ConfirmPart(
    confirm: ListingConfirmDto,
    ui: HandoverUi,
    can: Boolean,
    viewModel: HandoverViewModel,
) = DealGroup(Modifier.testTag("handover.confirm")) {
    DealLabel(confirm.title)
    confirm.checks.forEach { check ->
        val key = check.key.orEmpty()
        DealChoice(
            check.label,
            null,
            chosen = key in ui.ticks,
            onChoose = { viewModel.tick(key) },
            modifier = Modifier.testTag("handover.check.$key"),
            kind = ChoiceKind.Toggle,
            enabled = confirm.enabled && ui.isFree,
        )
    }
    val looked = confirm.checks.all { it.key in ui.ticks }
    DealButtons(
        DealAction(
            confirm.yes,
            viewModel::confirm,
            enabled = can && confirm.enabled && looked,
            busy = ui.busy == HandoverAsk.Confirm,
            tag = "handover.yes",
        ),
        why =
            when {
                !confirm.enabled -> confirm.opensAt.opensWords(ui.offer?.view?.terms?.window?.zone)
                !looked -> "Look at each of these first."
                else -> null
            },
    )
    confirm.body?.takeIf { confirm.enabled }?.let { DealNote(it) }
}

/** A buyer's small ways beside their confirmation: the code, and that something is wrong. */
@Composable
private fun BuyerSteps(
    now: HandoverDto,
    ui: HandoverUi,
    viewModel: HandoverViewModel,
) {
    if (now.code != null) CodeWay(ui, viewModel)
    now.problem?.let { problem ->
        SmallWay(problem.label, problem.why, problem.enabled && ui.isFree, "handover.problem") { viewModel.ask(HandoverAsk.Problem) }
    }
}

@Composable
private fun CodeWay(
    ui: HandoverUi,
    viewModel: HandoverViewModel,
) {
    val step = ui.now?.code
    val open = ui.code?.isOpen == true && step?.enabled != false
    val why =
        when {
            step?.enabled == false -> step.why
            ui.code == null -> "It isn’t on this phone yet. It comes with a connection."
            else -> null
        }
    SmallWay(step?.label ?: "No connection at the door? Use a code", why, open, "handover.code") { viewModel.ask(HandoverAsk.ShowCode) }
}

/** What a seller can say, and the field for the buyer's code. None of it charges anything by itself. */
@Composable
private fun SellerSteps(
    now: HandoverDto,
    ui: HandoverUi,
    can: Boolean,
    viewModel: HandoverViewModel,
) {
    if (!now.isChecking) {
        now.stillHave?.let { step ->
            DealButtons(
                DealAction(
                    step.label,
                    { if (step.title == null) viewModel.stillHave() else viewModel.ask(HandoverAsk.StillHave) },
                    enabled = can,
                    busy = ui.busy == HandoverAsk.StillHave,
                    tag = "handover.stillHave",
                ),
            )
        }
    }
    now.code?.let { code ->
        SmallWay(code.label, code.why, code.enabled && can, "handover.typeCode") { viewModel.ask(HandoverAsk.TypeCode) }
    }
    now.handedOver?.let { step ->
        SmallWay(step.label, step.why, step.enabled && can, "handover.handedOver") { viewModel.ask(HandoverAsk.HandedOver) }
    }
}

/** While a payment is checked nothing starts another one: there is only the way home. */
@Composable
private fun WayOut(
    now: HandoverDto,
    ui: HandoverUi,
    can: Boolean,
    viewModel: HandoverViewModel,
) {
    val step: HandoverStepDto
    val what: HandoverAsk
    when {
        !now.isChecking -> return
        now.stillHave != null -> now.stillHave.let { step = it }.also { what = HandoverAsk.StillHave }
        now.dontHave != null -> now.dontHave.let { step = it }.also { what = HandoverAsk.DontHave }
        else -> return
    }
    DealGroup {
        now.wayOut?.let { DealNote(it) }
        DealButtons(
            null,
            second = DealAction(step.label, { viewModel.ask(what) }, enabled = can, busy = ui.busy == what, tag = "handover.wayOut"),
        )
    }
}

/** What can't be pressed yet is there, quiet, with the time from which it can. */
@Composable
private fun SmallWay(
    label: String,
    why: String?,
    enabled: Boolean,
    tag: String,
    onOpen: () -> Unit,
) = DealGroup {
    if (enabled) {
        DealNoteAction(null, label, onOpen, Modifier.testTag(tag))
        why?.let { DealNote(it) }
    } else {
        DealNote(listOfNotNull(label, why).joinToString(" · "), Modifier.testTag(tag))
    }
}
