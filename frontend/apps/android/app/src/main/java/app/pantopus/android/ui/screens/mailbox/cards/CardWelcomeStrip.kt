@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.mailbox.cards

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.mailbox.CardWelcome
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * The welcome strip under the mantel (cards-next Wave 4.1), drawn only from `welcome` on `GET /api/mailbox/cards`: for a
 * new account with an opened card that has sent nothing yet. "Write back to Maya" (wax red, only while a reply can be
 * written) and "Send a Christmas card" (cream), and × to shut it on this phone for this account.
 */
@Composable
fun CardWelcomeStrip(
    welcome: CardWelcome,
    /** Bought stamps among [CardWelcome.stamps] (the cards read's `stamps.paid_remaining`): "free" is dropped then. */
    boughtStamps: Int,
    onWriteBack: () -> Unit,
    onSendCard: () -> Unit,
    onShut: () -> Unit,
    modifier: Modifier = Modifier,
    /** The second button's words: "Send a Christmas card", or thank-you cards' entry once only they are open (Wave 5). */
    sendWords: String = "Send a Christmas card",
) {
    val shape = RoundedCornerShape(Radii.xl)
    val name = welcome.fromFirstName.ifBlank { "Someone" }
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.cardNotePaper)
                .border(1.dp, PantopusColors.cardListEdge, shape)
                .padding(start = Spacing.s4, end = Spacing.s1, top = Spacing.s1, bottom = Spacing.s4)
                .testTag("cardWelcomeStrip"),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                "$name’s card is on your mantel",
                fontFamily = FontFamily.Serif,
                fontSize = 18.sp,
                lineHeight = 24.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.cardTextStrong,
                modifier = Modifier.weight(1f).padding(top = Spacing.s2).semantics { heading() },
            )
            IconButton(onClick = onShut, modifier = Modifier.testTag("cardWelcomeShut")) {
                PantopusIconImage(icon = PantopusIcon.X, contentDescription = "Close", size = 20.dp, tint = PantopusColors.cardTextQuiet)
            }
        }
        Text(
            welcomeBody(welcome.stamps, boughtStamps),
            fontSize = 14.sp,
            lineHeight = 20.sp,
            color = PantopusColors.cardTextBody,
            modifier = Modifier.padding(end = Spacing.s3),
        )
        Row(
            modifier = Modifier.fillMaxWidth().padding(top = Spacing.s3, end = Spacing.s3),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            if (welcome.canWriteBack) {
                CardButton(
                    "Write back to $name",
                    onClick = onWriteBack,
                    modifier = Modifier.weight(1f).testTag("cardWelcomeWriteBack"),
                )
            }
            CardButton(
                sendWords,
                onClick = onSendCard,
                kind = CardButtonKind.Paper,
                modifier = Modifier.weight(1f).testTag("cardWelcomeSend"),
            )
        }
    }
}

/**
 * "Your cards stay here all season. You have 7 free stamps ready whenever you want to send one back." Without a number,
 * the short sentence; with none, "Your cards stay here all season." alone; "stamp" for one; no "free" when some of them
 * are bought.
 */
internal fun welcomeBody(
    stamps: Int?,
    boughtStamps: Int,
): String {
    if (stamps == null) return "Your cards stay here all season. Send one back whenever you like."
    // With none left, nothing about stamps (the founder, November 28).
    if (stamps == 0) return "Your cards stay here all season."
    val free = if (boughtStamps > 0) "" else "free "
    val noun = if (stamps == 1) "stamp" else "stamps"
    return "Your cards stay here all season. You have $stamps $free$noun ready whenever you want to send one back."
}

/**
 * A card the reader joined for is on screen (`card.joined_for`, cards-next Wave 4.1): while any is, the briefings
 * notice and the guidance cards wait (RootTabScreen). They come at the next visit outside the card.
 */
object CardJoinedForOnScreen {
    private val count = MutableStateFlow(0)

    /** True while a card the reader joined for is on screen. */
    val showing: StateFlow<Int> = count.asStateFlow()

    /** While [joinedFor] and this is in the composition, the notices and guidance cards wait. */
    @Composable
    fun Holds(joinedFor: Boolean) {
        if (!joinedFor) return
        DisposableEffect(Unit) {
            count.update { it + 1 }
            onDispose { count.update { (it - 1).coerceAtLeast(0) } }
        }
    }
}

/**
 * On a received card's table (cards-next Wave 4.1): while the reader joined for it ([joinedFor]) the notices wait, and
 * "Write back to Maya" from the welcome strip opens its reply once it's known one can be written ([canReply]).
 */
@Composable
fun WelcomeOnTable(
    joinedFor: Boolean,
    mailId: String,
    canReply: Boolean,
    onWrite: () -> Unit,
) {
    CardJoinedForOnScreen.Holds(joinedFor)
    LaunchedEffect(canReply) { if (canReply && CardWriteBackRequest.take(mailId)) onWrite() }
}

/** "Write back to Maya" on the welcome strip: the card opens with its reply ready, once (cards-next Wave 4.1). */
object CardWriteBackRequest {
    private val pending = MutableStateFlow<String?>(null)

    fun ask(mailId: String) {
        pending.value = mailId
    }

    /** True once, for the card asked for: the caller opens its reply. */
    fun take(mailId: String): Boolean {
        if (pending.value != mailId) return false
        pending.value = null
        return true
    }
}
