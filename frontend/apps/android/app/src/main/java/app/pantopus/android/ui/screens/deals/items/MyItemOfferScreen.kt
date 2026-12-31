@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.HandoverCancelDto
import app.pantopus.android.data.api.models.deals.LabeledValueDto
import app.pantopus.android.data.api.models.deals.OfferOutdatedDto
import app.pantopus.android.data.api.models.listing_offers.ListingOfferDto
import app.pantopus.android.data.api.models.listings.ListingDto
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealBadge
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealFooter
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.bid.otherClockName
import app.pantopus.android.ui.screens.deals.bid.zoned
import app.pantopus.android.ui.screens.deals.handle.dayWords
import app.pantopus.android.ui.screens.deals.handle.hourWords
import app.pantopus.android.ui.screens.listing_offers.takesAYes
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.rememberCarePull
import kotlinx.coroutines.delay
import java.time.ZoneId

private const val OVER_THE_BUTTONS = 176

/** The ways from a buyer's own offer. */
class MyItemOfferRoutes(
    /** Back to the listing, where a card is paid with too. */
    val onListing: () -> Unit,
    /** The chat with the seller about this listing. */
    val onMessage: (ListingDto) -> Unit,
)

/** A buyer's own offer (32A), wherever it stands. Only its buyer ever sees this. */
@Composable
fun MyItemOfferScreen(
    routes: MyItemOfferRoutes,
    /** They have looked at what the seller corrected, and kept their offer or withdrawn it. */
    onLooked: () -> Unit = {},
    viewModel: MyItemOfferViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    LaunchedEffect(ui.steps) { if (ui.steps > 0) onLooked() }
    // Kept for them and nothing to look at: it goes on on the page of the handover, and nothing of this one stands in its place.
    val isElsewhere = ui.offer?.isKept == true
    LaunchedEffect(isElsewhere) {
        while (isElsewhere) {
            onLooked()
            delay(ELSEWHERE_LOOK)
        }
    }
    val online by viewModel.online.collectAsStateWithLifecycle()
    val toast by viewModel.toast.collectAsStateWithLifecycle()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    val controller = remember { ToastController() }
    LaunchedEffect(toast) {
        toast?.let {
            controller.show(it)
            viewModel.toastShown()
        }
    }
    val (offer, listing) = (ui.offer to ui.listing)
    Box(modifier = Modifier.fillMaxSize()) {
        CarePage(
            title = "Your offer",
            onBack = routes.onListing,
            modifier = Modifier.testTag("myOffer.page"),
            pull = rememberCarePull(ui.loading, viewModel::load),
            footer =
                if (offer != null && listing != null && !isElsewhere) {
                    (
                        {
                            MyOfferFooter(
                                offer,
                                listing,
                                ui,
                                online,
                                viewModel,
                                routes,
                            )
                        }
                    )
                } else {
                    null
                },
        ) {
            when {
                isElsewhere -> CareRowsPlaceholder(rows = 4)
                offer != null && listing != null -> MyOfferBody(offer, listing, ui)
                ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
                listing == null -> CareRowsPlaceholder(rows = 4)
                else ->
                    DealCard(
                        "This offer isn’t open any more.",
                        "The listing says how it stands now.",
                        Modifier.testTag("myOffer.gone"),
                        onClick = routes.onListing,
                        live = true,
                    )
            }
        }
        ToastHost(controller = controller, modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = OVER_THE_BUTTONS.dp))
    }
    if (offer != null) MyOfferQuestion(offer, ui, viewModel)
}

private const val ELSEWHERE_LOOK = 2_500L

private val ListingOfferDto.isKept: Boolean get() = isAccepted && view?.outdated == null && reservation != null

/** With a card held, what withdrawing does is the server's sentence: at the door the seller is asked first. */
private val ListingOfferDto.heldCancel: HandoverCancelDto? get() = reservation?.now?.cancel

private fun ListingOfferDto.heading(): String =
    when {
        view?.outdated != null -> "Look at your offer again"
        isAccepted -> price?.let { "You agreed on $it" } ?: "It’s yours if you want it"
        isCountered -> "They ask for $counterPrice"
        else -> "Waiting for the seller"
    }

