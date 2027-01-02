package app.pantopus.android

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import app.pantopus.android.core.notifications.LiveCards
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.core.routing.InstallReferrerLink
import app.pantopus.android.core.routing.ProfileWebLink
import app.pantopus.android.core.routing.WebLinkFallback
import app.pantopus.android.core.security.AppLockManager
import app.pantopus.android.core.security.SecureWindowController
import app.pantopus.android.data.analytics.PilotEvents
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.auth.OAuthSessionStore
import app.pantopus.android.data.auth.TokenStorage
import app.pantopus.android.data.away.HomeWhileAwayFeature
import app.pantopus.android.data.businessdiscovery.BusinessMapFeature
import app.pantopus.android.data.chats.ActiveChatThread
import app.pantopus.android.data.chats.ChatOutbox
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.guidance.GuidanceRepository
import app.pantopus.android.data.homerecord.HomeRecordFixtures
import app.pantopus.android.data.moments.MomentsDot
import app.pantopus.android.data.moments.MomentsFeature
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.orders.DeliveryPhotos
import app.pantopus.android.data.plans.PlansFeature
import app.pantopus.android.data.profile.LinkProofReturns
import app.pantopus.android.data.pulse.PulseReinventedFeature
import app.pantopus.android.data.realtime.SocketManager
import app.pantopus.android.data.saved_places.TodayAreaStore
import app.pantopus.android.data.scheduling.PublicSchedulingSwitch
import app.pantopus.android.data.social.UserSocialRepository
import app.pantopus.android.data.store.SavedCopyReadAhead
import app.pantopus.android.data.store.StoreSync
import app.pantopus.android.data.takencare.FindingThingsFeature
import app.pantopus.android.data.takencare.TakenCareFeature
import app.pantopus.android.data.takencare.YourWeekFeature
import app.pantopus.android.push.ASSISTANT_RECIPIENT
import app.pantopus.android.push.PushTokenSyncer
import app.pantopus.android.push.ReminderActionReceiver
import app.pantopus.android.sharein.ShareInAccountStore
import app.pantopus.android.ui.components.CutoutBand
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.components.closesKeyboardOnTapOrScroll
import app.pantopus.android.ui.guidance.GuidanceDebug
import app.pantopus.android.ui.navigation.PantopusNavHost
import app.pantopus.android.ui.screens.calls.CallBar
import app.pantopus.android.ui.screens.calls.CallManager
import app.pantopus.android.ui.screens.feed.reinvented.after.PostcardWidgetSync
import app.pantopus.android.ui.screens.mailbox.cards.ChristmasToday
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTheme
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import timber.log.Timber
import javax.inject.Inject

/**
 * The single Activity that hosts the whole Compose UI tree.
 * Navigation is entirely in-Compose via [PantopusNavHost]; incoming
 * deep-link intents get forwarded into [DeepLinkRouter] for the
 * RootTabScreen to consume — except the browser OAuth callback, which goes
 * to [OAuthSessionStore] instead, and pantopus.com pages the app has no
 * screen for, which open in the browser ([WebLinkFallback]).
 *
 * Declared `singleTask` in the manifest so a browser redirect resumes this
 * instance through [onNewIntent] rather than stacking a second copy.
 *
 * Extends [FragmentActivity] so [androidx.biometric.BiometricPrompt] (app
 * lock + transfer-ownership) has a valid host.
 */
@AndroidEntryPoint
class MainActivity : FragmentActivity() {
    @Inject lateinit var pushTokenSyncer: PushTokenSyncer

    @Inject lateinit var liveCards: LiveCards

    /** Chat-push suppression: notifications skip rooms the user is viewing. */
    @Inject lateinit var activeChatThread: ActiveChatThread

    @Inject lateinit var chatOutbox: ChatOutbox

    /** A photo of a delivery that waited for a connection goes as the app opens, whatever screen it opens on. */
    @Inject lateinit var deliveryPhotos: DeliveryPhotos

    /** Live chat reconnects as soon as the network returns or the app comes back, not after socket.io's backoff. */
    @Inject lateinit var socketManager: SocketManager

    @Inject lateinit var networkMonitor: NetworkMonitor

    @Inject lateinit var appLockManager: AppLockManager

    @Inject lateinit var secureWindowController: SecureWindowController

    @Inject lateinit var pilotEvents: PilotEvents

    @Inject lateinit var authRepository: AuthRepository

    @Inject lateinit var tokenStorage: TokenStorage

