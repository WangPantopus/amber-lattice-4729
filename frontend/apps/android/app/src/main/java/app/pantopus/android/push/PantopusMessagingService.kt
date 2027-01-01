@file:Suppress("PackageNaming")

package app.pantopus.android.push

import app.pantopus.android.core.notifications.LiveCards
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.auth.DeviceIdentity
import app.pantopus.android.data.auth.TokenStorage
import app.pantopus.android.data.mailbox.MailboxRepository
import app.pantopus.android.data.moments.MomentsDot
import app.pantopus.android.data.moments.MomentsFeature
import app.pantopus.android.data.notifications.NotificationsRepository
import app.pantopus.android.data.plans.PlansEvents
import app.pantopus.android.data.plans.PlansFeature
import app.pantopus.android.data.plans.PlansRepository
import app.pantopus.android.data.store.ScreenStore
import app.pantopus.android.data.store.StoreTopics
import app.pantopus.android.data.store.isConnectionNotice
import app.pantopus.android.ui.screens.calls.CallManager
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import timber.log.Timber
import javax.inject.Inject

/**
 * FCM bridge — registered in `AndroidManifest.xml` against the
 * `com.google.firebase.MESSAGING_EVENT` intent-filter.
 *
 * Mirrors the iOS half (`AppDelegate.application(_:didRegister…)` and
 * `AppDelegate.userNotificationCenter(_:didReceive:)`) — see
 * `frontend/apps/ios/Pantopus/App/AppDelegate.swift`.
 *
 * `@AndroidEntryPoint` lets Hilt inject the repo + dispatcher into a
 * framework-instantiated Service. The service itself stays thin: token
 * rotation calls into [NotificationsRepository] and message routing is
 * delegated to [NotificationDispatcher].
 */
@AndroidEntryPoint
class PantopusMessagingService : FirebaseMessagingService() {
    @Inject lateinit var repository: NotificationsRepository

    @Inject lateinit var dispatcher: NotificationDispatcher

    @Inject lateinit var ackStore: PushTokenAckStore

    // Lazy: the auth graph is heavy and only needed on token rotation /
    // `session_revoked` — never on the hot notification path.
    @Inject lateinit var authRepository: dagger.Lazy<AuthRepository>

    @Inject lateinit var deviceIdentity: DeviceIdentity

    @Inject lateinit var pushTokenSyncer: dagger.Lazy<PushTokenSyncer>

    @Inject lateinit var plansRepository: dagger.Lazy<PlansRepository>

    @Inject lateinit var plansEvents: dagger.Lazy<PlansEvents>

    @Inject lateinit var plansFeature: dagger.Lazy<PlansFeature>

    @Inject lateinit var tokens: dagger.Lazy<TokenStorage>

    @Inject lateinit var screenStore: dagger.Lazy<ScreenStore>

    @Inject lateinit var momentsFeature: dagger.Lazy<MomentsFeature>

    @Inject lateinit var momentsDot: dagger.Lazy<MomentsDot>

    @Inject lateinit var liveCards: dagger.Lazy<LiveCards>

    @Inject lateinit var callManager: dagger.Lazy<CallManager>

    // FCM invokes Service callbacks on the main thread. Hop off it
    // before doing IO so the binder thread is freed quickly.
    // Not cancelled in onDestroy: a token registration or sign-in refresh cut half-way can lose a rotated token.
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        Timber.d("FCM token refreshed")
        scope.launch {
            // `deviceId` links the PushToken row to this trusted device
            // (CONTRACT §"Device descriptor"; backend notifications.js deviceIdFromRequest).
            val result =
                repository.registerPushToken(
                    token = token,
                    platform = "android",
                    deviceId = deviceIdentity.deviceId(),
                )
            if (result is app.pantopus.android.data.api.net.NetworkResult.Success) {
                ackStore.markAcked(token)
            } else {
                Timber.w("Push token registration failed — will retry on next app open")
            }
            // Persistent login: re-link the rotated token to this trusted
            // device (`POST /api/auth/devices/register`, fingerprint-gated,
            // no-op when signed out). CONTRACT §"Client behaviour".
            runCatching { authRepository.get().registerDevice() }
                .onFailure { Timber.w(it, "device re-registration after FCM rotation failed") }
            // The cards on the lock screen are reached by this token too.
            liveCards.get().resume()
            callManager.get().tokenChanged()
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        Timber.d("FCM message received: ${message.messageId}")
        // A sign-out couldn't delete this token, and this push shows there's a network now.
        if (ackStore.tokenDeletePending()) pushTokenSyncer.get().retryTokenDelete()
        if (message.data["type"] == TYPE_SESSION_REVOKED) {
            // Design §7.7: the push is a hint, never the authority — the
            // repository probes the server and signs out only on a 401.
            scope.launch {
                runCatching { authRepository.get().confirmSessionRevoked() }
                    .onFailure { Timber.w(it, "session_revoked confirmation failed") }
            }
            return
        }
        val type = message.data["type"].orEmpty()
        // The next step of an order or a task whose card this phone shows: it is redrawn where it is.
        if (type == LiveCards.PUSH_TYPE) {
            liveCards.get().receive(message.data)
            return
        }
        // A voice call rings, or no longer does (`backend/services/calls/callPush.js`).
        if (type == TYPE_CALL || type == TYPE_CALL_OVER) {
            if (type == TYPE_CALL) callManager.get().heardPush(message.data) else callManager.get().heardOver(message.data)
            return
        }
        // A connection request or acceptance: Connections reads its lists again, even when its socket was down.
        if (isConnectionNotice(type)) screenStore.get().markStale(StoreTopics.CONNECTIONS)
        // Mail came ("Your mail is here", a special delivery): the Mail tab's badge counts it.
        if (dispatcher.channelFor(type) == NotificationDispatcher.Channel.MAIL) MailboxRepository.announceMailArrived()
        // Nearby Plans: a plan push means the map, the lists, Today and an open plan page are out of date
        // (a "You're in" plays the reveal on the open page).
        if (type.startsWith("plan_")) {
            // A plan push that starts the app comes before anything reads who is signed in, while the router's
            // Plans flag still reads off and would drop the notification: answer it from the saved session's account.
            plansFeature.get().bindKeptAnswerForPush(runCatching { runBlocking { tokens.get().userId() } }.getOrNull())
            plansRepository.get().changed(message.data["plan_id"])
            plansRepository.get().changed()
            // That plan's page is on screen and shows the news itself: no system post for news without buttons.
            if (plansEvents.get().isShowingQuietly(type, message.data["plan_id"])) return
        }
        // A connection added a Moment: the same kept answer when the push starts the app, and the tab's dot looks again.
        if (type == DeepLinkRouter.MOMENT_NEW_TYPE) {
            momentsFeature.get().bindKeptAnswerForPush(runCatching { runBlocking { tokens.get().userId() } }.getOrNull())
            momentsDot.get().read()
        }
        dispatcher.dispatch(message)
    }

    private companion object {
        /** `backend/services/authDeviceService.js` `sendToDevice(... data: { type: 'session_revoked' })`. */
        const val TYPE_SESSION_REVOKED = "session_revoked"
        const val TYPE_CALL = "voice_call"
        const val TYPE_CALL_OVER = "voice_call_over"
    }
}
