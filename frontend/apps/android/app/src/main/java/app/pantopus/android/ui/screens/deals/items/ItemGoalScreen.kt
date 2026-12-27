@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.ai.AICareControlDto
import app.pantopus.android.data.api.models.deals.DealPageResponse
import app.pantopus.android.data.api.models.deals.GoalOfferDto
import app.pantopus.android.data.api.models.deals.ItemGoalDto
import app.pantopus.android.data.api.models.deals.ItemMatchDto
import app.pantopus.android.data.api.models.deals.ItemProposalDto
import app.pantopus.android.data.api.models.deals.ItemTermsDto
import app.pantopus.android.data.api.models.deals.MatchMissingDto
import app.pantopus.android.data.api.models.deals.PrivateStartDto
import app.pantopus.android.data.api.models.deals.ThingRefDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.screens.compose.listing.ComesIntoView
import app.pantopus.android.ui.screens.deals.AudienceLabel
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
import app.pantopus.android.ui.screens.deals.DealProgressCard
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealTrail
import app.pantopus.android.ui.screens.deals.ResultCard
import app.pantopus.android.ui.screens.deals.ResultRow
import app.pantopus.android.ui.screens.deals.ThingPhoto
import app.pantopus.android.ui.screens.deals.bid.otherClockName
import app.pantopus.android.ui.screens.deals.cardFrom
import app.pantopus.android.ui.screens.deals.hold.HoursEnded
import app.pantopus.android.ui.screens.deals.hold.SearchPermission
import app.pantopus.android.ui.screens.deals.learning.StartedByRepeat
import app.pantopus.android.ui.screens.deals.work.DealControls
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.CareQuestion
import app.pantopus.android.ui.screens.settings.rules.rememberCarePull

