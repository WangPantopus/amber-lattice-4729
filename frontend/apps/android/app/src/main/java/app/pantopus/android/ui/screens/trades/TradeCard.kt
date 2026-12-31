@file:Suppress("PackageNaming", "MatchingDeclarationName", "TooManyFunctions")

package app.pantopus.android.ui.screens.trades

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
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
import app.pantopus.android.data.api.models.trades.TradeDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/*
 * On an item's page: where the reader's trade about it stands. A button is drawn only when the server says so (`can`).
 */

/** What the card's buttons do; the ones that ask first are answered by a sheet of their own. */
@Suppress("LongParameterList")
internal class TradeCardActions(
    val onLook: (TradeDto) -> Unit,
    val onTakeBack: (TradeDto) -> Unit,
    val onCallOff: (TradeDto) -> Unit,
    val onConfirmSwapped: (TradeDto) -> Unit,
    val onNotYet: (TradeDto) -> Unit,
    val onTakeBackSwapped: (TradeDto) -> Unit,
    val onOtherOffers: () -> Unit,
    val onReview: (TradeDto) -> Unit,
    /** Opens one of the things named in the card. */
    val onOpenItem: (listingId: String) -> Unit,
    /** "Put it back on sale", which asks first. */
    val onPutBack: (TradeDto) -> Unit,
)

/** The item's page the card stands on. */
internal class TradeCardPage(
    val itemId: String,
    /** The item is the reader's own and sold. */
    val mineAndSold: Boolean,
)

@Composable
internal fun TradeCard(
    trade: TradeDto,
    /** The answer to this trade is on its way: its buttons wait. */
    busy: Boolean,
    actions: TradeCardActions,
    page: TradeCardPage,
) {
    when (trade.status) {
        TradeStatus.PROPOSED -> if (trade.side == OWNER) OfferedToMe(trade, actions) else OfferedByMe(trade, busy, actions)
        TradeStatus.ACCEPTED -> Accepted(trade, busy, actions)
        TradeStatus.COMPLETED -> Done(trade, actions, page)
        TradeStatus.DECLINED -> Declined(trade)
        else -> Ended(trade)
    }
}

// MARK: - The states

@Composable
private fun OfferedToMe(
    trade: TradeDto,
    actions: TradeCardActions,
) = TradeBox(
    title = "${trade.first} offers a trade",
    line = "${trade.offeredWords()} for your ${trade.target.name}",
    icon = PantopusIcon.ArrowRightLeft,
    tone = TradeTone.Asked,
) {
    CareButton("Look at it", { actions.onLook(trade) }, Modifier.fillMaxWidth().testTag("trade.look"), kind = CareButtonKind.Filled)
}

@Composable
private fun OfferedByMe(
    trade: TradeDto,
    busy: Boolean,
    actions: TradeCardActions,
) {
    val lost = !trade.target.available
    val short = !lost && trade.offeredListings.any { !it.available }
    val back: @Composable () -> Unit = {
        if (trade.may("take_back")) {
            CareButton(
                "Take the offer back",
                { actions.onTakeBack(trade) },
                Modifier.fillMaxWidth().testTag("trade.takeBack"),
                kind = CareButtonKind.Outlined,
                busy = busy,
            )
        }
    }
    val given = trade.stillMine()
    when {
        lost ->
            TradeBox(
                title =
                    trade.target.theName.capitalFirst() +
                        if (trade.target.status == "sold") " is sold" else " isn’t on sale now",
                line =
                    "${trade.first} can’t accept your offer now. If ${trade.target.theName} comes back on sale, they could." +
                        given.onSaleStill(),
                icon = PantopusIcon.AlertCircle,
                tone = TradeTone.Warn,
            ) { back() }
        short ->
            TradeBox(
                title = "Something you offered isn’t on sale",
                line = "${trade.first} can’t accept this offer now.",
                icon = PantopusIcon.AlertCircle,
                tone = TradeTone.Warn,
            ) {
                TradeSides(trade)
                back()
            }
        else ->
            TradeBox(
                title = "You offered a trade",
                line = "Waiting for ${trade.first} · ${tradeDay(trade.createdAt)}",
                icon = PantopusIcon.ArrowRightLeft,
            ) {
                TradeSides(trade)
                back()
            }
    }
}

