@file:Suppress("MagicNumber", "LongMethod", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteCardDto
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.StatusChip
import app.pantopus.android.ui.components.StatusChipVariant
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** What a quote card's buttons do (Wave C). Each opens something or asks the server; none changes the card by itself. */
@Immutable
data class ChatQuoteCardActions(
    /** Quotes with something going through. */
    val busy: Set<String> = emptySet(),
    /** The card itself: every line, the note, the deposit and the same buttons. */
    val onOpen: (BusinessQuoteCardDto) -> Unit = {},
    val onAccept: (BusinessQuoteCardDto) -> Unit = {},
    val onDecline: (BusinessQuoteCardDto) -> Unit = {},
    val onRevise: (BusinessQuoteCardDto) -> Unit = {},
    val onWithdraw: (BusinessQuoteCardDto) -> Unit = {},
    val onBill: (BusinessQuoteCardDto) -> Unit = {},
    val onDone: (BusinessQuoteCardDto) -> Unit = {},
    val onCalendar: (BusinessQuoteCardDto) -> Unit = {},
    /** The business books the job's visit (Wave C follow-up 1). */
    val onBookVisit: (BusinessQuoteCardDto) -> Unit = {},
    /** The customer calls off a job whose visit was unscheduled. */
    val onCancelJob: (BusinessQuoteCardDto) -> Unit = {},
    /** "See the new quote": the message that took this one's place. */
    val onSeeNew: (messageId: String) -> Unit = {},
)

internal val BusinessQuoteCardDto.viewerIsBusiness: Boolean get() = viewerRole == "business"

/** Withdrawing an accepted quote calls the job off. */
internal val BusinessQuoteCardDto.cancelsTheJob: Boolean get() = state == "accepted"

/** "Quote from Marlow & Co." to the customer, "Quote for Priya" to the business. */
internal fun BusinessQuoteCardDto.headline(): String =
    if (viewerIsBusiness) {
        customer?.name?.takeIf { it.isNotBlank() }?.let { "Quote for $it" } ?: "Quote for your customer"
    } else {
        business?.name?.takeIf { it.isNotBlank() }?.let { "Quote from $it" } ?: "Quote"
    }

/** The pill's colour; its words are the server's. A state this app doesn't know is neutral. */
internal fun BusinessQuoteCardDto.chipVariant(): StatusChipVariant =
    when (state) {
        "sent" -> if (viewerIsBusiness) StatusChipVariant.Neutral else StatusChipVariant.Warning
        "accepted", "done" -> StatusChipVariant.Success
        else -> StatusChipVariant.Neutral
    }

/** The quote's price is the one to go by. A replaced, declined, withdrawn or expired one is drawn quietly. */
internal val BusinessQuoteCardDto.standing: Boolean get() = state !in setOf("declined", "expired", "withdrawn", "replaced")

@Composable
internal fun ChatQuoteCardRow(
    card: BusinessQuoteCardDto,
    actions: ChatQuoteCardActions,
    /** Drawn inside the card, under everything else ("How was it?"). */
    footer: (@Composable () -> Unit)? = null,
) {
    Box(
        modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s1),
        contentAlignment = if (card.viewerIsBusiness) Alignment.CenterEnd else Alignment.CenterStart,
    ) {
        Column(
            modifier =
                Modifier
                    .widthIn(max = 300.dp)
                    .fillMaxWidth(0.82f)
                    .clip(RoundedCornerShape(Radii.xl))
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                    .testTag("chatQuoteCard"),
        ) {
            Column(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clickable(role = Role.Button, onClickLabel = "See the full quote") { actions.onOpen(card) }
                        .testTag("chatQuoteCard.open")
                        .padding(Spacing.s4),
                verticalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                QuoteHeading(card)
                QuoteTitle(card)
                QuotePrice(card, tagPrefix = "chatQuoteCard")
                if (card.standing) {
                    QuoteWhen(card)
                    card.detailText?.takeIf { it.isNotBlank() }?.let {
                        Text(text = it, fontSize = 13.sp, color = PantopusColors.appTextSecondary)
                    }
                    card.visitText?.takeIf { it.isNotBlank() }?.let {
                        Text(
                            text = it,
                            fontSize = 13.sp,
                            color = PantopusColors.appText,
                            modifier = Modifier.testTag("chatQuoteCard.visit"),
                        )
                    }
                }
            }
            QuoteButtons(
                card = card,
                actions = actions,
                tagPrefix = "chatQuoteCard",
                modifier = Modifier.padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s4),
            )
            footer?.invoke()
        }
    }
}

@Composable
internal fun QuoteHeading(card: BusinessQuoteCardDto) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.size(28.dp).clip(RoundedCornerShape(Radii.md)).background(PantopusColors.businessBg),
        ) {
            PantopusIconImage(icon = PantopusIcon.FileText, contentDescription = null, size = 16.dp, tint = PantopusColors.business)
        }
        Text(
            text = card.headline(),
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appTextSecondary,
            maxLines = 2,
            modifier = Modifier.weight(1f),
        )
    }
}

@Composable
private fun QuoteTitle(card: BusinessQuoteCardDto) {
    val title = card.title?.takeIf { it.isNotBlank() }
    val lines = card.linesText?.takeIf { it.isNotBlank() && it != title && card.standing }
    val source = card.sourceText?.takeIf { it.isNotBlank() && card.standing }
    if (title == null && lines == null && source == null) return
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        title?.let { Text(text = it, fontSize = 15.sp, fontWeight = FontWeight.Medium, color = PantopusColors.appText, maxLines = 3) }
        lines?.let { Text(text = it, fontSize = 13.sp, color = PantopusColors.appTextSecondary, maxLines = 2) }
        source?.let {
            Text(text = it, fontSize = 13.sp, color = PantopusColors.appTextSecondary, modifier = Modifier.testTag("chatQuoteCard.source"))
        }
    }
}