/** The ways from the page of a search or of a sale. */
@Suppress("LongParameterList")
class ItemGoalRoutes(
    val onBack: () -> Unit,
    val onListing: (listingId: String) -> Unit,
    /** The page of a private match, whose offer form starts with what is handed over. */
    val onPrivate: (id: String, start: PrivateStartDto?) -> Unit,
    val onOffers: (listingId: String) -> Unit,
    val onOffer: (thing: ThingRefDto, offerId: String) -> Unit,
    /** The review of an offer with the seller's own price and hour. */
    val onReview: (listingId: String, terms: ItemTermsDto) -> Unit,
    val onTalk: (listingId: String, talkId: String) -> Unit,
    /** The form of a search. */
    val onEditFind: (dealId: String) -> Unit,
    /** The seller's instructions. */
    val onEditSell: (thing: ThingRefDto) -> Unit,
    val onFindAnother: () -> Unit,
    /** What Pantopus may reserve and hold for a search by itself. */
    val onPermission: (dealId: String) -> Unit,
    /** In which hours. */
    val onHours: (dealId: String) -> Unit,
    /** The page of what started this one. */
    val onRepeating: (dealId: String) -> Unit,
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
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.shown() }
    LifecycleStartEffect(Unit) {
        viewModel.follow()
        onStopOrDispose { viewModel.unfollow() }
    }
    LaunchedEffect(ui.closed) { if (ui.closed) routes.onBack() }
    val goal = ui.goal
    val press: (AICareControlDto) -> Unit = { control ->
        when {
            control.kind == DealControls.EDIT || control.kind == DealControls.RESUME -> goal?.let { routes.edit(it) }
            control.kind == DealControls.OPEN -> goal?.sold?.let(routes::openOffers)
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
        // Pressed far down the page it would be out of sight up here.
        ui.said?.let { ComesIntoView(there = true) { DealSaid(it, Modifier.testTag("goal.said")) } }
        ui.hoursEndAlone?.let { HoursEnded(it) }
        // The choice itself is gone: nobody else lives there any more.
        ui.homeSaid?.takeIf { goal?.household?.options.isNullOrEmpty() }?.let { HomeSaid(it) }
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
    if (goal.isBuyer) onEditFind(goal.id) else goal.sold?.let(onEditSell)
}

/** Under the page: to change it, or to look for something else once it is over (33B, 80A). */
@Composable
private fun GoalFooter(
    goal: ItemGoalDto,
    ui: ItemGoalUi,
    online: Boolean,
    routes: ItemGoalRoutes,
    press: (AICareControlDto) -> Unit,
) {
    val edit = goal.controls.firstOrNull { it.kind == DealControls.EDIT }
    // The filled button of something that fits stands on its card.
    val shown = goal.proposal?.let { routes.opening(it) } != null || goal.best != null
    val again = DealAction("Find it for me", routes.onFindAnother, tag = "goal.again").takeIf { goal.isOver && goal.isBuyer }
    val change =
        edit?.let { DealAction(it.label, { press(it) }, enabled = ui.working == null && online, tag = "goal.${it.kind}") }
    DealFooter(
        again ?: change.takeIf { !shown },
        change.takeIf { again != null || shown },
        "You’re offline. This can’t be changed right now.".takeIf { !online },
    )
}

/** All offers on a thing: a private match has them on its own page. */
private fun ItemGoalRoutes.openOffers(thing: ThingRefDto) = if (thing.isPrivate) onPrivate(thing.id, null) else onOffers(thing.id)

/** The page of a thing, whichever kind it is. */
private fun ItemGoalRoutes.open(thing: ThingRefDto) = if (thing.isPrivate) onPrivate(thing.id, null) else onListing(thing.id)

/**
 * Terms from a discussion open there; the seller's own price opens the review of an offer. An offer on a private match is made
 * on its own page.
 */
private fun ItemGoalRoutes.opening(proposal: ItemProposalDto): (() -> Unit)? {
    val talk = proposal.talk
    val terms = proposal.terms
    val thing = proposal.thing ?: return null
    return when {
        thing.isPrivate -> ({ onPrivate(thing.id, proposal.offer) })
        talk != null -> ({ onTalk(thing.id, talk.id) })
        terms != null -> ({ onReview(thing.id, terms) })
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
        DealProgressCard(goal.progress, Modifier.testTag("goal.progress"))
        // "Nothing fits yet." stands below, whole.
        goal.line?.takeIf { goal.none == null || !goal.isBuyer }?.let { DealNote(it, Modifier.testTag("goal.line")) }
        goal.sold?.takeIf { !goal.isBuyer }?.let { thing ->
            CareTextAction(if (thing.isPrivate) "See the private match" else "See the listing", { routes.open(thing) })
        }
        goal.terms.zone.otherClockName()?.let { DealNote("Times are ${if (goal.isBuyer) "at your home" else "where it is"}: $it.") }
    }
    goal.repeat?.let { StartedByRepeat(it) { _ -> routes.onRepeating(it.dealId) } }
    if (goal.isBuyer) BuyerPart(goal, ui, online, routes, viewModel) else SellerPart(goal, routes)
    if (goal.talks.isNotEmpty()) {
        DealGroup(Modifier.testTag("goal.talks")) {
            DealLabel("Discussions")
            goal.talks.forEach { talk -> ItemTalkLink(talk, named = true) { routes.onTalk(talk.listingId, talk.id) } }
        }
    }
    DealGroup {
        DealLabel(if (goal.isBuyer) "What I’m looking for" else "Your instructions")
        DealRows(goal.summary.ifEmpty { goal.rows }, Modifier.testTag("goal.summary"))
        goal.promise?.let { DealNote(if (goal.isBuyer) "$it Nobody sees your limit." else it) }
    }
    DealTrail(goal.history, Modifier.testTag("goal.history"))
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
    get() = matches.filterNot { it.thing != null && it.thing == proposal?.thing }

@Composable
private fun BuyerPart(
    goal: ItemGoalDto,
    ui: ItemGoalUi,
    online: Boolean,
    routes: ItemGoalRoutes,
    viewModel: ItemGoalViewModel,
) {
    goal.permission?.let {
        SearchPermission(
            it,
            ui.permissionSaid,
            ui.hoursEnd,
            onOpen = { routes.onPermission(goal.id) },
            onHours = { routes.onHours(goal.id) },
            onTakeBack = viewModel::takeBack.takeIf { online && ui.working == null },
        )
    }
    goal.proposal?.let { ProposalPart(it, routes) }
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
            DealLabel(if (goal.proposal != null) "Also fits" else goal.matchesLine ?: "What fits")
            DealRowsCard(rows = others.map { match -> { MatchPart(match, delivery, routes, emptyList(), null) } })
        }
    }
    if (goal.ask.isNotEmpty()) {
        DealGroup(Modifier.testTag("goal.ask")) {
            DealLabel("Would fit, but it isn’t said")
            DealRowsCard(
                rows =
                    goal.ask.map { match ->
                        val open = match.missing.filterNot { "${match.thing?.key}:${it.key}" in ui.asked }
                        val canAsk = online && ui.working == null && !match.asked
                        {
                            MatchPart(match, delivery, routes, open, if (canAsk) ({ key: String -> viewModel.ask(match, key) }) else null)
                        }
                    },
            )
        }
    }
    goal.matchesNote?.let { DealNote(it, Modifier.testTag("goal.matchesNote")) }
    goal.privateLine?.let { DealNote(it, Modifier.testTag("goal.privateLine")) }
    goal.household?.let { WhoseSearch(it, ui.homeSaid, viewModel::shareHome.takeIf { online && ui.working == null }) }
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
) = DealCard(
    offer.title,
    offer.line,
    Modifier.testTag("goal.offer.${offer.id}"),
    onClick = offer.thing?.let { thing -> { routes.open(thing) } },
) {
    DealBadge(offer.badge)
    AudienceLabel(offer.audienceLine)
    offer.note?.takeIf { it.isNotBlank() }?.let { DealNote(it) }
}

