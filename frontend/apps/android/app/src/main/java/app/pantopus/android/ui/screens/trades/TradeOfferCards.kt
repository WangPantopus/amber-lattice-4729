@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.trades

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.trades.TradeDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.screens.contentdetail.GigDetailViewModel.Projection.initialsFromName
import app.pantopus.android.ui.screens.deals.DealFace
import app.pantopus.android.ui.screens.listing_offers.ListingOffersViewModel
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/*
 * The trades about one of my items, on its offers list: the one it is kept for first, then what waits for my answer.
 * Money offers stay as they are above them.
 */

/** Where the cards on an offers list lead. */
class TradeListRoutes(
    /** "Look at it". */
    val onLook: (tradeId: String) -> Unit,
    /** "See this trade": the item's own page, where the trade stands. */
    val onSeeItem: () -> Unit,
)

/** The trades about one item, for its offers list. */
internal class TradeList(
    /** How many are offered for it. */
    val count: Int,
    /** Who an agreed trade keeps it for, whether they asked for it or get it for something of theirs. */
    val keptFor: String?,
    /** The cards of those offered for it; null when there are none. */
    val cards: (@Composable () -> Unit)?,
)

/** What an offers list draws for trades. */
@Composable
internal fun rememberTradeList(
    listingId: String,
    routes: TradeListRoutes,
    viewModel: ListingTradesViewModel = hiltViewModel(),
    onSaid: (String) -> Unit,
): TradeList {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    var question by remember { mutableStateOf<TradeQuestion?>(null) }
    LaunchedEffect(listingId) { viewModel.load(listingId) }
    LaunchedEffect(ui.said) {
        ui.said?.let {
            onSaid(it)
            viewModel.saidShown()
        }
    }
    question?.let { TradeQuestionSheet(it, viewModel) { question = null } }
    val mine = ui.trades.filter { it.side == OWNER && it.target.id == listingId }
    val kept = mine.firstOrNull { it.status == TradeStatus.ACCEPTED }
    val waiting = mine.filter { it.status == TradeStatus.PROPOSED }
    // Mine may also be what I give in a trade I offered: it is kept just the same.
    val keptFor = ui.trades.firstOrNull { it.status == TradeStatus.ACCEPTED }?.first
    if (kept == null && waiting.isEmpty()) return TradeList(0, keptFor, null)
    return TradeList(waiting.size + if (kept == null) 0 else 1, keptFor) {
        Column(
            modifier = Modifier.fillMaxWidth().testTag("trade.list"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            kept?.let {
                Heading("Kept for")
                Kept(it, routes.onSeeItem)
            }
            if (kept != null && waiting.isNotEmpty()) Heading("Still waiting for your answer")
            waiting.forEach { trade ->
                Waiting(
                    trade = trade,
                    keptFor = kept?.first,
                    busy = ui.busyId == trade.id,
                    onDecline = { question = TradeQuestion.Decline(trade) },
                    onLook = { routes.onLook(trade.id) },
                )
            }
        }
    }
}

@Composable
private fun Heading(words: String) =
    Text(
        words,
        fontSize = 15.sp,
        fontWeight = FontWeight.Bold,
        color = PantopusColors.appText,
        modifier = Modifier.semantics { heading() },
    )

@Composable
private fun Kept(
    trade: TradeDto,
    onSee: () -> Unit,
) = OfferCard(trade, "Accepted ${tradeDay(trade.respondedAt)}", highlighted = true) {
    CareButton("See this trade", onSee, Modifier.fillMaxWidth().testTag("trade.see"), kind = CareButtonKind.Outlined)
}

@Composable
private fun Waiting(
    trade: TradeDto,
    /** Who the item is kept for already, if it is. */
    keptFor: String?,
    busy: Boolean,
    onDecline: () -> Unit,
    onLook: () -> Unit,
) = OfferCard(trade, ListingOffersViewModel.postedAgo(trade.createdAt).orEmpty()) {
    trade.message?.takeIf { it.isNotBlank() }?.let {
        Text(
            "“$it”",
            fontSize = 14.sp,
            lineHeight = 20.sp,
            color = PantopusColors.appText,
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(PantopusColors.appSurfaceSunken)
                    .padding(Spacing.s3),
        )
    }
    if (keptFor != null) {
        TradeNote(PantopusIcon.Lock, "You can’t accept this while ${trade.target.theName} is kept for $keptFor.")
    }
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        if (trade.may("decline")) {
            CareButton(
                "Decline",
                onDecline,
                Modifier.weight(1f).testTag("trade.rowDecline"),
                kind = CareButtonKind.Outlined,
                enabled = !busy,
            )
        }
        if (keptFor == null) {
            CareButton("Look at it", onLook, Modifier.weight(1f).testTag("trade.look"), kind = CareButtonKind.Filled)
        }
    }
}

@Composable
private fun OfferCard(
    trade: TradeDto,
    line: String,
    highlighted: Boolean = false,
    content: @Composable () -> Unit,
) = Column(
    modifier =
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(PantopusColors.appSurface)
            .border(
                if (highlighted) 1.5.dp else 1.dp,
                if (highlighted) PantopusColors.primary600 else PantopusColors.appBorder,
                RoundedCornerShape(16.dp),
            ).padding(Spacing.s4)
            .testTag("trade.row"),
    verticalArrangement = Arrangement.spacedBy(Spacing.s3),
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        DealFace(initialsFromName(trade.name), trade.otherPerson?.profilePictureUrl ?: trade.otherPerson?.avatarUrl, size = 48)
        Column(modifier = Modifier.weight(1f)) {
            Text(trade.name, fontSize = 16.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
            Text(line, fontSize = 13.sp, color = PantopusColors.appTextSecondary)
        }
        TradePill()
    }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        trade.offeredListings.take(MOST_PHOTOS).forEach { TradePicture(it.mediaUrl) }
        if (trade.cashSupplement > 0) {
            Text(
                "+ ${tradeMoney(trade.cashSupplement)}",
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.success,
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(PantopusColors.successBg)
                        .padding(horizontal = Spacing.s3, vertical = Spacing.s2),
            )
        }
        PantopusIconImage(PantopusIcon.ArrowRightLeft, contentDescription = "for", size = 20.dp, tint = PantopusColors.appText)
        TradePicture(trade.target.mediaUrl)
    }
    Text(
        buildAnnotatedString {
            withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(trade.offeredWords()) }
            append(" for your ${trade.target.name}")
        },
        fontSize = 14.sp,
        lineHeight = 20.sp,
        color = PantopusColors.appText,
    )
    content()
}

@Composable
private fun TradePill() =
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.primary50)
                .padding(horizontal = Spacing.s3, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        PantopusIconImage(PantopusIcon.ArrowRightLeft, contentDescription = null, size = 14.dp, tint = PantopusColors.primary700)
        Text("Trade", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.primary700)
    }

private const val MOST_PHOTOS = 3
