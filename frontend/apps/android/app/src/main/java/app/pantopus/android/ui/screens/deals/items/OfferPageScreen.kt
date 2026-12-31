@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.ai.AICareConfirmDto
import app.pantopus.android.data.api.models.deals.InboxOfferDto
import app.pantopus.android.data.api.models.deals.OfferControlDto
import app.pantopus.android.ui.screens.deals.BelowAsking
import app.pantopus.android.ui.screens.deals.BigPrice
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealBadge
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealFooter
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealNumberRow
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.Leaves
import app.pantopus.android.ui.screens.deals.SumLine
import app.pantopus.android.ui.screens.deals.WhyThisOne
import app.pantopus.android.ui.screens.deals.bid.cleanDollars
import app.pantopus.android.ui.screens.deals.cardFrom
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.CareQuestion
import app.pantopus.android.ui.screens.settings.rules.rememberCarePull

/** One offer with everything it says, what it leaves the seller, and the way on (05B, 32B). */
@Composable
fun OfferPageScreen(
    routes: OfferInboxRoutes,
    viewModel: OfferInboxViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    val inbox = ui.inbox
    val offer = inbox?.offers?.firstOrNull { it.id == viewModel.offerId }
    InboxFrame(viewModel) {
        CarePage(
            title = "Review buyer’s offer",
            onBack = routes.onBack,
            modifier = Modifier.testTag("offer.page"),
            pull = rememberCarePull(ui.loading, viewModel::retry),
            footer = offer?.let { { OfferFooter(it, ui, online, viewModel, routes) } },
        ) {
            when {
                offer != null -> OfferBody(offer, ui, viewModel, routes)
                inbox == null -> InboxWaiting(ui, viewModel::retry)
                else -> {
                    val taken = inbox.offers.firstOrNull { it.isTaken }
                    val why =
                        taken?.let { "${if (it.byPantopus) "I" else "You"} accepted ${it.name}’s." }
                            ?: "It ran out, was withdrawn, or you passed on it."
                    DealCard("This offer isn’t here any more.", why, Modifier.testTag("offer.gone"), live = true)
                }
            }
        }
    }
    InboxQuestion(ui, offer, viewModel)
    ItemTermsSheet(viewModel.beginner.writer, online)
    LaunchedEffect(ui.openTalk) {
        ui.openTalk?.let {
            viewModel.talkOpened()
            routes.onTalk(it)
        }
    }
}

@Composable
private fun OfferBody(
    offer: InboxOfferDto,
    ui: OfferInboxUi,
    viewModel: OfferInboxViewModel,
    routes: OfferInboxRoutes,
) {
    DealGroup {
        OfferPerson(offer, size = 56)
        val card = offer.card ?: cardFrom(offer.title, null)
        BigPrice(card.price, card.priceNote, Modifier.testTag("offer.title"))
        Leaves(offer.leaves, Modifier.testTag("offer.leaves"))
        BelowAsking(card.difference)
        DealBadge(offer.badge)
        offer.buyer?.handle?.let { handle ->
            DealNoteAction(null, "View profile", { routes.onProfile(handle) }, Modifier.testTag("offer.profile"))
        }
    }
    offer.standing?.let {
        DealCard(it, null, Modifier.testTag("offer.standing"))
    }
    HowAndWhen(offer)
    offer.outdated?.let { outdated ->
        DealGroup {
            DealCard(outdated.line, null, Modifier.testTag("offer.outdated"), tone = DealTone.Warn)
            DealLabel("What you corrected")
            outdated.changes.forEach { TickRow(it.line) }
        }
    }
    offer.message?.takeIf { it.isNotBlank() }?.let { DealCard("In their words", "“$it”", Modifier.testTag("offer.message")) }
    if (offer.isTaken) {
        AfterYes(offer, viewModel, routes)
    } else {
        OfferMoney(offer)
    }
    offer.talk?.let { talk -> ItemTalkLink(talk, named = false) { routes.onTalk(talk.id) } }
    WhyThisOne(offer.why, Modifier.testTag("offer.why"))
    offer.noteLine?.let { DealCard(it, null, tone = DealTone.Warn) }
    offer.note?.let { DealNote(it, Modifier.testTag("offer.note")) }
    ui.counter?.let { CounterFields(offer, it, ui.leaves, viewModel) }
    ui.problem?.let { DealSaid(it, Modifier.testTag("offer.problem")) }
}

/** "Buyer handles all loading", and when and how. */
@Composable
private fun HowAndWhen(offer: InboxOfferDto) {
    val lead = offer.lead?.takeIf { it.isNotBlank() }
    if (lead == null && offer.line.isNullOrBlank()) return
    DealCard(
        lead ?: offer.line.orEmpty(),
        offer.line.takeIf { lead != null },
        Modifier.testTag("offer.lead"),
        tone = if (lead?.startsWith("Buyer") == true) DealTone.Good else DealTone.Plain,
    )
}

