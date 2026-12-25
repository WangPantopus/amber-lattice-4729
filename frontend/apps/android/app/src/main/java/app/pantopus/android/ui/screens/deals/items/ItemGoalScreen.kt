@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.ai.AICareControlDto
import app.pantopus.android.data.api.models.deals.DealPageResponse
import app.pantopus.android.data.api.models.deals.GoalOfferDto
import app.pantopus.android.data.api.models.deals.ItemGoalDto
import app.pantopus.android.data.api.models.deals.ItemMatchDto
import app.pantopus.android.data.api.models.deals.ItemProposalDto
import app.pantopus.android.data.api.models.deals.ItemTermsDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealFooter
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.bid.otherClockName
import app.pantopus.android.ui.screens.deals.work.DealControls
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.CareQuestion
import app.pantopus.android.ui.screens.settings.rules.rememberCarePull

/** The ways from the page of a search or of a sale. */
class ItemGoalRoutes(
    val onBack: () -> Unit,
    val onListing: (listingId: String) -> Unit,
    val onOffers: (listingId: String) -> Unit,
    val onOffer: (listingId: String, offerId: String) -> Unit,
    /** The review of an offer with the seller's own price and hour. */
    val onReview: (listingId: String, terms: ItemTermsDto) -> Unit,
    val onTalk: (listingId: String, talkId: String) -> Unit,
    /** The form of a search. */
    val onEditFind: (dealId: String) -> Unit,
    /** The seller's instructions. */
    val onEditSell: (listingId: String) -> Unit,
    val onFindAnother: () -> Unit,
)