@Composable
private fun Accepted(
    trade: TradeDto,
    busy: Boolean,
    actions: TradeCardActions,
) {
    val swap = trade.swap
    when {
        !trade.may("say_swapped") && !trade.may("take_back_swapped") -> CannotFinish(trade, busy, actions)
        swap?.saidByThem == true && !swap.saidByMe -> AskedMe(trade, busy, actions)
        swap?.saidByMe == true -> ISaidSo(trade, busy, actions)
        else -> Agreed(trade, busy, actions)
    }
}

@Composable
private fun Agreed(
    trade: TradeDto,
    busy: Boolean,
    actions: TradeCardActions,
) = TradeBox(
    title = if (trade.side == PROPOSER) "${trade.first} said yes to your trade" else "You and ${trade.first} have a trade",
    line = "Everything here is off sale and kept.",
    icon = PantopusIcon.ArrowRightLeft,
    tone = TradeTone.Good,
) {
    TradeSides(trade)
    TradeRule()
    TradeNote(PantopusIcon.MessageCircle, "Next: agree in a message where and when to meet. A public place is a good idea.")
    if (trade.side == OWNER) {
        TradeRule()
        OtherOffersRow(actions.onOtherOffers)
    }
    TradeRule()
    CallOffText(trade, busy, actions)
}

@Composable
private fun AskedMe(
    trade: TradeDto,
    busy: Boolean,
    actions: TradeCardActions,
) = TradeBox(
    title = "Did you two swap?",
    line = "${trade.first} says you did · ${tradeDay(trade.swap?.saidAt)}",
    icon = PantopusIcon.ArrowRightLeft,
    tone = TradeTone.Asked,
) {
    TradeSides(trade)
    TradeRule()
    Text(
        "Yes finishes the trade. Everything in it is marked sold, and it can’t be opened again.",
        fontSize = 14.sp,
        lineHeight = 19.sp,
        color = PantopusColors.appTextSecondary,
    )
    trade.swap?.endsAt?.let {
        TradeNote(
            PantopusIcon.Clock,
            "Without an answer by ${tradeDay(it)}, it counts as swapped, and everything in it is marked sold.",
        )
    }
    CareButton(
        "Yes, we’ve swapped",
        { actions.onConfirmSwapped(trade) },
        Modifier.fillMaxWidth().testTag("trade.swap.yes"),
        kind = CareButtonKind.Filled,
        busy = busy,
    )
    if (trade.may("say_not_yet")) {
        CareButton(
            "Not yet",
            { actions.onNotYet(trade) },
            Modifier.fillMaxWidth().testTag("trade.swap.notYet"),
            kind = CareButtonKind.Outlined,
            enabled = !busy,
        )
    }
    CallOffText(trade, busy, actions)
}

@Composable
private fun ISaidSo(
    trade: TradeDto,
    busy: Boolean,
    actions: TradeCardActions,
) = TradeBox(
    title = "You said that you swapped",
    line = "Waiting for ${trade.first} to say so too · ${tradeDay(trade.swap?.saidAt)}",
    icon = PantopusIcon.Clock,
) {
    TradeSides(trade)
    TradeRule()
    TradeNote(PantopusIcon.Lock, "Everything here stays off sale and kept until then.")
    trade.swap?.endsAt?.let {
        TradeNote(
            PantopusIcon.Clock,
            "Without an answer by ${tradeDay(it)}, it counts as swapped, and everything in it is marked sold.",
        )
    }
    if (trade.may("take_back_swapped")) {
        CareButton(
            "Take it back",
            { actions.onTakeBackSwapped(trade) },
            Modifier.fillMaxWidth().testTag("trade.swap.takeBack"),
            kind = CareButtonKind.Outlined,
            busy = busy,
        )
    }
    CallOffText(trade, busy, actions)
}

