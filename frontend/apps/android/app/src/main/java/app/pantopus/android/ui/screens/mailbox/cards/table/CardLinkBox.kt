@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.mailbox.cards.table

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.IntentSender
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.mailbox.HolidayCardsRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.screens.mailbox.cards.CardButton
import app.pantopus.android.ui.screens.mailbox.cards.CardButtonKind
import app.pantopus.android.ui.screens.mailbox.components.mailMessage
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** What the link box shows: the link once it's known, and what went wrong or what just happened. */
data class CardLinkState(
    val link: String? = null,
    val reading: Boolean = false,
    val said: String? = null,
)

/** Reads a card by link's link from the server when the app doesn't have it, and says plainly when it can't. */
@HiltViewModel
class CardLinkViewModel
    @Inject
    constructor(
        private val repo: HolidayCardsRepository,
        private val network: NetworkMonitor,
    ) : ViewModel() {
        private val _state = MutableStateFlow(CardLinkState())
        val state: StateFlow<CardLinkState> = _state.asStateFlow()

        /** The link handed in right after sending: it's shown and copied as it is. */
        private var handedIn: String? = null

        fun show(link: String?) {
            if (link != null) {
                handedIn = link
                _state.value = _state.value.copy(link = link)
            }
        }

        /**
         * [then] gets the link: the one handed in right after sending, or else read from the server every time, since
         * someone may have opened it, or it may have been taken back, since it was last read. A failure says what
         * happened instead, and a link the server says has stopped working stops showing.
         */
        fun withLink(
            cardId: String,
            then: (String) -> Unit,
        ) {
            handedIn?.let {
                then(it)
                return
            }
            if (_state.value.reading) return
            _state.value = _state.value.copy(reading = true, said = null)
            viewModelScope.launch {
                when (val result = repo.cardLink(cardId)) {
                    is NetworkResult.Success -> {
                        _state.value = _state.value.copy(reading = false, link = result.data)
                        then(result.data)
                    }
                    is NetworkResult.Failure -> {
                        val why = result.error.mailMessage(online = network.isOnline.value, doing = "get your link")
                        val shown = if (result.error.code == 409) null else _state.value.link
                        _state.value = _state.value.copy(reading = false, link = shown, said = why)
                    }
                }
            }
        }

        fun say(words: String) {
            _state.value = _state.value.copy(said = words)
        }
    }

/**
 * A card by link that's still waiting: the link itself, Copy link (or "Copy link again" on a card sent earlier), and
 * Share, which opens the phone's own sheet with a line that says who it's from. [canShare] is off on Sent, whose own
 * Share is the card's picture.
 */
@Suppress("LongParameterList") // The link's card, its words and the share text's name; the view model last, as others.
@Composable
internal fun CardLinkBox(
    cardId: String,
    knownLink: String?,
    fromFirst: String,
    copyWords: String,
    modifier: Modifier = Modifier,
    canShare: Boolean = true,
    /** What the share text calls it: a thank-you card's name (cards-next Wave 5). */
    cardName: String? = null,
    viewModel: CardLinkViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    LaunchedEffect(knownLink) { viewModel.show(knownLink) }
    Column(modifier = modifier.fillMaxWidth().testTag("cardLinkBox"), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        state.link?.let { link ->
            val shape = RoundedCornerShape(10.dp)
            SelectionContainer {
                Text(
                    link,
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                    color = PantopusColors.cardTextBody,
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .clip(shape)
                            .background(PantopusColors.cardField)
                            .border(1.dp, PantopusColors.cardFieldEdge, shape)
                            .padding(horizontal = Spacing.s3, vertical = 10.dp)
                            .testTag("cardLinkText"),
                )
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            CardButton(
                copyWords,
                onClick = {
                    viewModel.withLink(cardId) { link ->
                        copyLink(context, link)
                        viewModel.say("Link copied.")
                    }
                },
                icon = PantopusIcon.Link,
                busy = state.reading,
                modifier = Modifier.weight(1f).testTag("cardLinkCopy"),
            )
            if (canShare) {
                CardButton(
                    "Share",
                    onClick = { viewModel.withLink(cardId) { link -> shareLink(context, link, fromFirst, cardName) } },
                    kind = CardButtonKind.Paper,
                    icon = PantopusIcon.Share,
                    modifier = Modifier.weight(1f).testTag("cardLinkShare"),
                )
            }
        }
        state.said?.let {
            Text(
                it,
                fontSize = 13.sp,
                lineHeight = 18.sp,
                color = PantopusColors.cardTextQuiet,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("cardLinkSaid"),
            )
        }
    }
}

internal fun copyLink(
    context: Context,
    link: String,
) {
    context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("Card link", link))
}

internal fun shareLink(
    context: Context,
    link: String,
    fromFirst: String,
    /** A thank-you card's name (cards-next Wave 5); null: "Christmas card", letter for letter as before. */
    cardName: String? = null,
    /** Called once a place for the link was picked, never when the person backs out of the share sheet. */
    onSent: (() -> Unit)? = null,
) {
    val send =
        Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, "A ${cardName ?: "Christmas card"} for you from $fromFirst: $link")
        }
    context.startActivity(
        if (onSent == null) {
            Intent.createChooser(send, "Send your link")
        } else {
            Intent.createChooser(send, "Send your link", LinkPicked.sender(context.applicationContext, onSent))
        },
    )
}

/** Hears from the share sheet that a place for the link was picked. One at a time: a new share replaces the last one. */
internal object LinkPicked {
    private var waiting: BroadcastReceiver? = null

    fun sender(
        app: Context,
        onPicked: () -> Unit,
    ): IntentSender {
        val action = "${app.packageName}.CARD_LINK_PICKED"
        stop(app)
        val receiver =
            object : BroadcastReceiver() {
                override fun onReceive(
                    context: Context,
                    intent: Intent,
                ) {
                    stop(app)
                    onPicked()
                }
            }
        waiting = receiver
        ContextCompat.registerReceiver(app, receiver, IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED)
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getBroadcast(app, 0, Intent(action).setPackage(app.packageName), flags).intentSender
    }

    private fun stop(app: Context) {
        waiting?.let { runCatching { app.unregisterReceiver(it) } }
        waiting = null
    }
}
