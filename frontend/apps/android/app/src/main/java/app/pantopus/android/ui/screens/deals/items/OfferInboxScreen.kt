@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.InboxOfferDto
import app.pantopus.android.data.api.models.deals.OfferInboxDto
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.screens.deals.BelowAsking
import app.pantopus.android.ui.screens.deals.BigPrice
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealBadge
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealFace
import app.pantopus.android.ui.screens.deals.DealFooter
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.ResultCard
import app.pantopus.android.ui.screens.deals.ResultRow
import app.pantopus.android.ui.screens.deals.cardFrom
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.rememberCarePull
import app.pantopus.android.ui.screens.trades.TradeList
import app.pantopus.android.ui.screens.trades.TradeListRoutes
import app.pantopus.android.ui.screens.trades.TradeNote
import app.pantopus.android.ui.screens.trades.rememberTradeList
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon

/** The ways from a seller's offers. */
class OfferInboxRoutes(
    val onBack: () -> Unit,
    val onOffer: (offerId: String) -> Unit,
    val onListing: () -> Unit,
    /** The chat with a buyer. */
    val onMessage: (userId: String, name: String) -> Unit,
    val onProfile: (handle: String) -> Unit,
    val onTalk: (talkId: String) -> Unit,
)

/** Over the page's buttons. */
private const val OVER_THE_BUTTONS = 132

/** A seller's offers on one item, in the server's order (31A). No list has a yes in it. */
@Composable
fun OfferInboxScreen(
    routes: OfferInboxRoutes,
    sell: SellRoutes,
    /** Where the cards of trades about this item lead. */
    tradeRoutes: TradeListRoutes? = null,
    viewModel: OfferInboxViewModel = hiltViewModel(),
) {
    val toasts = remember { ToastController() }
    val trades = tradeRoutes?.let { rememberTradeList(viewModel.listingId, it) { said -> toasts.show(said) } }
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val inbox = ui.inbox
    val pick = inbox?.offers?.firstOrNull { it.id == inbox.recommendation?.offerId }
    val taken = inbox?.offers?.firstOrNull { it.isTaken }
    InboxFrame(viewModel, toasts) {
        CarePage(
            title = "Offers",
            onBack = routes.onBack,
            modifier = Modifier.testTag("inbox.page"),
            pull = rememberCarePull(ui.loading, viewModel::retry),
            footer = inboxFooter(taken, routes),
        ) {
            if (inbox == null) {
                InboxWaiting(ui, viewModel::retry)
            } else {
                InboxList(inbox, pick, routes, trades)
                if (trades?.keptFor == null) trades?.cards?.invoke()
                // After the yes (31B) what comes next stands right here.
                taken?.let { AfterYes(it, viewModel, routes) }
                ui.problem?.let { DealSaid(it, Modifier.testTag("inbox.problem")) }
                if (ui.sells) SellCard(inbox, sell)
            }
        }
    }
    InboxQuestion(ui, taken, viewModel)
}

/** The way on after a yes: the chat with whoever it was accepted from. Before it the pick has its button on its card. */
private fun inboxFooter(
    taken: InboxOfferDto?,
    routes: OfferInboxRoutes,
): (@Composable () -> Unit)? {
    val action = taken?.messages(routes)?.let { DealAction("Message ${taken.name}", it, tag = "inbox.chat") }
    return action?.let { { DealFooter(it) } }
}

/** Reading while it is looked at, and what a step said. */
@Composable
internal fun InboxFrame(
    viewModel: OfferInboxViewModel,
    /** Also says what a step about a trade said. */
    controller: ToastController = remember { ToastController() },
    content: @Composable () -> Unit,
) {
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        viewModel.unfollow()
        viewModel.follow()
    }
    DisposableEffect(Unit) { onDispose { viewModel.unfollow() } }
    val toast by viewModel.toast.collectAsStateWithLifecycle()
    LaunchedEffect(toast) {
        toast?.let {
            controller.show(it)
            viewModel.toastShown()
        }
    }
    Box(modifier = Modifier.fillMaxSize()) {
        content()
        ToastHost(controller = controller, modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = OVER_THE_BUTTONS.dp))
    }
}

@Composable
internal fun InboxWaiting(
    ui: OfferInboxUi,
    onRetry: () -> Unit,
) = when {
    ui.hidden ->
        DealCard("This isn’t here.", "It may be someone else’s listing, or it’s gone.", Modifier.testTag("inbox.hidden"))
    ui.failed -> DealCouldntLoad(onRetry, busy = ui.loading)
    else -> CareRowsPlaceholder(rows = 4)
}