/** A search for an item (33), or what Pantopus does for somebody's sale. */
@Composable
fun ItemGoalScreen(
    routes: ItemGoalRoutes,
    viewModel: ItemGoalViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    var asksKind by rememberSaveable { mutableStateOf<String?>(null) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    LaunchedEffect(ui.closed) { if (ui.closed) routes.onBack() }
    val goal = ui.goal
    val press: (AICareControlDto) -> Unit = { control ->
        when {
            control.kind == DealControls.EDIT || control.kind == DealControls.RESUME -> goal?.let { routes.edit(it) }
            control.kind == DealControls.OPEN -> goal?.listingId?.let(routes.onOffers)
            control.confirm != null -> asksKind = control.kind
            else -> viewModel.run(control)
        }
    }
    CarePage(
        title = goal?.title.orEmpty(),
        onBack = routes.onBack,
        modifier = Modifier.testTag("goal.page"),
        pull = rememberCarePull(ui.loading, viewModel::load),
        footer = goal?.let { { GoalFooter(it, ui, online, routes, press) } },
    ) {
        ui.said?.let { DealSaid(it, Modifier.testTag("goal.said")) }
        when {
            goal != null -> GoalBody(goal, ui, online, routes, viewModel, press)
            ui.gone ->
                DealCard(
                    "This is no longer here",
                    "It was deleted, or it has finished.",
                    Modifier.testTag("goal.gone"),
                    onClick = routes.onBack,
                )
            ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
            else -> CareRowsPlaceholder(rows = 4)
        }
    }
    val asked = goal?.controls?.firstOrNull { it.kind == asksKind }
    asked?.confirm?.let { words ->
        CareQuestion(
            words,
            onYes = {
                asksKind = null
                viewModel.run(asked)
            },
            onNo = { asksKind = null },
            destructive = asked.style == "destructive",
        )
    }
}

private fun ItemGoalRoutes.edit(goal: ItemGoalDto) {
    if (goal.isBuyer) onEditFind(goal.id) else goal.listingId?.let(onEditSell)
}

/** Its first button is what helps most now: the review of what fits, or another search while nothing does (33A, 33B). */
@Composable
private fun GoalFooter(
    goal: ItemGoalDto,
    ui: ItemGoalUi,
    online: Boolean,
    routes: ItemGoalRoutes,
    press: (AICareControlDto) -> Unit,
) {
    val edit = goal.controls.firstOrNull { it.kind == DealControls.EDIT }
    val proposal = goal.proposal
    val best = goal.best
    val main =
        when {
            proposal != null -> routes.opening(proposal)?.let { DealAction(proposal.button, it, tag = "goal.review") }
            best != null && goal.listingId != null ->
                DealAction("Review ${best.price} offer", { routes.onOffer(goal.listingId, best.id) }, tag = "goal.review")
            goal.isOver && goal.isBuyer -> DealAction("Find it for me", routes.onFindAnother, tag = "goal.again")
            else -> null
        }
    val change =
        edit?.let { DealAction(it.label, { press(it) }, enabled = ui.working == null && online, tag = "goal.${it.kind}") }
    DealFooter(
        main ?: change,
        change.takeIf { main != null },
        "You’re offline. This can’t be changed right now.".takeIf { !online },
    )
}

/** Terms from a discussion open there; the seller's own price opens the review of an offer. */
private fun ItemGoalRoutes.opening(proposal: ItemProposalDto): (() -> Unit)? {
    val talk = proposal.talk
    val terms = proposal.terms
    return when {
        talk != null -> ({ onTalk(proposal.listingId, talk.id) })
        terms != null -> ({ onReview(proposal.listingId, terms) })
        else -> null
    }
}

@Composable
@Suppress("LongParameterList")
private fun GoalBody(
    goal: ItemGoalDto,
    ui: ItemGoalUi,
    online: Boolean,
    routes: ItemGoalRoutes,
    viewModel: ItemGoalViewModel,
    press: (AICareControlDto) -> Unit,
) {
    DealGroup {
        goal.statusLine?.let { DealLabel(it.lowercase().replaceFirstChar { c -> c.uppercase() }, Modifier.testTag("goal.status")) }
        // "Nothing fits yet." stands below, whole.
        goal.line?.takeIf { goal.none == null || !goal.isBuyer }?.let { DealNote(it, Modifier.testTag("goal.line")) }
        goal.listingId?.takeIf { !goal.isBuyer }?.let { id -> CareTextAction("See the listing", { routes.onListing(id) }) }
        goal.terms.zone.otherClockName()?.let { DealNote("Times are ${if (goal.isBuyer) "at your home" else "where it is"}: $it.") }
    }
    if (goal.talks.isNotEmpty()) {
        DealGroup(Modifier.testTag("goal.talks")) {
            DealLabel(DealWords.FOR_DISCUSSION)
            goal.talks.forEach { talk -> ItemTalkLink(talk, named = true) { routes.onTalk(talk.listingId, talk.id) } }
        }
    }
    if (goal.isBuyer) BuyerPart(goal, ui, online, routes, viewModel) else SellerPart(goal, routes)
    DealGroup {
        DealLabel(if (goal.isBuyer) "What I’m looking for" else "Your instructions")
        DealRows(goal.summary.ifEmpty { goal.rows }, Modifier.testTag("goal.summary"))
        goal.promise?.let { DealNote(if (goal.isBuyer) "$it Nobody sees your limit." else it) }
    }
    if (goal.history.isNotEmpty()) {
        DealGroup {
            DealLabel("What I did")
            DealRowsCard(Modifier.testTag("goal.history"), goal.history.map { run -> { DealRow(run.day, run.line.orEmpty()) } })
        }
    }
    GoalControls(goal, ui, online, press)
}

@Composable
private fun GoalControls(
    goal: ItemGoalDto,
    ui: ItemGoalUi,
    online: Boolean,
    press: (AICareControlDto) -> Unit,
) {
    val rest = goal.controls.filter { it.kind != DealControls.EDIT && it.kind != DealControls.OPEN && it.kind != DealControls.TALK }
    if (rest.isEmpty()) return
    DealGroup {
        rest.forEach { control ->
            CareButton(
                control.label,
                { press(control) },
                Modifier.fillMaxWidth().testTag("goal.${control.kind}"),
                kind = if (control.style == "destructive") CareButtonKind.Destructive else CareButtonKind.Outlined,
                enabled = ui.working == null && online,
                busy = ui.working == control.kind,
            )
        }
    }
}

/** What stands in the frame isn't repeated under it. */
private val ItemGoalDto.others: List<ItemMatchDto>
    get() = matches.filterNot { proposal?.kind == "match" && it.listingId == proposal?.listingId }

@Composable
private fun BuyerPart(
    goal: ItemGoalDto,
    ui: ItemGoalUi,
    online: Boolean,
    routes: ItemGoalRoutes,
    viewModel: ItemGoalViewModel,
) {
    goal.proposal?.let { ProposalPart(it) { routes.onListing(it.listingId) } }
    goal.none?.let { none ->
        DealGroup(Modifier.testTag("goal.none")) {
            DealHeading(none.title)
            none.line?.let { DealNote(it) }
        }
    }
    OwnOffers(goal.offers, routes)
    val others = goal.others
    val delivery = goal.terms.handoff == FindItemDraft.DELIVERY
    if (others.isNotEmpty()) {
        DealGroup(Modifier.testTag("goal.others")) {
            DealLabel(if (goal.proposal?.kind == "match") "Compare others" else goal.matchesLine ?: "What fits")
            others.forEach { match -> MatchPart(match, delivery, routes, null) }
        }
    }
    if (goal.ask.isNotEmpty()) {
        DealGroup(Modifier.testTag("goal.ask")) {
            DealLabel("Would fit, but it isn’t said")
            goal.ask.forEach { match ->
                val canAsk = online && ui.working == null && match.missing.isNotEmpty() && !match.asked
                MatchPart(match, delivery, routes, if (canAsk) ({ viewModel.ask(match) }) else null)
            }
        }
    }
    goal.matchesNote?.let { DealNote(it, Modifier.testTag("goal.matchesNote")) }
}

@Composable
private fun OwnOffers(
    offers: List<GoalOfferDto>,
    routes: ItemGoalRoutes,
) {
    if (offers.isEmpty()) return
    DealGroup(Modifier.testTag("goal.offers")) {
        DealLabel("Your offers")
        offers.forEach { offer -> OwnOffer(offer, routes) }
    }
}

@Composable
private fun OwnOffer(
    offer: GoalOfferDto,
    routes: ItemGoalRoutes,
) {
    val stands =
        when (offer.status) {
            "pending" -> "Waiting for the seller."
            "countered" -> "They asked for another price."
            "accepted" -> "They said yes."
            "completed" -> "Yours."
            else -> null
        }
    DealCard(
        offer.title,
        listOfNotNull("${offer.line}.", stands).joinToString(" "),
        onClick =
            offer.listingId?.let {
                    id ->
                { routes.onListing(id) }
            },
    )
}

/** The one to look at first (03B): in the server's words, with everything it would cost. */
@Composable
private fun ProposalPart(
    proposal: ItemProposalDto,
    onListing: () -> Unit,
) = DealGroup(Modifier.testTag("goal.proposal")) {
    CareTextAction(proposal.name, onListing)
    DealHeading(proposal.title)
    // "Not all you asked for" isn't good news.
    val matches = proposal.needsTitle.startsWith("Matches")
    DealCard(proposal.needsTitle, proposal.needsLine, tone = if (matches) DealTone.Good else DealTone.Warn)
    DealRows(proposal.rows, Modifier.testTag("goal.proposal.rows"))
    proposal.why?.takeIf { it.isNotBlank() }?.let { DealCard(proposal.whyTitle, it) }
    proposal.note?.let { DealNote(it) }
}

/** One that fits, or might: everything it would cost, and why it is here. */
@Composable
private fun MatchPart(
    match: ItemMatchDto,
    /** They need it brought. */
    delivery: Boolean,
    routes: ItemGoalRoutes,
    onAsk: (() -> Unit)?,
) {
    val fits = match.fit != "ask"
    // The item's own price is never shown as if it were all of it.
    val cost =
        when {
            match.totalCents == 0 -> "Free"
            match.totalCents != null -> "${inDollars(match.totalCents)} total"
            match.headline != null -> match.headline + if (delivery) ", before delivery" else ""
            else -> "No price yet"
        }
    DealCard(
        if (fits) match.headline ?: match.title else match.title,
        listOfNotNull(if (fits) match.title else cost, match.placeLine).joinToString(" · "),
        Modifier.testTag("goal.match.${match.listingId}"),
        onClick = { routes.onListing(match.listingId) },
    ) {
        val terms = match.terms
        listOfNotNull(match.whenLine, match.condition).joinToString(" · ").ifEmpty { null }?.let { DealNote(it) }
        match.has.forEach { DealNote(it.line) }
        match.why?.let { DealNote(it) }
        if (match.wordsMissing.isNotEmpty()) DealNote("Not in the listing: ${match.wordsMissing.joinToString(", ")}")
        if (fits && terms != null) {
            CareTextAction("Review offer", { routes.onReview(match.listingId, terms) }, Modifier.testTag("goal.match.review"))
        }
        onAsk?.let { CareTextAction("Ask the seller", it, Modifier.testTag("goal.match.ask")) }
    }
}

@Composable
private fun SellerPart(
    goal: ItemGoalDto,
    routes: ItemGoalRoutes,
) {
    val listingId = goal.listingId
    goal.best?.let { best ->
        DealGroup(Modifier.testTag("goal.best")) {
            OfferPerson(best, size = 36)
            DealHeading(best.title)
            goal.recommendation?.line?.let { DealCard(goal.recommendation.title, it, tone = DealTone.Info) }
        }
    }
    goal.noPick?.let { DealCard(it, null, Modifier.testTag("goal.noPick"), tone = DealTone.Warn) }
    goal.none?.let { DealCard(it.title, it.line, Modifier.testTag("goal.none")) }
    if (listingId != null) {
        CareButton(
            goal.countLine?.let { "$it: see them all" } ?: "See your offers",
            { routes.onOffers(listingId) },
            Modifier.fillMaxWidth().testTag("goal.allOffers"),
            kind = CareButtonKind.Outlined,
        )
    }
    goal.evidence?.line?.takeIf { goal.state == DealPageResponse.ON }?.let {
        DealGroup(Modifier.testTag("goal.evidence")) {
            DealLabel("Prices around here")
            DealNote(it)
        }
    }
}
