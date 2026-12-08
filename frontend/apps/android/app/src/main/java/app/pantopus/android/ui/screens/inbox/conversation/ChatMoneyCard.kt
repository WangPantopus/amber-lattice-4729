@file:Suppress("MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.money.MoneyCardDto
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.StatusChip
import app.pantopus.android.ui.components.StatusChipVariant
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * A money card in a conversation (money loop, December 3): an invoice a business sent, a request a person sent, or a
 * person's payment. The server writes the message and answers the card live for the viewer (`money_request`); every
 * figure, state and word here is the server's. [busy] is true while one of its actions is going through.
 */
@Immutable
data class ChatMoneyCard(
    val messageId: String,
    val card: MoneyCardDto,
    val busy: Boolean = false,
)

/** What a money card's buttons do. Each opens or asks the server; none changes the card by itself. */
@Immutable
data class ChatMoneyCardActions(
    /** Pay (the payer, while it is to pay): the existing invoice pay screen for this id. */
    val onPay: (String) -> Unit = {},
    /** The card itself, for the payer: the same screen. */
    val onOpen: (String) -> Unit = {},
    val onDecline: (String) -> Unit = {},
    val onCancel: (String) -> Unit = {},
    val onRefund: (String) -> Unit = {},
)

/**
 * The side that asked for (or is paid) the money: the server's `viewer_role` says `sender` in the contract and `payee`
 * in its code; both are read the same.
 */
internal val MoneyCardDto.viewerIsSender: Boolean
    get() = viewerRole == "sender" || viewerRole == "payee"

/** What the card says above the amount, from the viewer's side. */
internal fun ChatMoneyCard.headline(): String {
    val from = card.from?.name?.takeIf { it.isNotBlank() }
    val to = card.to?.name?.takeIf { it.isNotBlank() }
    val sender = card.viewerIsSender
    return when (card.kind) {
        "request" -> if (sender) "You asked ${to ?: "them"}" else "${from ?: "Someone"} asked you"
        // A person's Pay: `from` paid `to`; the payer reads it as their own.
        "payment" -> if (card.viewerRole == "payer") "You paid ${to ?: "them"}" else "${from ?: "Someone"} paid you"
        else -> if (sender) "Invoice to ${to ?: "your customer"}" else "Invoice from ${from ?: "a business"}"
    }
}

internal fun ChatMoneyCard.chipVariant(): StatusChipVariant =
    when (card.state) {
        "to_pay" -> if (card.viewerRole == "payer") StatusChipVariant.Warning else StatusChipVariant.Neutral
        "paid" -> StatusChipVariant.Success
        "refunded", "partly_refunded" -> StatusChipVariant.Info
        else -> StatusChipVariant.Neutral
    }

@Composable
internal fun ChatMoneyCardRow(
    model: ChatMoneyCard,
    actions: ChatMoneyCardActions,
    /** Drawn inside the card, under everything else ("How was it?", Wave C). */
    footer: (@Composable () -> Unit)? = null,
) {
    val card = model.card
    // A person's Pay is the payer's own message: it sits on their side, as their sent bubbles do.
    val outgoing = if (card.kind == "payment") card.viewerRole == "payer" else card.viewerIsSender
    val opens = card.viewerRole == "payer"
    Box(
        modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s1),
        contentAlignment = if (outgoing) Alignment.CenterEnd else Alignment.CenterStart,
    ) {
        Column(
            modifier =
                Modifier
                    .widthIn(max = 300.dp)
                    .fillMaxWidth(0.82f)
                    .clip(RoundedCornerShape(Radii.xl))
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                    .testTag("chatMoneyCard"),
        ) {
            Column(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .then(
                            if (opens) {
                                Modifier
                                    .clickable(role = Role.Button, onClickLabel = "Open") { actions.onOpen(card.invoiceId) }
                                    .testTag("chatMoneyCard.open")
                            } else {
                                Modifier
                            },
                        ).padding(Spacing.s4),
                verticalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier =
                            Modifier
                                .size(28.dp)
                                .clip(RoundedCornerShape(Radii.md))
                                .background(if (card.from?.isBusiness == true) PantopusColors.businessBg else PantopusColors.primary50),
                    ) {
                        PantopusIconImage(
                            icon = if (card.kind == "payment") PantopusIcon.CreditCard else PantopusIcon.ReceiptText,
                            contentDescription = null,
                            size = 16.dp,
                            tint = if (card.from?.isBusiness == true) PantopusColors.business else PantopusColors.primary600,
                        )
                    }
                    Text(
                        text = model.headline(),
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = PantopusColors.appTextSecondary,
                        maxLines = 2,
                        modifier = Modifier.weight(1f),
                    )
                }
                card.whatFor?.takeIf { it.isNotBlank() }?.let { whatFor ->
                    Text(
                        text = whatFor,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Medium,
                        color = PantopusColors.appText,
                        maxLines = 3,
                    )
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = card.amountText,
                        fontSize = 24.sp,
                        fontWeight = FontWeight.Bold,
                        color = PantopusColors.appText,
                        modifier = Modifier.weight(1f).testTag("chatMoneyCard.amount"),
                    )
                    StatusChip(
                        text = card.label,
                        variant = model.chipVariant(),
                        modifier = Modifier.testTag("chatMoneyCard.status"),
                    )
                }
            }
            val buttons = card.actions
            if (buttons.any) {
                Column(
                    modifier = Modifier.fillMaxWidth().padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s4),
                    verticalArrangement = Arrangement.spacedBy(Spacing.s2),
                ) {
                    if (buttons.pay) {
                        PrimaryButton(
                            title = "Pay ${card.amountText}",
                            onClick = { actions.onPay(card.invoiceId) },
                            isEnabled = !model.busy,
                            modifier = Modifier.fillMaxWidth().testTag("chatMoneyCard.pay"),
                        )
                    }
                    if (buttons.decline) {
                        GhostButton(
                            title = "Decline",
                            onClick = { actions.onDecline(card.invoiceId) },
                            isLoading = model.busy,
                            modifier = Modifier.fillMaxWidth().testTag("chatMoneyCard.decline"),
                        )
                    }
                    if (buttons.cancel) {
                        GhostButton(
                            title = "Cancel request",
                            onClick = { actions.onCancel(card.invoiceId) },
                            isLoading = model.busy,
                            modifier = Modifier.fillMaxWidth().testTag("chatMoneyCard.cancel"),
                        )
                    }
                    if (buttons.refund) {
                        GhostButton(
                            title = "Refund",
                            onClick = { actions.onRefund(card.invoiceId) },
                            isLoading = model.busy,
                            modifier = Modifier.fillMaxWidth().testTag("chatMoneyCard.refund"),
                        )
                    }
                }
            }
            footer?.invoke()
        }
    }
}
