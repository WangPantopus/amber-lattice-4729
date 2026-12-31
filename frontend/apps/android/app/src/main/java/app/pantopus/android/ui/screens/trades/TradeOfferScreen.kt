@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.trades

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.listing_offers.ListingOfferUserDto
import app.pantopus.android.data.api.models.trades.TradeDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.screens.contentdetail.GigDetailViewModel.Projection.initialsFromName
import app.pantopus.android.ui.screens.deals.DealFace
import app.pantopus.android.ui.screens.listing_offers.ListingOffersViewModel
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing

/*
 * "Look at it": one trade offered for my item, as much as there is to see, and the two answers.
 */

/** Where the trade offer screen leads. */
class TradeOfferRoutes(
    val onBack: () -> Unit,
    val onProfile: (ListingOfferUserDto) -> Unit,
    /** "Ask a question": a chat with them, about the item. */
    val onMessage: (TradeDto) -> Unit,
    val onOpenItem: (listingId: String) -> Unit,
)

@Composable
fun TradeOfferScreen(
    listingId: String,
    tradeId: String,
    routes: TradeOfferRoutes,
    viewModel: ListingTradesViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    var question by remember { mutableStateOf<TradeQuestion?>(null) }
    LaunchedEffect(listingId) { viewModel.load(listingId) }
    val trade = ui.trades.firstOrNull { it.id == tradeId }
    val toasts = remember { ToastController() }
    LaunchedEffect(ui.said) {
        val said = ui.said ?: return@LaunchedEffect
        if (ui.refused) {
            // Nothing was done: the page stays, says why, and shows the trade as it was read again.
            toasts.error(said)
            viewModel.saidShown()
        } else {
            // Answered: the page this came from shows what became of it.
            routes.onBack()
        }
    }

    Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).statusBarsPadding().testTag("trade.whole")) {
        Box(modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp), contentAlignment = Alignment.Center) {
            CareTextAction("Back", routes.onBack, Modifier.align(Alignment.CenterStart).padding(start = Spacing.s3))
            Text(
                "Trade offer",
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                modifier = Modifier.semantics { heading() },
            )
        }
        Box(modifier = Modifier.weight(1f)) {
            Column(
                modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Spacing.s5),
                verticalArrangement = Arrangement.spacedBy(Spacing.s4),
            ) {
                when {
                    trade != null -> OfferBody(trade, routes)
                    !ui.loaded -> repeat(LOADING_ROWS) { Shimmer(width = 340.dp, height = 96.dp, cornerRadius = 16.dp) }
                    else -> {
                        Text("We couldn’t load this trade.", fontSize = 16.sp, color = PantopusColors.appText)
                        CareButton("Try again", { viewModel.load(listingId) }, Modifier.fillMaxWidth(), kind = CareButtonKind.Outlined)
                    }
                }
            }
            ToastHost(controller = toasts)
        }
        if (trade != null && trade.status == TradeStatus.PROPOSED) {
            Answers(trade, busy = ui.busyId == trade.id, onAsk = { question = TradeQuestion.Decline(trade) }, viewModel = viewModel)
        }
    }
    question?.let { TradeQuestionSheet(it, viewModel) { question = null } }
}

@Composable
private fun OfferBody(
    trade: TradeDto,
    routes: TradeOfferRoutes,
) {
    PersonRow(trade, routes)
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(16.dp))
                .padding(Spacing.s4),
    ) {
        TradeSides(trade, onOpenThing = { thing -> routes.onOpenItem(thing.id) })
    }
    trade.message?.takeIf { it.isNotBlank() }?.let {
        Text(
            "“$it”",
            fontSize = 16.sp,
            lineHeight = 23.sp,
            color = PantopusColors.appText,
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(PantopusColors.appSurfaceSunken)
                    .padding(Spacing.s4),
        )
    }
    if (trade.status == TradeStatus.PROPOSED) {
        if (trade.otherPerson != null) {
            CareButton(
                "Ask ${trade.first} a question",
                { routes.onMessage(trade) },
                Modifier.fillMaxWidth().testTag("trade.ask"),
                kind = CareButtonKind.Outlined,
                icon = PantopusIcon.Send,
            )
        }
        if (trade.may("accept")) IfYouAccept() else CannotAccept(trade)
    } else {
        TradeNote(PantopusIcon.Info, trade.whatBecame())
    }
}