@Composable
private fun MyOfferBody(
    offer: ListingOfferDto,
    listing: ListingDto,
    ui: MyItemOfferUi,
) {
    val outdated = offer.view?.outdated
    DealGroup {
        DealHeading(offer.heading(), Modifier.testTag("myOffer.heading"))
        DealBadge(offer.badge)
        listing.title?.let { DealNote(it) }
    }
    outdated?.let { WhatWasCorrected(offer, it) }
    if (offer.isCountered) CounterCard(offer)
    DealGroup {
        DealLabel("Your offer")
        DealRows(
            offer.view?.rows?.ifEmpty { null } ?: listOf(LabeledValueDto("Payment total", offer.price ?: "Free", strong = true)),
            Modifier.testTag("myOffer.rows"),
        )
        offer.view?.terms?.window?.zone.otherClockName()?.let { DealNote("Times are where it is: $it.") }
        offer.message?.takeIf { it.isNotBlank() }?.let { DealCard("Your note", it) }
    }
    if (outdated != null) {
        DealNote(
            when {
                offer.reservation?.now != null -> "Keep it, and you go on as agreed. Until then your card isn’t charged."
                offer.isAccepted ->
                    "Keep it, and you go on as agreed. Until then your card isn’t charged. Withdraw it, and the item is on sale again."
                else -> "Keep it and it stays as it is, with this day and hour. Withdraw it and it’s gone; you can make a new one."
            },
        )
        offer.heldCancel?.let { DealNote("Withdraw it instead? ${it.line}", Modifier.testTag("myOffer.withdrawing")) }
    } else if (offer.isAccepted) {
        AcceptedNotes(offer, listing)
    }
    ui.problem?.let { DealSaid(it, Modifier.testTag("myOffer.problem")) }
}

@Composable
private fun WhatWasCorrected(
    offer: ListingOfferDto,
    outdated: OfferOutdatedDto,
) {
    if (offer.isAccepted) DealCard(offer.price?.let { "You agreed on $it" } ?: "The seller said yes", null, tone = DealTone.Good)
    DealCard(outdated.line, null, Modifier.testTag("myOffer.outdated"), tone = DealTone.Warn)
    DealGroup(Modifier.testTag("myOffer.changes")) {
        DealLabel("What changed")
        outdated.changes.forEach { DealCard(it.line, null, tone = DealTone.Warn) }
    }
}

@Composable
private fun CounterCard(offer: ListingOfferDto) {
    val delivery = offer.view?.terms?.deliveryCents?.takeIf { it > 0 }?.let { "The delivery in it stays ${inDollars(it)}." }
    DealCard(
        "The seller asks for ${offer.counterPrice}, all in.",
        listOfNotNull(offer.counterMessage?.takeIf { it.isNotBlank() }?.let { "“$it”" }, delivery).joinToString(" ").ifEmpty { null },
        Modifier.testTag("myOffer.counter"),
        tone = DealTone.Info,
    )
}

@Composable
private fun AcceptedNotes(
    offer: ListingOfferDto,
    listing: ListingDto,
) = DealGroup {
    val zone = listing.item?.handoff?.zone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()
    offer.acceptedUntil.zoned(zone)?.let {
        DealNote("It’s held for you until ${dayWords(it)} at ${hourWords(it)}.", Modifier.testTag("myOffer.until"))
    }
    if (offer.price == null) return@DealGroup
    val state = offer.checkout?.state
    // With a state this app doesn't know, or one a person looks at, the badge says where it stands and nothing here says "pay".
    val line = PAID[state] ?: PAY_LATER.takeIf { state in TO_PAY }
    line?.let { DealNote(it, Modifier.testTag("myOffer.pay")) }
    if (state in TO_PAY) OtherWays()
}

/** Nothing is held or paid; no checkout at all is a sale that isn't paid in Pantopus. */
private val TO_PAY = setOf(null, "ready", "retry", "pending")

private const val PAY_LATER = "Payment is a separate step. You pay by card on the listing."

/** A quiet row that says what is missing then, before anybody chooses it. */
@Composable
private fun OtherWays() {
    var open by rememberSaveable { mutableStateOf(false) }
    DealNoteAction(null, "Other ways to pay", { open = !open }, Modifier.testTag("myOffer.otherWays"), arrow = !open)
    if (open) {
        DealNote(
            "You can agree on cash or another way with the seller in Messages. Then there’s no card hold and no code, and Pantopus " +
                "can’t help if something is wrong.",
        )
    }
}

