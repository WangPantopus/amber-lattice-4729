@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.inbox.items

import android.view.ViewGroup
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.chats.ChatItemCardDto
import app.pantopus.android.data.api.models.chats.SendChatMessageBody
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.chats.ChatItemRepository
import app.pantopus.android.data.chats.ChatRepository
import app.pantopus.android.ui.components.InviteLinks
import app.pantopus.android.ui.components.shareText
import app.pantopus.android.ui.screens.inbox.newmessage.NewMessageDestination
import app.pantopus.android.ui.screens.inbox.newmessage.NewMessageScreen
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID
import javax.inject.Inject

/**
 * "Send in a chat", from a thing's own screen: pick a person or a group, hear who couldn't open it, send, and land in
 * the chat. Any screen opens it with [open]; the one window that does it is at the app's root ([SendInChatHost]).
 */
object SendInChat {
    internal data class Thing(val kind: String, val id: String)

    private val _thing = MutableStateFlow<Thing?>(null)
    internal val thing: StateFlow<Thing?> = _thing.asStateFlow()

    /** [kind] as the server names it (`backend/services/chatItems/kinds.js`). */
    fun open(
        kind: String,
        id: String,
    ) {
        _thing.value = Thing(kind, id)
    }

    internal fun close() {
        _thing.value = null
    }
}

/** A share button with both ways out: a chat here, or [onShareLink] for a thing with a public link. */
@Composable
fun ShareMenu(
    kind: String,
    id: String,
    onShareLink: (() -> Unit)?,
    button: @Composable (onClick: () -> Unit) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Box {
        button { open = true }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, modifier = Modifier.background(PantopusColors.appSurface)) {
            DropdownMenuItem(
                text = { Text("Send in a chat", color = PantopusColors.appText) },
                onClick = {
                    open = false
                    SendInChat.open(kind, id)
                },
                modifier = Modifier.testTag("sendInChat"),
            )
            if (onShareLink != null) {
                DropdownMenuItem(
                    text = { Text("Share link", color = PantopusColors.appText) },
                    onClick = {
                        open = false
                        onShareLink()
                    },
                    modifier = Modifier.testTag("shareLink"),
                )
            }
        }
    }
}

@Composable
fun SendInChatHost() {
    val thing by SendInChat.thing.collectAsStateWithLifecycle()
    val shown = thing ?: return
    val viewModel: SendInChatViewModel = hiltViewModel(key = "sendInChat")
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    LaunchedEffect(shown) { viewModel.start(shown) }
    LaunchedEffect(state.sentTo) {
        state.sentTo?.let { room ->
            SendInChat.close()
            viewModel.clear()
            DeepLinkRouter.handle("/chat/$room")
        }
    }
    Dialog(onDismissRequest = SendInChat::close, properties = DialogProperties(decorFitsSystemWindows = false)) {
        val window = (LocalView.current.parent as? DialogWindowProvider)?.window
        SideEffect { window?.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT) }
        Column(Modifier.fillMaxSize().background(PantopusColors.appSurface).statusBarsPadding().testTag("sendInChatSheet")) {
            Box(Modifier.weight(1f)) {
                NewMessageScreen(
                    onCancel = SendInChat::close,
                    onSelect = viewModel::pick,
                    onInvite = { context.shareText(InviteLinks.INVITE_MESSAGE, "Invite to Pantopus") },
                    title = "Send in a chat",
                    withGroups = true,
                )
            }
            state.card?.let { WhatIsSent(it, state.isBusy) }
        }
        state.question?.let { question -> Ask(question, onSend = { viewModel.send(question.to) }, onDismiss = viewModel::dismissQuestion) }
    }
}

