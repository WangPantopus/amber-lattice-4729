@file:Suppress("MagicNumber", "PackageNaming")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** One thing the + sheet offers. */
internal data class ChatAttachItem(
    val label: String,
    val icon: PantopusIcon,
    val tileColor: Color,
    val iconColor: Color,
    val tag: String = "chatAttachOption_$label",
    val onSelect: () -> Unit,
)

/** What each thing in the + sheet does. One left null isn't offered in this conversation. */
@Suppress("LongParameterList")
internal class ChatAttachActions(
    val onCamera: () -> Unit,
    val onPhotos: () -> Unit,
    val onDocument: () -> Unit,
    val onLocation: () -> Unit,
    /** Anything of the person's in Pantopus, and asking the other person for something: not in the assistant's or a fan's chat. */
    val onPantopus: (() -> Unit)? = null,
    val onAsk: (() -> Unit)? = null,
    /** The other person's first name, in a one-to-one chat. */
    val otherName: String? = null,
    /** A business's chat with a customer: "Send invoice" (money loop, Dec 3). */
    val onSendInvoice: (() -> Unit)? = null,
    /** A business's chat with a customer: "Send quote" (Wave C). */
    val onSendQuote: (() -> Unit)? = null,
    /** A one-to-one chat between two people: "Request money" (I ask you). */
    val onRequestMoney: (() -> Unit)? = null,
    /** The same chats: "Pay" (I pay you). */
    val onPayPerson: (() -> Unit)? = null,
)

/** Everything the + sheet offers, in order. A new thing to send is one entry here. */
internal fun chatAttachItems(actions: ChatAttachActions): List<ChatAttachItem> =
    with(PantopusColors) {
        listOfNotNull(
            ChatAttachItem("Camera", PantopusIcon.Camera, warningBg, warning, onSelect = actions.onCamera),
            ChatAttachItem("Photos", PantopusIcon.Image, successBg, success, onSelect = actions.onPhotos),
            ChatAttachItem("Location", PantopusIcon.MapPin, errorBg, error, onSelect = actions.onLocation),
            ChatAttachItem("Document", PantopusIcon.FileText, primary50, primary600, onSelect = actions.onDocument),
            // Everything else in Pantopus is behind these two: the server lists it, so a new kind needs no entry here.
            actions.onPantopus?.let {
                ChatAttachItem("Send from Pantopus", PantopusIcon.LayoutGrid, primary50, primary600, "chatAttach.pantopus", it)
            },
            actions.onAsk?.let {
                ChatAttachItem(
                    actions.otherName?.let {
                            name ->
                        "Ask $name for something"
                    } ?: "Ask for something",
                    PantopusIcon.Hand,
                    businessBg,
                    business,
                    "chatAttach.ask",
                    it,
                )
            },
            actions.onRequestMoney?.let {
                ChatAttachItem("Request money", PantopusIcon.ReceiptText, primary50, primary600, "chatAttach.requestMoney", it)
            },
            actions.onPayPerson?.let {
                ChatAttachItem("Pay", PantopusIcon.CreditCard, successBg, success, "chatAttach.pay", it)
            },
            actions.onSendQuote?.let {
                ChatAttachItem("Send quote", PantopusIcon.FileText, businessBg, business, "chatAttach.sendQuote", it)
            },
            actions.onSendInvoice?.let {
                ChatAttachItem("Send invoice", PantopusIcon.ReceiptText, businessBg, business, "chatAttach.sendInvoice", it)
            },
        )
    }

/** The + button's sheet: "Share" over tinted icon tiles, three to a row. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ChatAttachSheet(
    items: List<ChatAttachItem>,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appSurface,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = Spacing.s6)
                    .padding(bottom = Spacing.s6)
                    .testTag("chatAttachSheet"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        ) {
            Text(
                text = "Share",
                modifier = Modifier.fillMaxWidth(),
                fontSize = 16.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                textAlign = TextAlign.Center,
            )
            items.chunked(3).forEach { rowOptions ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s4),
                ) {
                    rowOptions.forEach { option -> AttachGridOption(item = option, onDismiss = onDismiss) }
                }
            }
        }
    }
}

@Composable
private fun AttachGridOption(
    item: ChatAttachItem,
    onDismiss: () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .width(72.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .clickable {
                    onDismiss()
                    item.onSelect()
                }
                .testTag(item.tag),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Box(
            modifier =
                Modifier
                    .size(56.dp)
                    .clip(RoundedCornerShape(Radii.xl))
                    .background(item.tileColor),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = item.icon,
                contentDescription = null,
                size = 26.dp,
                tint = item.iconColor,
            )
        }
        Text(
            text = item.label,
            fontSize = 12.sp,
            fontWeight = FontWeight.Medium,
            textAlign = TextAlign.Center,
            color = PantopusColors.appTextStrong,
            maxLines = 3,
        )
    }
}