/** The total, what it was before, and the state's pill across from it, or below when large text needs the room. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun QuotePrice(
    card: BusinessQuoteCardDto,
    tagPrefix: String,
) {
    FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        FlowRow(
            modifier = Modifier.align(Alignment.CenterVertically),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Text(
                text = card.totalText.orEmpty(),
                // Two big prices one above the other wouldn't say which is real.
                fontSize = if (card.standing) 24.sp else 15.sp,
                fontWeight = if (card.standing) FontWeight.Bold else FontWeight.Normal,
                color = if (card.standing) PantopusColors.appText else PantopusColors.appTextSecondary,
                modifier = Modifier.align(Alignment.CenterVertically).testTag("$tagPrefix.amount"),
            )
            // What it was matters while there's still a choice to make.
            card.previousTotalText?.takeIf { it.isNotBlank() && card.state == "sent" }?.let { before ->
                Text(
                    text = before,
                    fontSize = 14.sp,
                    color = PantopusColors.appTextSecondary,
                    textDecoration = TextDecoration.LineThrough,
                    modifier = Modifier.align(Alignment.CenterVertically).semantics { contentDescription = "was $before" },
                )
            }
        }
        card.label?.takeIf { it.isNotBlank() }?.let {
            StatusChip(
                text = it,
                variant = card.chipVariant(),
                // Read out as the words on it, without the colour's ("New quote, warning").
                modifier =
                    Modifier
                        .align(Alignment.CenterVertically)
                        .testTag("$tagPrefix.status")
                        .clearAndSetSemantics { contentDescription = it },
            )
        }
    }
}

@Composable
internal fun QuoteWhen(card: BusinessQuoteCardDto) {
    val whenText = card.whenText?.takeIf { it.isNotBlank() } ?: return
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalAlignment = Alignment.CenterVertically) {
        PantopusIconImage(
            icon = PantopusIcon.Calendar,
            contentDescription = null,
            size = 16.dp,
            tint = PantopusColors.appTextSecondary,
        )
        Text(text = whenText, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = PantopusColors.appText)
    }
}

/** The buttons the server allows: one main one, the rest quiet. The same on the card and in the full quote. */
@Composable
internal fun QuoteButtons(
    card: BusinessQuoteCardDto,
    actions: ChatQuoteCardActions,
    tagPrefix: String,
    modifier: Modifier = Modifier,
) {
    val allowed = card.actions
    val buttons =
        listOfNotNull(
            QuoteButton(card.acceptWords(), "accept", main = true, onClick = actions.onAccept).takeIf { allowed?.accept == true },
            QuoteButton("Send the final bill", "bill", main = true, onClick = actions.onBill).takeIf { allowed?.bill == true },
            QuoteButton("Book a visit", "bookVisit", main = allowed?.bill != true, onClick = actions.onBookVisit)
                .takeIf { allowed?.bookVisit == true },
            QuoteButton("Mark as done", "done", main = allowed?.bill != true, onClick = actions.onDone).takeIf { allowed?.done == true },
            QuoteButton("Add to calendar", "calendar", onClick = actions.onCalendar).takeIf { allowed?.addToCalendar == true },
            QuoteButton("Change quote", "revise", onClick = actions.onRevise).takeIf { allowed?.revise == true },
            QuoteButton(card.withdrawWords(), "withdraw", onClick = actions.onWithdraw).takeIf { allowed?.withdraw == true },
            QuoteButton("Decline", "decline", onClick = actions.onDecline).takeIf { allowed?.decline == true },
            QuoteButton(card.cancelJobWords(), "cancelJob", onClick = actions.onCancelJob).takeIf { allowed?.cancelJob == true },
            card.replacedByMessageId
                ?.takeIf { it.isNotBlank() }
                ?.let { newer -> QuoteButton("See the new quote", "seeNew") { actions.onSeeNew(newer) } },
        )
    if (buttons.isEmpty()) return
    val busy = card.id in actions.busy
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        buttons.forEach { button ->
            val tagged = Modifier.fillMaxWidth().testTag("$tagPrefix.${button.tag}")
            if (button.main) {
                PrimaryButton(title = button.title, onClick = { button.onClick(card) }, isLoading = busy, modifier = tagged)
            } else {
                GhostButton(title = button.title, onClick = { button.onClick(card) }, isEnabled = !busy, modifier = tagged)
            }
        }
    }
}

private class QuoteButton(
    val title: String,
    val tag: String,
    val main: Boolean = false,
    val onClick: (BusinessQuoteCardDto) -> Unit,
)

private fun BusinessQuoteCardDto.acceptWords(): String {
    val fromServer = acceptText?.takeIf { it.isNotBlank() }
    val deposit = depositText?.takeIf { it.isNotBlank() && actions?.payDeposit == true }
    return fromServer ?: deposit?.let { "Accept and pay $it deposit" } ?: "Accept"
}

/** The customer's Cancel job, in the server's words: "Cancel job & get refund" while a deposit is held (the founder's). */
internal fun BusinessQuoteCardDto.cancelJobWords(): String = cancelJobText?.takeIf { it.isNotBlank() } ?: "Cancel job"

private fun BusinessQuoteCardDto.withdrawWords(): String =
    withdrawText?.takeIf { it.isNotBlank() } ?: if (cancelsTheJob) "Cancel the job" else "Withdraw"