/** What they are left with is the seller's alone. */
@Composable
private fun OfferMoney(offer: InboxOfferDto) {
    if (offer.money == null) {
        if (offer.terms != null) DealRows(offer.rows, Modifier.testTag("offer.rows"))
        return
    }
    DealGroup {
        DealLabel(DealWords.ONLY_YOU)
        DealRows(offer.money.rows, Modifier.testTag("offer.money"))
    }
}

/** After the seller's yes (31B): whether it is paid, what they get, until when it is held, and what comes next. */
@Composable
internal fun AfterYes(
    offer: InboxOfferDto,
    viewModel: OfferInboxViewModel,
    routes: OfferInboxRoutes,
) {
    offer.payment?.let {
        val tone =
            when {
                it.state == HELD -> DealTone.Info
                it.confirmed -> DealTone.Good
                else -> DealTone.Warn
            }
        DealCard(it.line, null, Modifier.testTag("offer.payment"), tone = tone, live = true)
    }
    OfferMoney(offer)
    offer.heldLine?.let { DealNote(it, Modifier.testTag("offer.held")) }
    if (offer.status != InboxOfferDto.ACCEPTED) return
    DealGroup {
        DealLabel("Next")
        DealRowsCard(
            Modifier.testTag("offer.next"),
            buildList<@Composable () -> Unit> {
                offer.messages(routes)?.let { open ->
                    add { DealRow("Share your address with ${offer.name}", "Messages", Modifier.testTag("offer.address"), onClick = open) }
                }
                if (offer.waits == null) {
                    if (offer.isCardHeld) {
                        add {
                            DealRow(
                                "Handed over?",
                                "Ask ${offer.name} to confirm",
                                Modifier.testTag("offer.askToConfirm"),
                                onClick = viewModel::askToConfirm,
                            )
                        }
                        add {
                            DealRow(
                                "Paid another way?",
                                "Mark it done",
                                Modifier.testTag("offer.paidAnotherWay"),
                                onClick = { viewModel.ask(InboxAsk.PaidAnotherWay) },
                            )
                        }
                    } else {
                        val what = if (offer.payment?.state in UNPAID) InboxAsk.PaidAnotherWay else InboxAsk.HandedOver
                        add { DealRow("Handed over?", "Mark it done", Modifier.testTag("offer.done"), onClick = { viewModel.ask(what) }) }
                    }
                }
            },
        )
        offer.waits?.let { DealNote(it, Modifier.testTag("offer.wait")) }
    }
}

private const val HELD = "authorized"
private val UNPAID = setOf("ready", "retry", "pending")
private val UNDERWAY = setOf("processing", "unavailable")

private val InboxOfferDto.isCardHeld: Boolean get() = payment?.state == HELD

/** Why it can't be marked done yet. A correction stops only a card: what is paid by hand is between the two of them. */
private val InboxOfferDto.waits: String?
    get() =
        when {
            outdated != null && isCardHeld -> "They have to look at what you corrected first."
            payment?.state in UNDERWAY -> payment?.line
            else -> null
        }

internal fun InboxOfferDto.messages(routes: OfferInboxRoutes): (() -> Unit)? =
    buyer?.id?.let { id -> { routes.onMessage(id, buyer?.name.orEmpty()) } }

/** Another price for the whole, as it is today: for an offer that isn't discussed. */
@Composable
private fun CounterFields(
    offer: InboxOfferDto,
    typed: String,
    /** "You receive $344.25 after the card fee" */
    leaves: SumOf?,
    viewModel: OfferInboxViewModel,
) = DealGroup {
    DealLabel("Ask for another price")
    DealRowsCard(
        rows =
            listOf {
                Column {
                    DealNumberRow(
                        "Ask for, all in",
                        typed,
                        { viewModel.setCounter(cleanDollars(it)) },
                        before = "$",
                        placeholder = "$",
                        decimal = true,
                        tag = "offer.counterAmount",
                    )
                    leaves?.let { SumLine(it.line, it.settled, Modifier.testTag("offer.counterSum")) }
                }
            },
    )
    offer.terms?.deliveryCents?.takeIf { it > 0 }?.let { DealNote("The delivery in it stays ${inDollars(it)}.") }
}