/** "You accepted $365", "Three offers" */
internal val OfferInboxDto.heading: String
    get() {
        val taken = offers.firstOrNull { it.isTaken } ?: return countLine ?: "No offers yet"
        val who = if (taken.byPantopus) "I" else "You"
        return if (taken.totalCents > 0) "$who accepted ${taken.price}" else "You gave it to ${taken.name}"
    }

/** How many offers, on what, and who an agreed trade keeps it for. */
@Composable
private fun InboxHeading(
    inbox: OfferInboxDto,
    routes: OfferInboxRoutes,
    keptFor: String?,
) = DealGroup {
    // Without offers the card below says it.
    if (inbox.empty == null) DealHeading(inbox.heading, Modifier.testTag("inbox.count"))
    DealNoteAction(inbox.askingLine?.let { "$it ·" }, inbox.title, routes.onListing, Modifier.testTag("inbox.listing"))
    // By an agreed trade: none of these can be accepted until it ends.
    keptFor?.let { TradeNote(PantopusIcon.Lock, "Kept for $it.") }
}

@Composable
private fun InboxList(
    inbox: OfferInboxDto,
    pick: InboxOfferDto?,
    routes: OfferInboxRoutes,
    trades: TradeList?,
) {
    InboxHeading(inbox, routes, trades?.keptFor)
    KeptTrade(inbox, trades)
    inbox.empty?.takeIf { trades?.cards == null }?.let { DealCard(it.title, it.line, Modifier.testTag("inbox.empty")) }
    inbox.noPick?.let { DealCard(it, null, Modifier.testTag("inbox.noPick"), tone = DealTone.Warn) }
    pick?.let { offer ->
        DealGroup {
            PickedOffer(offer, inbox.recommendation?.line, routes)
            offer.talk?.let { talk -> ItemTalkLink(talk, named = false) { routes.onTalk(talk.id) } }
        }
    }
    val others = inbox.offers.filter { it.id != pick?.id }
    if (pick != null && others.isNotEmpty()) {
        // Only the one Pantopus would accept is large (80); the others are rows that open.
        DealGroup(Modifier.testTag("inbox.others")) {
            DealLabel("Others")
            DealRowsCard(rows = others.map { offer -> { OtherOffer(offer) { routes.onOffer(offer.id) } } })
            others.forEach { offer -> offer.talk?.let { talk -> ItemTalkLink(talk, named = true) { routes.onTalk(talk.id) } } }
        }
    } else {
        others.forEach { offer ->
            DealGroup {
                OfferRow(offer, stands = offer.isTaken) { routes.onOffer(offer.id) }
                offer.talk?.let { talk -> ItemTalkLink(talk, named = false) { routes.onTalk(talk.id) } }
            }
        }
    }
    if (inbox.talks.isNotEmpty()) {
        DealGroup(Modifier.testTag("inbox.talks")) {
            DealLabel("Discussions")
            inbox.talks.forEach { talk -> ItemTalkLink(talk, named = true) { routes.onTalk(talk.id) } }
        }
    }
    inbox.evidence?.line?.takeIf { inbox.askingLine != null && inbox.offers.none { offer -> offer.isTaken } }?.let {
        DealGroup(Modifier.testTag("inbox.evidence")) {
            DealLabel("Prices around here")
            DealNote(it)
        }
    }
}

/** Where one stands that isn't waiting for the seller. */
internal val InboxOfferDto.standing: String?
    get() =
        when (status) {
            InboxOfferDto.COUNTERED -> "${askedInstead ?: "You asked for another price."} Waiting for $name."
            InboxOfferDto.ACCEPTED -> if (byPantopus) "I accepted this one, as you set it up." else "You accepted this one."
            // The badge says more while something is open: a problem, a dispute, money that went back.
            InboxOfferDto.COMPLETED -> "Sold to them.".takeIf { badge == null || badge?.key in DONE }
            else -> null
        }

private val DONE = setOf("completed", "paid")