/** Something isn't kept for the two any more, or one of them has blocked the other: it can only be called off. */
@Composable
private fun CannotFinish(
    trade: TradeDto,
    busy: Boolean,
    actions: TradeCardActions,
) = TradeBox(
    title = "This trade can’t be finished",
    line =
        if (trade.isKept()) {
            "This action isn’t available for this listing. You can still call the trade off."
        } else {
            "Something in it isn’t kept for you two any more. You can call the trade off."
        },
    icon = PantopusIcon.AlertCircle,
    tone = TradeTone.Warn,
) {
    if (trade.may("call_off")) {
        CareButton(
            "Call off the trade",
            { actions.onCallOff(trade) },
            Modifier.fillMaxWidth().testTag("trade.callOff"),
            kind = CareButtonKind.Destructive,
            busy = busy,
        )
    }
}

@Composable
private fun Done(
    trade: TradeDto,
    actions: TradeCardActions,
    page: TradeCardPage,
) {
    if (trade.endedAlone()) {
        EndedAlone(trade, actions, page)
        return
    }
    TradeBox(
        title = "This trade is done",
        line = "You both said so · ${tradeDay(trade.completedAt)}",
        icon = PantopusIcon.CheckCheck,
        tone = TradeTone.Good,
    ) {
        TradeSides(trade, give = "You gave", get = "You got")
        if (trade.reviewedByMe) {
            TradeRule()
            TradeNote(PantopusIcon.Check, "Your review of ${trade.first} is in.")
        } else if (trade.may("review")) {
            CareButton(
                "Leave a review of ${trade.first}",
                { actions.onReview(trade) },
                Modifier.fillMaxWidth().testTag("trade.review"),
                kind = CareButtonKind.Filled,
            )
        }
    }
}

/** Only one of the two said it, and 7 days passed: it counts as swapped, and nobody reviews anybody. */
@Composable
private fun EndedAlone(
    trade: TradeDto,
    actions: TradeCardActions,
    page: TradeCardPage,
) {
    val said = trade.swap?.saidByMe == true
    val who = if (said) "${trade.first} didn’t answer within 7 days" else "You didn’t answer ${trade.first} within 7 days"
    TradeBox(title = "This counts as swapped", line = "$who · ${tradeDay(trade.completedAt)}", icon = PantopusIcon.ArrowRightLeft) {
        // A thing I gave opens its own page: there it can go back on sale.
        TradeSides(trade, give = "You gave", get = "You got", onOpenGiven = { actions.onOpenItem(it.id) }, here = page.itemId)
        TradeRule()
        TradeNote(PantopusIcon.Star, "There are no reviews, because only ${if (said) "you" else trade.first} said that you swapped.")
        val mine = trade.iGive().firstOrNull { it.id == page.itemId }
        if (page.mineAndSold && mine != null) {
            Text(
                "Didn’t swap after all? Then you can sell your ${mine.name} again.",
                fontSize = 14.sp,
                lineHeight = 19.sp,
                color = PantopusColors.appTextSecondary,
            )
            CareButton(
                "Put it back on sale",
                { actions.onPutBack(trade) },
                Modifier.fillMaxWidth().testTag("trade.putBack"),
                kind = CareButtonKind.Outlined,
            )
        }
    }
}

@Composable
private fun Declined(trade: TradeDto) =
    TradeBox(
        title = "${trade.first} said no to this trade",
        line = "${trade.stillMine().onSaleStill().trim()} You can offer something else, or money.".trim(),
        icon = PantopusIcon.X,
    )

/** An offer that ran out, or a trade that was called off or ended because something was sold. */
@Composable
private fun Ended(trade: TradeDto) {
    val given = trade.stillMine()
    when {
        trade.ended == "no_answer" ->
            TradeBox(
                title = "Your trade offer ended",
                line = "${trade.first} didn’t answer within 7 days.${given.onSaleStill()}",
                icon = PantopusIcon.Clock,
            )
        trade.isSoldMeanwhile() ->
            TradeBox(
                title = "This trade has ended",
                line =
                    "${trade.first} marked ${trade.target.theName} as sold." +
                        if (given.isEmpty()) "" else " If you did swap, mark your ${listed(given)} as sold too.",
                icon = PantopusIcon.Undo2,
            )
        else -> TradeBox("This trade was called off", calledOffLine(trade), icon = PantopusIcon.Undo2)
    }
}