@Composable
private fun OfferFooter(
    offer: InboxOfferDto,
    ui: OfferInboxUi,
    online: Boolean,
    viewModel: OfferInboxViewModel,
    routes: OfferInboxRoutes,
) {
    val offline = DealWords.OFFLINE.takeIf { !online }
    val can = online && ui.isFree
    val accept = offer.controls.firstOrNull { it.kind == OfferControlDto.ACCEPT }
    val decline = offer.controls.firstOrNull { it.kind == OfferControlDto.DECLINE }
    val cents = ui.counterCents
    when {
        ui.counter != null && offer.isWaiting ->
            DealFooter(
                DealAction(
                    if (cents == null) "Ask for a price" else "Ask for ${inDollars(cents)}",
                    viewModel::counter,
                    enabled = can && cents != null,
                    busy = ui.busy == InboxStep.Counter,
                    tag = "offer.counterSend",
                ),
                DealAction("Not now", { viewModel.setCounter(null) }, enabled = ui.isFree, tag = "offer.counterClose"),
                offline,
            )
        offer.isTaken ->
            offer.messages(routes)?.let { DealFooter(DealAction("Message ${offer.name}", it, tag = "offer.chat"), why = offline) }
        accept != null || decline != null ->
            DealFooter(
                accept?.let {
                    DealAction(
                        it.label,
                        { viewModel.ask(InboxAsk.Accept) },
                        enabled = can && it.enabled,
                        busy = ui.busy == InboxStep.Accept,
                        tag = "offer.accept",
                    )
                },
                decline?.let { DealAction(it.label, { viewModel.ask(InboxAsk.Pass) }, enabled = can, tag = "offer.pass") },
                offline ?: accept?.why,
                second = offer.otherWay(viewModel, can).takeIf { decline != null },
            )
    }
}

/** Beside a yes and a no: terms to discuss, or another price for the whole where it isn't discussed. */
private fun InboxOfferDto.otherWay(
    viewModel: OfferInboxViewModel,
    can: Boolean,
): DealAction? {
    val change = propose
    return when {
        change != null -> DealAction(change.label, { viewModel.propose(this) }, enabled = can, tag = "offer.propose")
        // Where no yes can be said (the item is held), no other price is asked either.
        totalCents > 0 && talk?.isLive != true && controls.any { it.kind == OfferControlDto.ACCEPT } ->
            DealAction("Ask for another price", viewModel::openCounter, enabled = can, tag = "offer.ask")
        else -> null
    }
}

/** The question before a step that promises or ends something. */
@Composable
internal fun InboxQuestion(
    ui: OfferInboxUi,
    offer: InboxOfferDto?,
    viewModel: OfferInboxViewModel,
) {
    val asking = ui.asking ?: return
    questionOf(
        asking,
        offer ?: return,
        viewModel.othersWait,
        ui.counterCents ?: 0,
    ).Dialog(viewModel::yes, viewModel::dontAsk, ends = asking == InboxAsk.Pass)
}

internal class Question(
    val title: String,
    val body: String,
    val yes: String,
    val no: String = "Not yet",
) {
    @Composable
    fun Dialog(
        onYes: () -> Unit,
        onNo: () -> Unit,
        /** The yes ends something. */
        ends: Boolean = false,
    ) = CareQuestion(AICareConfirmDto(title, body, yes, no), onYes = onYes, onNo = onNo, destructive = ends)
}

private fun questionOf(
    asking: InboxAsk,
    offer: InboxOfferDto,
    others: Boolean,
    asked: Int,
): Question {
    val name = offer.name
    val paid = offer.totalCents > 0
    val released = if (offer.isCardHeld) "We’ll release the hold on their card, and nobody is charged." else "Nothing was paid in Pantopus."
    return when (asking) {
        InboxAsk.Accept ->
            Question(
                if (paid) "Accept $name’s ${offer.price} offer?" else "Give it to $name?",
                listOfNotNull(
                    listOfNotNull(offer.card?.whenLine, offer.card?.priceNote).joinToString(", ").ifEmpty { null }?.let { "$it." },
                    "Everyone else is told.".takeIf { others },
                    if (paid) "$name still has to pay." else "$name is told that it’s theirs.",
                ).joinToString(" "),
                if (paid) "Accept ${offer.price}" else "Give it to them",
            )
        InboxAsk.Pass -> Question("Pass on $name’s offer?", "$name is told that you passed, not why.", "Pass", "Keep it")
        InboxAsk.PaidAnotherWay ->
            Question(
                "Were you paid another way?",
                "$released Mark it done only if $name has it and you have your ${offer.price}.",
                "Yes, mark it done",
            )
        InboxAsk.HandedOver -> Question("Did $name get it?", "This ends the sale.", "Mark it done")
        InboxAsk.LowerCounter ->
            Question(
                if (asked < offer.totalCents) "Ask for less than they offered?" else "Ask for the same price?",
                "$name offered ${offer.price}. You would ask for ${inDollars(asked)}.",
                "Ask for ${inDollars(asked)}",
                "Change it",
            )
    }
}