/** The one Pantopus would accept: large, and with the page's one filled button on it. Nothing is chosen for anyone. */
@Composable
private fun PickedOffer(
    offer: InboxOfferDto,
    why: String?,
    routes: OfferInboxRoutes,
) {
    val card = offer.card ?: cardFrom(offer.title, listOfNotNull(offer.line, offer.lead).joinToString(" "))
    ResultCard(
        // Its reason is the page's, which knows the other offers.
        card = card.copy(why = why ?: card.why),
        badge = offer.badge,
        modifier = Modifier.testTag("inbox.offer.${offer.id}"),
        who = { OfferPerson(offer, size = 44) },
        leaves = offer.leaves,
        lines = offer.said,
        action = DealAction("Review ${offer.price} offer", { routes.onOffer(offer.id) }, tag = "inbox.review"),
    )
}

/** What else there is to know about one before it is opened. */
private val InboxOfferDto.said: List<String>
    get() =
        listOfNotNull(
            message?.takeIf { it.isNotBlank() }?.let { "“$it”" },
            noteLine,
            CORRECTED.takeIf { outdated != null },
            standing,
        )

private const val CORRECTED = "They have to look at what you corrected first."

@Composable
private fun OtherOffer(
    offer: InboxOfferDto,
    onOpen: () -> Unit,
) {
    val card = offer.card ?: cardFrom(offer.title, listOfNotNull(offer.line, offer.lead).joinToString(" "))
    ResultRow(
        card = card,
        lines = listOfNotNull(offer.name, offer.leaves, card.difference, card.whenLine, card.completeLine) + offer.said,
        onOpen = onOpen,
        modifier = Modifier.testTag("inbox.offer.${offer.id}"),
        badge = offer.badge,
    ) { DealFace(offer.buyer?.initials.orEmpty(), offer.buyer?.avatarUrl, size = 56) }
}

/** One offer in the list, while none is recommended, or after a yes. */
@Composable
private fun OfferRow(
    offer: InboxOfferDto,
    /** The one that was accepted: it has a frame. */
    stands: Boolean,
    onOpen: () -> Unit,
) = Column(
    modifier =
        Modifier
            .fillMaxWidth()
            .clip(CARD)
            .background(PantopusColors.appSurface)
            .border(if (stands) 2.dp else 1.dp, if (stands) PantopusColors.primary600 else PantopusColors.appBorder, CARD)
            .clickable(role = Role.Button, onClick = onOpen)
            .semantics(mergeDescendants = true) {}
            .padding(horizontal = 14.dp, vertical = 12.dp)
            .testTag("inbox.offer.${offer.id}"),
    verticalArrangement = Arrangement.spacedBy(5.dp),
) {
    OfferPerson(offer, size = 44)
    val card = offer.card ?: cardFrom(offer.title, listOfNotNull(offer.line, offer.lead).joinToString(" "))
    BigPrice(card.price, card.priceNote)
    offer.leaves?.let { Said(it, PantopusColors.primary700) }
    BelowAsking(card.difference)
    DealBadge(offer.badge)
    listOfNotNull(card.whenLine, card.completeLine).filter { it.isNotBlank() }.forEach { Quiet(it) }
    offer.message?.takeIf { it.isNotBlank() }?.let { Quiet("“$it”", maxLines = 1) }
    offer.noteLine?.let { Said(it, PantopusColors.warning) }
    if (offer.outdated != null) Said(CORRECTED, PantopusColors.warning)
    offer.standing?.let { Said(it, PantopusColors.appTextStrong) }
}

@Composable
internal fun OfferPerson(
    offer: InboxOfferDto,
    size: Int,
) = Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
    DealFace(offer.buyer?.initials.orEmpty(), offer.buyer?.avatarUrl, size = size)
    Text(
        offer.buyer?.name ?: offer.whoLine ?: "Someone",
        fontSize = 16.sp,
        lineHeight = 21.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.appText,
    )
}

@Composable
private fun Quiet(
    text: String,
    maxLines: Int = Int.MAX_VALUE,
) = Text(
    text,
    fontSize = 14.sp,
    lineHeight = 20.sp,
    color = PantopusColors.appTextSecondary,
    maxLines = maxLines,
    overflow = TextOverflow.Ellipsis,
)

@Composable
private fun Said(
    text: String,
    color: androidx.compose.ui.graphics.Color,
) = Text(text, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, color = color)

private val CARD = RoundedCornerShape(14.dp)

@Composable
private fun KeptTrade(
    inbox: OfferInboxDto,
    trades: TradeList?,
) {
    if (trades?.keptFor == null) return
    trades.cards?.invoke()
    if (trades.count == 1 && inbox.offers.isNotEmpty() && inbox.offers.all { it.isWaiting }) {
        DealLabel("Still waiting for your answer")
    }
}