private fun calledOffLine(trade: TradeDto): String? {
    if (!trade.everything().all { it.available }) return null
    val theirs = trade.iGet().map { it.theName }
    val mine = trade.iGive().map { it.name }
    return "Your ${listed(mine)} ${isAre(mine)} on sale again, and so ${isAre(theirs)} ${listed(theirs)}."
}

/** What the proposer put in that can still be said to be theirs to sell. */
private fun TradeDto.stillMine(): List<String> = offeredListings.filter { it.available && it.title != null }.map { it.name }

private fun List<String>.onSaleStill(): String = if (isEmpty()) "" else " Your ${listed(this)} ${isAre(this)} still on sale."

private fun isAre(things: List<String>): String = if (things.size > 1) "are" else "is"

// MARK: - The card

private enum class TradeTone { Plain, Good, Asked, Warn }

/** The amber card: what can't happen, and why. */
@Composable
internal fun TradeWarning(
    title: String,
    line: String,
) = TradeBox(title = title, line = line, icon = PantopusIcon.AlertCircle, tone = TradeTone.Warn)

@Composable
private fun TradeBox(
    title: String,
    line: String? = null,
    icon: PantopusIcon? = null,
    tone: TradeTone = TradeTone.Plain,
    content: @Composable ColumnScope.() -> Unit = {},
) {
    val edge =
        when (tone) {
            TradeTone.Asked -> PantopusColors.primary600
            TradeTone.Warn -> PantopusColors.warmAmberBorder
            else -> PantopusColors.appBorder
        }
    val fill = if (tone == TradeTone.Warn) PantopusColors.warningBg else PantopusColors.appSurface
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(CARD_SHAPE)
                .background(fill)
                .border(if (tone == TradeTone.Asked) 1.5.dp else 1.dp, edge, CARD_SHAPE)
                .padding(Spacing.s4)
                .testTag("trade.card"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            icon?.let { TradeBadge(it, tone) }
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    title,
                    fontSize = 17.sp,
                    lineHeight = 22.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appText,
                    modifier = Modifier.semantics { heading() },
                )
                if (!line.isNullOrBlank()) {
                    Text(line, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary)
                }
            }
        }
        content()
    }
}

@Composable
private fun TradeBadge(
    icon: PantopusIcon,
    tone: TradeTone,
) {
    val (back, ink) =
        when (tone) {
            TradeTone.Good -> PantopusColors.successBg to PantopusColors.success
            TradeTone.Warn -> PantopusColors.warningBg to PantopusColors.warning
            else -> PantopusColors.primary50 to PantopusColors.primary700
        }
    Box(modifier = Modifier.size(44.dp).clip(CircleShape).background(back), contentAlignment = Alignment.Center) {
        PantopusIconImage(icon, contentDescription = null, size = 22.dp, tint = ink)
    }
}

/** A quiet line with a small sign before it. */
@Composable
internal fun TradeNote(
    icon: PantopusIcon,
    words: String,
) = Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
    PantopusIconImage(icon, contentDescription = null, size = 17.dp, tint = PantopusColors.appTextSecondary)
    Text(words, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary, modifier = Modifier.weight(1f))
}

@Composable
private fun TradeRule() = Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))

@Composable
private fun OtherOffersRow(onClick: () -> Unit) =
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .clickable(role = Role.Button, onClick = onClick)
                .heightIn(min = 48.dp)
                .testTag("trade.otherOffers"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            "Other offers",
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
            modifier = Modifier.weight(1f),
        )
        PantopusIconImage(PantopusIcon.ChevronRight, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextSecondary)
    }

/** "Call off the trade": red words, so it never looks like the thing to press. */
@Composable
private fun CallOffText(
    trade: TradeDto,
    busy: Boolean,
    actions: TradeCardActions,
) {
    if (!trade.may("call_off")) return
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .clickable(enabled = !busy, role = Role.Button) { actions.onCallOff(trade) }
                .heightIn(min = 48.dp)
                .testTag("trade.callOff"),
        contentAlignment = Alignment.Center,
    ) {
        Text("Call off the trade", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.error)
    }
}

private val CARD_SHAPE = RoundedCornerShape(16.dp)
