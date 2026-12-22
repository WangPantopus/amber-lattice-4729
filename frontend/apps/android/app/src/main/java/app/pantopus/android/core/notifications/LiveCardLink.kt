@file:Suppress("PackageNaming")

package app.pantopus.android.core.notifications

import app.pantopus.android.data.api.models.notifications.LiveCardDto
import app.pantopus.android.data.api.models.notifications.LiveCardKind
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.TokenStorage
import app.pantopus.android.data.notifications.NotificationsRepository
import app.pantopus.android.push.FcmTokenProvider
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Tells the server which cards this phone shows (a pickup order's, a task's), so that it can keep them in step while the
 * app is closed (`backend/services/liveCards.js`). The answer says where things stand now, so a card that missed
 * something catches up. Mirrors iOS `LiveCardLink`.
 */
@Singleton
class LiveCardLink
    @Inject
    constructor(
        private val notifications: NotificationsRepository,
        private val fcm: FcmTokenProvider,
        private val tokens: TokenStorage,
    ) {
        // Not a screen's scope: the card stays when the screen that put it up goes away.
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        private val sending = ConcurrentHashMap<String, Job>()

        /** This phone shows the card; [answer] gets where things stand now. Asking again while that is going on changes nothing. */
        fun follow(
            kind: LiveCardKind,
            subjectId: String,
            answer: (LiveCardDto) -> Unit,
        ) {
            sending.compute("${kind.key}:$subjectId") { _, job ->
                if (job?.isActive == true) job else scope.launch { send(kind, subjectId)?.let(answer) }
            }
        }

        /** The card was swiped away: the server stops telling it. */
        fun forget(
            kind: LiveCardKind,
            subjectId: String,
        ) {
            sending.remove("${kind.key}:$subjectId")?.cancel()
            scope.launch { notifications.forgetCard(kind, subjectId) }
        }

        /** Sign-out: the server lets this phone's cards go with the session, so nothing is sent. */
        fun stop() {
            sending.values.forEach(Job::cancel)
            sending.clear()
        }

        private suspend fun send(
            kind: LiveCardKind,
            subjectId: String,
        ): LiveCardDto? {
            val owner = tokens.userId() ?: return null
            for (wait in TRIES_MS) {
                delay(wait)
                val token = fcm.currentToken()?.takeIf(String::isNotBlank) ?: continue
                val result = notifications.followCard(kind, subjectId, token)
                // Not an answer for someone who has signed out since.
                if (tokens.userId() != owner) return null
                val error = (result as? NetworkResult.Failure)?.error
                // Answered; or a server from before live cards, and this one follows only while the app is open.
                if (error == null || error is NetworkError.NotFound || error is NetworkError.Decoding) {
                    return (result as? NetworkResult.Success)?.data
                }
            }
            return null
        }

        private companion object {
            /** The waits before each try: offline, or the server away. */
            val TRIES_MS = listOf(0L, 3_000L, 15_000L, 60_000L, 300_000L)
        }
    }