    /** Whether a pantopus.com/<username> link is a person's ([ProfileWebLink]). */
    @Inject lateinit var userSocial: UserSocialRepository

    /** The pantopus.com/<username> link being looked up; a newer one takes its place. */
    private var profileLink: Job? = null

    /** Instant Screens §8: the change signal and the catch-up marks for the screens' store. */
    @Inject lateinit var storeSync: StoreSync

    /** Instant Screens §6: the first screens' saved copies, read off the main thread while the session restores. */
    @Inject lateinit var savedCopyReadAhead: SavedCopyReadAhead

    /** Nearby Plans' server flags: read at sign-in and on every foreground. */
    @Inject lateinit var plansFeature: PlansFeature

    /** Moments' server flag: read at sign-in and on every foreground. */
    @Inject lateinit var momentsFeature: MomentsFeature

    /** The Moments tab's dot: read with the flag, and every few minutes while the app is open. */
    @Inject lateinit var momentsDot: MomentsDot

    /** "Pulse, reinvented"'s one server switch (founder, 2026-11-26): read at sign-in and on every foreground. */
    @Inject lateinit var pulseReinvented: PulseReinventedFeature

    /** The simpler Today's one server switch, `taken_care_of` (founder, 2026-12-24): read the same way. */
    @Inject lateinit var takenCare: TakenCareFeature

    @Inject lateinit var findingThings: FindingThingsFeature

    /** Your week (`your_week`), only while the simpler Today is on. */
    @Inject lateinit var yourWeek: YourWeekFeature

    @Inject lateinit var homeWhileAway: HomeWhileAwayFeature

    @Inject lateinit var dealSwitches: DealSwitches

    /** The business map's server switch (founder, 2026-12-09): read at sign-in and on every foreground. */
    @Inject lateinit var businessMap: BusinessMapFeature

    /** Whether the server takes bookings (`public_scheduling`), which is what opens paying for them here. */
    @Inject lateinit var publicScheduling: PublicSchedulingSwitch

    /** "Pulse, reinvented"'s postcard widget (CONTRACT 8j): follows the switch above; reads nothing unless one is placed. */
    @Inject lateinit var postcardWidget: PostcardWidgetSync

    /** The guidance cards' record: app opens (a cold start, or a return after 30 minutes) and the seen cards. */
    @Inject lateinit var guidance: GuidanceRepository

    /** Voice calls ring and go on whatever screen is open. */
    @Inject lateinit var callManager: CallManager

    /**
     * App-wide [ToastController]. Survives configuration changes via the
     * Activity instance. Feature view-models can grab the same instance
     * via the Hilt-provided `ToastControllerEntryPoint` (or be passed it
     * directly through a singleton DI binding once we DI-wire it).
     */
    private val toastController = ToastController()