/** Paid, or on its way: there is nothing to pay any more. */
private val PAID =
    mapOf(
        "authorized" to "Your card is held. It’s charged only when you confirm that you have it.",
        "paid" to "Paid.",
        "processing" to "Your payment is going through.",
        "refund_pending" to "Your payment is being given back.",
        "refunded" to "Your payment was given back.",
    )

@Composable
@Suppress("LongParameterList")
private fun MyOfferFooter(
    offer: ListingOfferDto,
    listing: ListingDto,
    ui: MyItemOfferUi,
    online: Boolean,
    viewModel: MyItemOfferViewModel,
    routes: MyItemOfferRoutes,
) {
    val can = online && ui.isFree
    val offline = DealWords.OFFLINE.takeIf { !online }
    val step = { label: String, what: MyOfferStep, tag: String, does: () -> Unit ->
        DealAction(label, does, enabled = can, busy = ui.busy == what, tag = tag)
    }
    val back = step("Withdraw offer", MyOfferStep.TakeBack, "myOffer.back") { viewModel.ask(MyOfferStep.TakeBack) }
    val message = DealAction("Message the seller", { routes.onMessage(listing) }, tag = "myOffer.chat")
    when {
        offer.view?.outdated != null ->
            DealFooter(
                step("Keep my offer", MyOfferStep.Keep, "myOffer.keep", viewModel::keep),
                why = offline,
                // The seller said that they have it, or somebody looks at it: that isn't ended here.
                second = back.takeUnless { offer.reservation?.now != null && offer.heldCancel == null },
                secondEnds = true,
            )
        offer.isCountered ->
            DealFooter(
                // A held item takes no yes to another price.
                step("Agree to ${offer.counterPrice}", MyOfferStep.Agree, "myOffer.agree", viewModel::agree).takeIf { listing.takesAYes },
                why = offline,
                second = back.copy(label = "Say no to ${offer.counterPrice}"),
                secondEnds = true,
            )
        !offer.isAccepted -> DealFooter(null, why = offline, second = back, secondEnds = true)
        offer.checkout?.confirm != null ->
            DealFooter(
                step(offer.checkout.confirm.yes, MyOfferStep.Finish, "myOffer.have") { viewModel.ask(MyOfferStep.Finish) },
                why = offline,
                second = message,
            )
        offer.checkout?.canContinue == true ->
            DealFooter(DealAction("Go on to pay", routes.onListing, tag = "myOffer.payOn"), why = offline, second = message)
        else ->
            DealFooter(
                message,
                step("I have it", MyOfferStep.Finish, "myOffer.have") { viewModel.ask(MyOfferStep.Finish) }
                    .takeIf { offer.checkout?.state in TO_PAY },
                offline,
            )
    }
}

@Composable
private fun MyOfferQuestion(
    offer: ListingOfferDto,
    ui: MyItemOfferUi,
    viewModel: MyItemOfferViewModel,
) {
    val asking = ui.asking ?: return
    val question = if (asking == MyOfferStep.Finish) offer.haveItQuestion() else offer.takeBackQuestion()
    question.Dialog(viewModel::yes, viewModel::dontAsk, ends = asking == MyOfferStep.TakeBack)
}

private fun ListingOfferDto.haveItQuestion(): Question =
    checkout?.confirm?.let { Question(it.title, it.body.orEmpty(), it.yes, it.no.ifBlank { "Not yet" }) }
        ?: Question("Do you have it?", "This ends the sale.", "I have it")

private fun ListingOfferDto.takeBackQuestion(): Question =
    when {
        heldCancel != null ->
            Question(
                "Leave this sale?",
                heldCancel?.line.orEmpty(),
                if (heldCancel?.asksSeller == true) "Withdraw and ask the seller" else "Withdraw offer",
                "Keep it",
            )
        isAccepted -> Question("Leave this sale?", "The item goes back on sale, and the seller is told.", "Withdraw offer", "Keep it")
        isCountered && view?.outdated == null ->
            Question(
                "Say no to $counterPrice?",
                "Your own ${price?.let { "$it " }.orEmpty()}offer is withdrawn with it. You can make a new one.",
                "Say no",
            )
        else ->
            Question("Withdraw your offer?", "The seller can’t accept it any more. You can make a new one.", "Withdraw offer", "Keep it")
    }