/** An offer that was answered or ended meanwhile, in the website's words. */
private fun TradeDto.whatBecame(): String =
    when {
        status == TradeStatus.ACCEPTED -> "You two have a trade. Everything here is off sale and kept."
        status == TradeStatus.DECLINED -> "This trade was declined."
        status == TradeStatus.COMPLETED -> "This trade is finished."
        ended == "taken_back" -> "$first took this offer back."
        ended == "no_answer" -> "This offer ended after 7 days without an answer."
        else -> "This trade was called off."
    }

/** Who offers it: their face and name, and the way to their profile. */
@Composable
private fun PersonRow(
    trade: TradeDto,
    routes: TradeOfferRoutes,
) {
    trade.otherPerson?.let { person ->
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .clickable(role = Role.Button) { routes.onProfile(person) }
                    .padding(vertical = Spacing.s2)
                    .testTag("trade.profile"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            DealFace(initialsFromName(trade.name), person.profilePictureUrl ?: person.avatarUrl, size = 52)
            Column(modifier = Modifier.weight(1f)) {
                Text(trade.name, fontSize = 17.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
                Text(
                    listOfNotNull(ListingOffersViewModel.postedAgo(trade.createdAt), "See their profile").joinToString(" · "),
                    fontSize = 14.sp,
                    color = PantopusColors.appTextSecondary,
                )
            }
            PantopusIconImage(PantopusIcon.ChevronRight, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextSecondary)
        }
    }
}

@Composable
private fun IfYouAccept() {
    PartHeading("If you accept")
    TradeNote(PantopusIcon.Lock, "Everything in this trade comes off sale and is kept for it.")
    TradeNote(PantopusIcon.MessageCircle, "You two agree in a message where and when to meet.")
    TradeNote(PantopusIcon.Undo2, "Either of you can still call it off.")
    TradeNote(PantopusIcon.Info, "Look everything over before you swap. Pantopus doesn’t check it and can’t get it back for you.")
}

@Composable
private fun CannotAccept(trade: TradeDto) {
    val stays = if (trade.side == OWNER && trade.target.available) " Your ${trade.target.name} is still on sale." else ""
    TradeWarning(title = "This can’t be accepted any more", line = "Something in this trade isn’t available now.$stays")
}

@Composable
private fun PartHeading(words: String) =
    Text(
        words,
        fontSize = 17.sp,
        fontWeight = FontWeight.Bold,
        color = PantopusColors.appText,
        modifier = Modifier.semantics { heading() },
    )

/** "Decline" and "Accept trade". The server says which of them there are. */
@Composable
private fun Answers(
    trade: TradeDto,
    busy: Boolean,
    onAsk: () -> Unit,
    viewModel: ListingTradesViewModel,
) = Row(
    modifier =
        Modifier
            .fillMaxWidth()
            .background(PantopusColors.appSurface)
            .navigationBarsPadding()
            .padding(horizontal = Spacing.s5, vertical = Spacing.s3)
            // Both answers are as tall as the taller one, at the largest text too.
            .height(IntrinsicSize.Min),
    horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
) {
    if (trade.may("decline")) {
        CareButton(
            "Decline",
            onAsk,
            Modifier.weight(1f).fillMaxHeight().testTag("trade.decline"),
            kind = CareButtonKind.Outlined,
            enabled = !busy,
        )
    }
    if (trade.status == TradeStatus.PROPOSED) {
        CareButton(
            "Accept trade",
            { viewModel.accept(trade) },
            Modifier.weight(1f).fillMaxHeight().testTag("trade.accept"),
            kind = CareButtonKind.Filled,
            enabled = trade.may("accept"),
            busy = busy,
        )
    }
}

private const val LOADING_ROWS = 3