/** What is being sent stays in view while someone is picked. */
@Composable
private fun WhatIsSent(
    card: ChatItemCardDto,
    busy: Boolean,
) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Spacing.s4, vertical = 10.dp).navigationBarsPadding(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        ChatItemThumb(card)
        Column(Modifier.weight(1f)) {
            Text(
                card.title,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                card.detail ?: card.label,
                fontSize = 12.sp,
                color = PantopusColors.appTextSecondary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (busy) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
    }
}

@Composable
private fun Ask(
    question: SendInChatQuestion,
    onSend: () -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(question.title) },
        text = { Text(question.message) },
        confirmButton = {
            TextButton(onClick = if (question.sendLabel != null) onSend else onDismiss) { Text(question.sendLabel ?: "OK") }
        },
        dismissButton = { if (question.sendLabel != null) TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

/** Asked before anything goes, or why it can't ([sendLabel] null). */
data class SendInChatQuestion(
    val to: NewMessageDestination,
    val title: String,
    val message: String,
    val sendLabel: String? = "Send",
)

data class SendInChatState(
    val card: ChatItemCardDto? = null,
    val question: SendInChatQuestion? = null,
    val isBusy: Boolean = false,
    /** The room it went to. */
    val sentTo: String? = null,
)

@HiltViewModel
class SendInChatViewModel
    @Inject
    constructor(
        private val items: ChatItemRepository,
        private val chats: ChatRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow(SendInChatState())
        val state: StateFlow<SendInChatState> = _state.asStateFlow()
        private var thing: SendInChat.Thing? = null

        internal fun start(shown: SendInChat.Thing) {
            thing = shown
            _state.value = SendInChatState()
            viewModelScope.launch {
                val found = items.check(shown.kind, shown.id, emptyList())
                if (found is NetworkResult.Success && thing == shown) _state.update { it.copy(card = found.data.card) }
            }
        }

        internal fun clear() {
            thing = null
            _state.value = SendInChatState()
        }

        fun dismissQuestion() = _state.update { it.copy(question = null) }

        fun pick(to: NewMessageDestination) {
            val shown = thing ?: return
            if (_state.value.isBusy) return
            _state.update { it.copy(isBusy = true) }
            viewModelScope.launch {
                val question =
                    when (
                        val found =
                            items.check(
                                shown.kind,
                                shown.id,
                                listOf(to.userId).takeIf { to.roomId == null }.orEmpty(),
                                to.roomId,
                            )
                    ) {
                        is NetworkResult.Success -> about(to, found.data.card, found.data.cannotSee.map { it.name })
                        is NetworkResult.Failure -> refused(to, found.error.message)
                    }
                _state.update { it.copy(isBusy = false, question = question) }
            }
        }

        private fun about(
            to: NewMessageDestination,
            card: ChatItemCardDto,
            shut: List<String>,
        ): SendInChatQuestion {
            val first = shut.firstOrNull() ?: return SendInChatQuestion(to, "Send to ${to.displayName}?", card.title)
            if (to.roomId == null) {
                return SendInChatQuestion(to, "$first can\u2019t open this", "It isn\u2019t shown to them, so it can\u2019t be sent.", null)
            }
            val who = if (shut.size == 1) first else "$first and ${shut.size - 1} more"
            val rest = "Everyone else in ${to.displayName} can. They\u2019ll only see that something was sent."
            return SendInChatQuestion(to, "$who can\u2019t open this", rest, "Send anyway")
        }

        private fun refused(
            to: NewMessageDestination,
            why: String,
        ) = SendInChatQuestion(to, "It wasn\u2019t sent", why, null)

        fun send(to: NewMessageDestination) {
            val shown = thing ?: return
            if (_state.value.isBusy) return
            _state.update { it.copy(isBusy = true, question = null) }
            viewModelScope.launch {
                val room =
                    to.roomId?.let { NetworkResult.Success(it) }
                        ?: when (val made = chats.createDirectChat(to.userId)) {
                            is NetworkResult.Success -> NetworkResult.Success(made.data.roomId)
                            is NetworkResult.Failure -> made
                        }
                val sent =
                    when (room) {
                        is NetworkResult.Failure -> room
                        is NetworkResult.Success ->
                            chats.sendMessage(
                                SendChatMessageBody(
                                    roomId = room.data,
                                    messageText = _state.value.card?.label ?: "Shared from Pantopus",
                                    messageType = "text",
                                    clientMessageId = "client_${UUID.randomUUID()}",
                                    metadata = mapOf("item" to mapOf("kind" to shown.kind, "id" to shown.id)),
                                ),
                            )
                    }
                _state.update {
                    when {
                        sent is NetworkResult.Failure -> it.copy(isBusy = false, question = refused(to, sent.error.message))
                        else -> it.copy(isBusy = false, sentTo = (room as? NetworkResult.Success)?.data)
                    }
                }
            }
        }
    }
