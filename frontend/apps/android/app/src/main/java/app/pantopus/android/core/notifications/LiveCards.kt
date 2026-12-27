@file:Suppress("PackageNaming")

package app.pantopus.android.core.notifications

import app.pantopus.android.data.api.models.notifications.LiveCardDto
import app.pantopus.android.data.api.models.notifications.LiveCardKind
import app.pantopus.android.data.api.models.notifications.LiveCardStateDto
import app.pantopus.android.data.auth.TokenStorage
import app.pantopus.android.data.chats.ActiveChatThread
import com.squareup.moshi.Moshi
import kotlinx.coroutines.runBlocking
import timber.log.Timber
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The cards this phone shows while something is going on (a pickup order's, a task's): the server's pushes about them,
 * catching up when the app is open again, and sign-out.
 */
@Singleton
class LiveCards
    @Inject
    constructor(
        private val orders: OrderCardNotifier,
        private val tasks: GigActiveNotifierImpl,
        private val link: LiveCardLink,
        private val tokens: TokenStorage,
        private val screen: ActiveChatThread,
        moshi: Moshi,
    ) {
        private val states = moshi.adapter(LiveCardStateDto::class.java)

        /** A `live_card` push (`backend/services/liveCards.js`, `send`): the next step, or the end. */
        fun receive(data: Map<String, String>) {
            val subject = data["subject_id"]?.takeIf(String::isNotBlank) ?: return
            // One can arrive after a sign-out or an account change, when it was already on its way.
            val mine = runCatching { runBlocking { tokens.userId() } }.getOrNull()
            if (mine == null || !mine.equals(data["recipient_user_id"], ignoreCase = true)) return
            val over = data["event"] == "end"
            val state =
                runCatching { data["state"]?.let(states::fromJson) }
                    .onFailure { Timber.w(it, "Unreadable live card") }
                    .getOrNull()
                    // The last word, while the app is open and says it itself: the card just goes.
                    .takeUnless { over && screen.isForeground }
            val card = LiveCardDto(over = over, staleAt = data["stale_at"], state = state)
            val at = data["at"]?.toLongOrNull()
            when (data["kind"]) {
                LiveCardKind.ORDER.key -> orders.receive(subject, card, at)
                LiveCardKind.TASK.key -> tasks.receive(subject, card, at)
            }
        }

        /** The app is open, or this phone's push token changed. */
        fun resume() {
            orders.resume()
            tasks.resume()
        }

        fun clearAccount() {
            link.stop()
            orders.clearAccount()
        }

        companion object {
            /** The pushes only a phone with a card gets. */
            const val PUSH_TYPE = "live_card"
        }
    }