    override fun onCreate(savedInstanceState: Bundle?) {
        // Restore the normal app theme immediately after the branded launch screen.
        setTheme(R.style.Theme_Pantopus)
        super.onCreate(savedInstanceState)
        // First, so the copies are in memory before the first screens ask for them.
        savedCopyReadAhead.start()
        // Debug builds only: `PANTOPUS_DEBUG_TODAY=YYYY-MM-DD` sets the day the Mail tab's Christmas envelope and
        // Today's countdown read (TABCARD §6). A release build never reads the extra.
        if (BuildConfig.DEBUG) ChristmasToday.takeDebugDay(intent?.getStringExtra(ChristmasToday.DEBUG_EXTRA))
        // Debug builds only: `PANTOPUS_DEBUG_AREA_MAX_AGE=<seconds>` shortens the hour after which Today reads the
        // city's fix again (TABCARD §4). A release build never reads it.
        if (BuildConfig.DEBUG) TodayAreaStore.takeDebugMaxAge(intent?.getStringExtra(TodayAreaStore.DEBUG_MAX_AGE_EXTRA))
        // Debug builds only: `PANTOPUS_DEBUG_GUIDANCE=<card id>` shows that guidance card at once (spec §8). A release
        // build never reads it.
        if (BuildConfig.DEBUG) GuidanceDebug.take(intent?.getStringExtra(GuidanceDebug.EXTRA))
        // Debug builds only: `PANTOPUS_DEBUG_HOME_RECORD=lookup|member|owner` answers the home record page from the
        // design's sample answers. A release build never reads it.
        if (BuildConfig.DEBUG) HomeRecordFixtures.take(intent?.getStringExtra(HomeRecordFixtures.EXTRA))
        enableEdgeToEdge()
        secureWindowController.bind(this)
        storeSync.start()
        plansFeature.start()
        momentsFeature.start()
        pulseReinvented.start()
        takenCare.start()
        businessMap.start()
        publicScheduling.start()
        postcardWidget.start()
        guidance.start()
        callManager.start()
        observeAppLockPrivacyHold()
        lifecycleScope.launch {
            authRepository.state.collect { state ->
                pilotEvents.authChanged()
                // Signed out: the share sheet offers nobody's name, places or chats (ShareInActivity).
                if (state is AuthRepository.State.SignedOut) ShareInAccountStore.clear(applicationContext)
            }
        }
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                // The value present on start is skipped: onStart already asked for a reconnect.
                networkMonitor.isOnline.drop(1).filter { it }.collect { socketManager.reconnectNow() }
            }
        }
        // The Moments tab's dot looks again every 5 minutes while the app is open (each return to the app reads it at
        // once, with the flag).
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                while (true) {
                    delay(MOMENTS_DOT_EVERY_MS)
                    momentsDot.read()
                }
            }
        }
        // A recreated Activity retains its navigation/ViewModel state. Replaying the
        // launch link would replace that screen and discard its in-progress input.
        // That holds after a configuration change and after the process was stopped in
        // the background too (saved state comes back, with the link that started the
        // Activity, which was routed then). A first launch still routes it; a link that
        // arrives while the Activity is restored comes through onNewIntent.
        if (savedInstanceState == null) {
            forwardDeepLink(intent)
            // A link tapped on the web before the install arrives once, through Google Play's install referrer.
            InstallReferrerLink.openOnce(
                this,
                launchedFromLink = intent?.action == Intent.ACTION_VIEW && intent.data != null,
                debugReferrer = intent?.getStringExtra(DEBUG_INSTALL_REFERRER)?.takeIf { BuildConfig.DEBUG },
            )
        }
        setContent {
            PantopusTheme {
                // A camera cutout can be taller than the status bar (and move to
                // the side in landscape). Consume it here so every screen stays
                // clear of it without adding its own system-bar padding twice.
                // The app is always light: paint the band it leaves so a dark system
                // theme's window background never sits behind dark status-bar icons.
                // A tap or a scroll outside the text box puts the keyboard away, on every screen.
                val call = callManager.showing.collectAsStateWithLifecycle().value
                Column(
                    modifier =
                        Modifier
                            .closesKeyboardOnTapOrScroll()
                            .fillMaxSize()
                            // A screen on black (the Moments viewer and camera) paints the band its own color.
                            .background(CutoutBand.color ?: PantopusColors.appSurface)
                            .windowInsetsPadding(WindowInsets.displayCutout)
                            .clipToBounds(),
                ) {
                    CallBar()
                    // Under a call's bar the pages start below it, so it never lies over a Back or Close button.
                    val belowBar = if (call?.hasBar == true) Modifier.consumeWindowInsets(WindowInsets.statusBars) else Modifier
                    Box(Modifier.fillMaxWidth().weight(1f).then(belowBar)) {
                        PantopusNavHost()
                        ToastHost(controller = toastController)
                    }
                }
            }
        }
        // Android 13+ asks for notifications in the briefings notice after
        // sign-in, with the reason on screen (BriefingNotice), not at launch
        // before anyone has an account. As on iPhone. Token sync runs in onStart
        // either way.
    }

    override fun onStart() {
        super.onStart()
        // Foreground marker for chat-push suppression — a notification
        // for the on-screen conversation is skipped only while visible.
        activeChatThread.isForeground = true
        chatOutbox.foregrounded()
        socketManager.foregrounded()
        pilotEvents.enterForeground()
        appLockManager.appDidBecomeActive()
        storeSync.foregrounded()
        plansFeature.foregrounded()
        momentsFeature.foregrounded()
        pulseReinvented.foregrounded()
        takenCare.foregrounded()
        findingThings.refresh()
        yourWeek.refresh()
        homeWhileAway.refresh()
        dealSwitches.refresh()
        businessMap.foregrounded()
        publicScheduling.foregrounded()
        postcardWidget.foregrounded()
        guidance.foregrounded()
        launchPushTokenSync()
    }

    override fun onStop() {
        // `isChangingConfigurations` separates a real background from a
        // rotation / locale change / multi-window resize, which destroy and
        // recreate this Activity without the app ever leaving the foreground.
        // iOS sees no `.background` for those at all, so arming here would
        // lock the app in the user's hands on every rotation.
        appLockManager.appDidEnterBackground(isConfigurationChange = isChangingConfigurations)
        if (!isChangingConfigurations) {
            socketManager.backgrounded()
            pilotEvents.enterBackground()
            guidance.backgrounded()
            storeSync.backgrounded()
            chatOutbox.backgrounded()
        }
        activeChatThread.isForeground = false
        super.onStop()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (BuildConfig.DEBUG && intent.hasExtra(ChristmasToday.DEBUG_EXTRA)) {
            ChristmasToday.takeDebugDay(intent.getStringExtra(ChristmasToday.DEBUG_EXTRA))
        }
        if (BuildConfig.DEBUG && intent.hasExtra(GuidanceDebug.EXTRA)) GuidanceDebug.take(intent.getStringExtra(GuidanceDebug.EXTRA))
        if (BuildConfig.DEBUG && intent.hasExtra(HomeRecordFixtures.EXTRA)) {
            HomeRecordFixtures.take(intent.getStringExtra(HomeRecordFixtures.EXTRA))
        }
        if (BuildConfig.DEBUG && intent.hasExtra(TodayAreaStore.DEBUG_MAX_AGE_EXTRA)) {
            TodayAreaStore.takeDebugMaxAge(intent.getStringExtra(TodayAreaStore.DEBUG_MAX_AGE_EXTRA))
        }
        // Warm-start deep links (app already in memory).
        forwardDeepLink(intent)
        setIntent(intent)
    }

    private fun forwardReminderAction(
        intent: Intent,
        uri: Uri,
    ): Boolean {
        if (intent.getStringExtra(ReminderActionReceiver.ACTION) != ReminderActionReceiver.TASK_NOT_NOW) return false
        val recipient = intent.getStringExtra(ReminderActionReceiver.RECIPIENT)
        val session = intent.getStringExtra(ReminderActionReceiver.SESSION)
        val destination = DeepLinkRouter.resolve(uri) as? DeepLinkRouter.Destination.HomeTask
        if (recipient == null || session == null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return true
        if (destination == null || !destination.openDueDateEdit) return true
        // Existing encrypted pending-route storage binds the cold login replay. Called here, not from a lifecycle
        // coroutine: the router moves its own storage off the main thread, and a recreated Activity can't drop the link.
        DeepLinkRouter.handle(uri.toString(), expectedUserId = recipient)
        intent.removeExtra(ReminderActionReceiver.ACTION)
        lifecycleScope.launch {
            val hydrated = authRepository.state.first { it != AuthRepository.State.Unknown }
            if ((hydrated as? AuthRepository.State.SignedIn)?.user?.id != recipient) return@launch
            if (ReminderActionReceiver.sessionFingerprint(tokenStorage.sessionIdentity()) != session) return@launch
            pilotEvents.send(PilotEvents.Event.ReminderAction, mapOf("kind" to "task", "action" to "not_now"), recipient)
        }
        return true
    }

    private fun forwardDeepLink(intent: Intent?) {
        if (intent?.getBooleanExtra(ReminderActionReceiver.PUSH_OPEN, false) == true) {
            val pushType = intent.getStringExtra(ReminderActionReceiver.PUSH_TYPE)
            intent.removeExtra(ReminderActionReceiver.PUSH_OPEN)
            intent.removeExtra(ReminderActionReceiver.PUSH_TYPE)
            // Any app can start MainActivity with these extras; the app's own notifications
            // open it through the not-exported alias.
            val fromNotification = intent.component?.className == NOTIFICATION_OPEN
            // Task-history restoration can retain the original notification intent.
            // It is an organic return, not another response to that notification.
            if (fromNotification && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) {
                pilotEvents.notificationOpened(pushType)
            }
        }
        val uri = intent?.data ?: return
        if (intent.action != Intent.ACTION_VIEW) return
        // Browser OAuth callbacks belong to the in-flight sign-in attempt,
        // not the router. Mirrors iOS `PantopusApp`'s
        // `guard !AuthManager.isOAuthCallback(url) else { return }`.
        if (OAuthSessionStore.isOAuthCallback(uri)) {
            OAuthSessionStore.deliver(uri)
            return
        }
        // Back from the site a link is on: for the piece editor, which is still open underneath.
        if (LinkProofReturns.isReturn(uri)) {
            if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) LinkProofReturns.deliver(uri)
            return
        }
        val handled =
            forwardProfileLink(intent, uri) || forwardWebOnlyLink(intent, uri) || forwardOpenLink(intent, uri) ||
                forwardReminderAction(intent, uri) || forwardAccountScopedPush(intent, uri)
        if (!handled) DeepLinkRouter.handle(uri)
    }

    /**
     * A person's own address (`https://pantopus.com/<username>`): their profile in the app for someone signed in, else
     * the web's page ([ProfileWebLink]). A cold start waits for the saved session first. True when [uri] is such a link.
     */
    private fun forwardProfileLink(
        intent: Intent,
        uri: Uri,
    ): Boolean {
        val username = ProfileWebLink.username(uri) ?: return false
        val fromHistory = intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
        profileLink?.cancel()
        profileLink =
            lifecycleScope.launch {
                val state = authRepository.state.first { it != AuthRepository.State.Unknown }
                when {
                    state is AuthRepository.State.SignedIn && ProfileWebLink.isPerson(username, userSocial) ->
                        DeepLinkRouter.handle(ProfileWebLink.inApp(username, uri))
                    !fromHistory -> WebLinkFallback.open(this@MainActivity, uri)
                }
            }
        return true
    }

    /**
     * A pantopus.com page the app has no screen for opens in the browser, except on a
     * relaunch from Recents, which is a return to the app. True when [uri] is such a page.
     */
    private fun forwardWebOnlyLink(
        intent: Intent,
        uri: Uri,
    ): Boolean {
        if (!WebLinkFallback.isWebOnly(uri)) return false
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) WebLinkFallback.open(this, uri)
        return true
    }

    /**
     * A plan's one link for everyone (`https://…/plan-link/<id>?open=…`, Plans for the holidays, contract 6.9): someone
     * signed in answers it in the app as themselves; signed out it opens the web's page, where a guest answers without
     * an account. A cold start waits for the saved session first. True when [uri] is such a link.
     */
    private fun forwardOpenLink(
        intent: Intent,
        uri: Uri,
    ): Boolean {
        if (!DeepLinkRouter.opensOnlySignedIn(uri)) return false
        val fromHistory = intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
        lifecycleScope.launch {
            val state = authRepository.state.first { it != AuthRepository.State.Unknown }
            when {
                state is AuthRepository.State.SignedIn -> DeepLinkRouter.handle(uri)
                !fromHistory -> WebLinkFallback.open(this@MainActivity, uri)
            }
        }
        return true
    }

    /** A chat, brief or nudge opens only for its recipient; signed out, it waits for that account's sign-in. */
    private fun forwardAccountScopedPush(
        intent: Intent,
        uri: Uri,
    ): Boolean {
        val recipient = intent.getStringExtra(ASSISTANT_RECIPIENT) ?: return false
        intent.removeExtra(ASSISTANT_RECIPIENT)
        DeepLinkRouter.handle(uri.toString(), expectedUserId = recipient)
        return true
    }

    /**
     * Hold `FLAG_SECURE` for as long as the signed-in user has app lock on,
     * so the recents thumbnail (and screenshots) can't leak their account.
     * This is Android's counterpart to iOS's `AppSwitcherPrivacyOverlay`,
     * which iOS draws before the app-switcher snapshot under the same
     * condition — `AppLockManager.preferenceEnabled` is only ever true for a
     * configured (signed-in) user who turned the lock on.
     */
    private fun observeAppLockPrivacyHold() {
        lifecycleScope.launch {
            appLockManager.preferenceEnabled.collect { enabled ->
                secureWindowController.setPrivacyHold(enabled)
            }
        }
    }

    private fun launchPushTokenSync() {
        lifecycleScope.launch {
            val outcome = pushTokenSyncer.syncIfNeeded()
            Timber.d("Push token sync outcome=$outcome")
            // Cards on the lock screen (an order's, a task's) catch up on what they missed.
            liveCards.resume()
        }
    }

    companion object {
        /** The manifest's not-exported alias of this activity that notification taps open. */
        const val NOTIFICATION_OPEN = "app.pantopus.android.NotificationOpen"

        /** Debug builds only: a stand-in for Google Play's install referrer, for checks on a fresh install. */
        private const val DEBUG_INSTALL_REFERRER = "pantopus.debug.install_referrer"

        /** How often the Moments tab's dot is read while the app is open (Moments brief E2: at most every 5 minutes). */
        private const val MOMENTS_DOT_EVERY_MS = 5 * 60 * 1000L
    }
}
