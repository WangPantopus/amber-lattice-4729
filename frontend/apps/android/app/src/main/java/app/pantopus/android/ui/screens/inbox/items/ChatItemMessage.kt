@file:Suppress("MagicNumber", "PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.inbox.items

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.data.api.models.chats.ChatItemActionDto
import app.pantopus.android.ui.components.InviteLinks
import app.pantopus.android.ui.screens.inbox.conversation.ChatConversationViewModel
import app.pantopus.android.ui.screens.inbox.conversation.ChatItemBubble
import app.pantopus.android.ui.screens.settings.rules.CareQuestion
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.launch

/** What the cards need from the conversation they are in. */
internal class ChatItemsHost(
    val viewModel: ChatItemsViewModel,
    /** Opens a web path in the app. */
    val onOpen: (String) -> Unit,
    /** Where the person is, with a readable place name; null when it couldn't be read. */
    val currentPlace: suspend () -> Map<String, Any>?,
    /** A business's own quote form, for the customer in this chat. */
    val onSendQuote: (() -> Unit)? = null,
    val roomId: suspend () -> String? = { null },
)

@Composable
internal fun rememberChatItemsHost(
    chat: ChatConversationViewModel,
    onSendQuote: (() -> Unit)?,
): ChatItemsHost {
    val model: ChatItemsViewModel = hiltViewModel()
    val sendQuote by rememberUpdatedState(onSendQuote)
    val context = LocalContext.current
    return remember(chat, model) {
        ChatItemsHost(
            viewModel = model,
            onOpen = { path ->
                // A page the app has no screen for (a time poll's) opens on the web.
                if (DeepLinkRouter.canRoute(path)) {
                    DeepLinkRouter.handleFromChat(path)
                } else {
                    ExternalLinks.open(context, InviteLinks.publicPageUrl(path))
                }
            },
            currentPlace = chat::currentPlace,
            onSendQuote = { sendQuote?.invoke() },
            roomId = chat::itemRoomId,
        )
    }
}

/** Null where a conversation is only drawn (a preview, a snapshot test): the cards then show what the message brought. */
internal val LocalChatItems = staticCompositionLocalOf<ChatItemsHost?> { null }

/** A card in a conversation, with its answers. */
@Composable
internal fun ChatItemMessage(
    item: ChatItemBubble,
    isOutgoing: Boolean,
) {
    val host = LocalChatItems.current
    if (host == null) {
        item.card?.let { ChatItemCard(it, isOutgoing, onOpen = {}, onAction = null) } ?: Words(item.words)
        return
    }
    val model = host.viewModel
    val entries by model.entries.collectAsStateWithLifecycle()
    val picked by model.picked.collectAsStateWithLifecycle()
    val answering by model.answering.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var asking by remember(item.messageId) { mutableStateOf<ChatItemActionDto?>(null) }
    var confirms by remember(item.messageId) { mutableStateOf<ChatItemActionDto?>(null) }

    LaunchedEffect(item.messageId, item.card, item.revision) { model.appeared(item) }
    DisposableEffect(item.messageId) { onDispose { model.left(item.messageId) } }

    // The newest of what the message carried and what was read since.
    val entry = entries[item.messageId]?.takeIf { item.card == null || it.base == item.card }
    val card = if (entry != null) entry.card else item.card ?: item.ref?.let(picked::get)
    if (card == null) {
        // Being read; or it can't be now, and the message's own words say what it is.
        Words(if (entry != null) item.words else item.words.substringBefore(": http"))
        return
    }
    val state = answering[item.messageId]
    ChatItemCard(
        card = card,
        isOutgoing = isOutgoing,
        onOpen = host.onOpen,
        busy = state?.actionId,
        problem = state?.problem.takeIf { asking == null },
        onAction =
            if (item.messageId.startsWith("client_")) {
                null
            } else {
                press@{ action ->
                    if (model.justAnswered(item.messageId)) return@press
                    model.refuse(item.messageId, null)
                    when (action.needs) {
                        null -> model.answerOrAsk(item, action) { confirms = action }
                        "quote" -> host.onSendQuote?.invoke()
                        "location" ->
                            scope.launch {
                                model.wait(item.messageId, action.id)
                                val place = host.currentPlace()
                                if (place != null) {
                                    model.answer(item, action, place)
                                } else {
                                    model.refuse(item.messageId, "Allow your location for Pantopus, then try again.")
                                }
                            }
                        else -> asking = action
                    }
                }
            },
    )
    AsksFirst(confirms, onYes = { model.answer(item, it) }, onClose = { confirms = null })
    asking?.let { action ->
        ChatItemAnswerSheet(
            action = action,
            host = host,
            startsAt = card.startsAt,
            isSending = state?.actionId != null,
            problem = state?.problem,
            onDismiss = { asking = null },
            onAnswer = { input -> model.answer(item, action, input) { asking = null } },
        )
    }
}

/** The server's own question before an answer that can't be taken back: "Tell Maya you can't after all?" */
@Composable
private fun AsksFirst(
    action: ChatItemActionDto?,
    onYes: (ChatItemActionDto) -> Unit,
    onClose: () -> Unit,
) {
    val words = action?.confirm ?: return
    CareQuestion(
        words,
        onYes = {
            onClose()
            onYes(action)
        },
        onNo = onClose,
    )
}

/** Whether a message's card is there to see, not still being read. */
@Composable
internal fun chatItemShows(item: ChatItemBubble): Boolean {
    val host = LocalChatItems.current ?: return item.card != null
    val entries by host.viewModel.entries.collectAsStateWithLifecycle()
    return item.card != null || entries[item.messageId]?.card != null
}

private fun ChatItemsViewModel.answerOrAsk(
    item: ChatItemBubble,
    action: ChatItemActionDto,
    ask: () -> Unit,
) = if (action.confirm == null) answer(item, action) else ask()

@Composable
private fun Words(text: String) {
    val shape = RoundedCornerShape(Radii.xl)
    Text(
        text,
        fontSize = 13.5.sp,
        color = PantopusColors.appTextSecondary,
        modifier =
            Modifier
                .widthIn(max = CHAT_ITEM_WIDTH)
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(Spacing.s3),
    )
}