/** The one to look at first (80A): its photo, the price large, when, and closed under it everything it would cost and why. */
@Composable
private fun ProposalPart(
    proposal: ItemProposalDto,
    routes: ItemGoalRoutes,
) {
    val card = proposal.card ?: cardFrom(proposal.title, proposal.needsLine, proposal.why)
    ResultCard(
        card = card,
        badge = proposal.badge,
        modifier = Modifier.testTag("goal.proposal"),
        photo = proposal.card?.let { { ThingPhoto(it.photoUrl, Modifier.fillMaxWidth().height(PHOTO.dp), it.thing?.category) } },
        who = {
            AudienceLabel(proposal.audienceLine)
            DealNoteAction(null, proposal.name, { proposal.thing?.let(routes::open) }, Modifier.testTag("goal.proposal.item"))
        },
        action = routes.opening(proposal)?.let { DealAction(proposal.button, it, tag = "goal.review") },
        // Whose terms these are, and until when: never under a closed row.
        lines = listOfNotNull(proposal.note),
        why = { DealRows(proposal.rows, Modifier.testTag("goal.proposal.rows")) },
    )
}

private const val PHOTO = 170
private const val FACE = 56

/** The offer at its own price: a listing's review, or the form on a private match's page. */
private fun ItemGoalRoutes.reviewing(match: ItemMatchDto): (() -> Unit)? {
    val thing = match.thing ?: return null
    val terms = match.terms
    val offer = match.offer
    return when {
        thing.isPrivate && offer != null -> ({ onPrivate(thing.id, offer) })
        !thing.isPrivate && terms != null -> ({ onReview(thing.id, terms) })
        else -> null
    }
}

/** One that fits, or might: everything it would cost, and why it is here. */
@Composable
private fun MatchPart(
    match: ItemMatchDto,
    /** They need it brought. */
    delivery: Boolean,
    routes: ItemGoalRoutes,
    /** What the listing doesn't say and wasn't asked yet. */
    open: List<MatchMissingDto>,
    onAsk: ((key: String) -> Unit)?,
) {
    val fits = match.fit != "ask"
    val card = match.card ?: cardFrom(match.headline ?: "No price yet", null)
    // The item's own price is never shown as if it were all of it.
    val beside = "before delivery".takeIf { !fits && delivery && match.totalCents == null && match.headline != null }
    ResultRow(
        card = card,
        lines =
            listOfNotNull(
                listOfNotNull(match.title, beside).joinToString(" · "),
                listOfNotNull(card.whenLine ?: match.whenLine, match.condition, match.placeLine).joinToString(" · "),
                match.ownerLine,
                card.completeLine ?: match.has.joinToString(". ") { it.line },
                match.why,
                match.wordsMissing.takeIf { it.isNotEmpty() }?.let { "Not in the listing: ${it.joinToString(", ")}" },
            ),
        onOpen = { match.thing?.let(routes::open) },
        modifier = Modifier.testTag("goal.match.${match.thing?.id}"),
        audience = match.audienceLine,
        more = {
            if (fits) {
                routes.reviewing(match)?.let { CareTextAction("Review offer", it, Modifier.testTag("goal.match.review")) }
            }
            val owner = if (match.thing?.isPrivate == true) "owner" else "seller"
            // One thing at a time: with "Assist me" nobody is asked before a tap (contract 07, section 6).
            if (!fits && open.size < match.missing.size) DealNote("Asked. You’ll hear when the $owner answers.")
            onAsk?.let { ask ->
                open.forEach { one ->
                    DealNoteAction(
                        one.question,
                        "Ask the $owner",
                        { ask(one.key) },
                        Modifier.testTag("goal.match.ask.${one.key}"),
                        arrow = false,
                    )
                }
            }
        },
    ) { ThingPhoto(card.photoUrl, Modifier.fillMaxSize(), card.thing?.category) }
}

@Composable
private fun SellerPart(
    goal: ItemGoalDto,
    routes: ItemGoalRoutes,
) {
    val thing = goal.sold
    goal.best?.let { best ->
        ResultCard(
            card = best.card ?: cardFrom(best.title, best.line),
            badge = best.badge,
            modifier = Modifier.testTag("goal.best"),
            who = {
                // An offer on a private match has no face, and no place for one either.
                if (thing?.isPrivate == true) {
                    AudienceLabel("Private match")
                    best.whoLine?.let { DealNote(it, Modifier.testTag("goal.best.who")) }
                } else {
                    OfferPerson(best, size = FACE)
                }
            },
            action =
                thing?.let { about ->
                    DealAction("Review ${best.price} offer", { routes.onOffer(about, best.id) }, tag = "goal.review")
                },
            leaves = best.leaves,
            why = best.money?.let { money -> { DealRows(money.rows) } },
        )
    }
    goal.noPick?.let { DealCard(it, null, Modifier.testTag("goal.noPick"), tone = DealTone.Warn) }
    goal.none?.let { DealCard(it.title, it.line, Modifier.testTag("goal.none")) }
    if (thing != null) {
        CareButton(
            goal.countLine?.let { "$it: see them all" } ?: "See your offers",
            { routes.openOffers(thing) },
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
