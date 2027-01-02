package app.pantopus.android.ui.navigation

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.painterResource
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.R
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.core.routing.PendingDeepLinkStore
import app.pantopus.android.core.security.AppLockHost
import app.pantopus.android.core.security.StepUpHost
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.ui.components.AiNoticeHost
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.guidance.GuidanceRoot
import app.pantopus.android.ui.screens.RootViewModel
import app.pantopus.android.ui.screens.auth.AuthNavHost
import app.pantopus.android.ui.screens.auth.ContinueAsScreen
import app.pantopus.android.ui.screens.inbox.items.SendInChatHost
import app.pantopus.android.ui.screens.profile.NamePromptHost
import app.pantopus.android.ui.screens.root.ProvideScrollAwayHeaders
import app.pantopus.android.ui.screens.root.RootTabScreen
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext

/**
 * Takes the link parked through sign-in and opens it, as one step; true when there was one. The effect that calls
 * this restarts when the signed-in profile changes, and a restart between the take and the open would lose the link.
 */
private suspend fun openParkedLink(userId: String): Boolean {
    val parked = withContext(NonCancellable) { PendingDeepLinkStore.takeAsync(userId = userId) }
    if (parked != null) DeepLinkRouter.handleArrival(parked)
    return parked != null
}

/** Mirrors iOS `auth.welcomeBackToast`; present only while the toast is up. */
const val WELCOME_BACK_TOAST_TAG = "auth.welcomeBackToast"

/**
 * Top-level dispatcher — cross-fades between splash / signed-out auth nav /
 * the L2 "Continue as …" card / signed-in root tab container based on
 * [AuthRepository.State]. The signed-out branch hosts its own NavController
 * via [AuthNavHost] so P4/P5 stubs (sign up, forgot, reset, verify, error)
 * are reachable from Login.
 *
 * Persistent login (design §9): `Resumable` renders [ContinueAsScreen];
 * `ON_START` runs the proactive refresh; a security / expiry sign-out opens
 * the front door on the login screen; the signed-in branch mounts
 * [StepUpHost] so destructive actions can run a step-up.
 */
@Composable
fun PantopusNavHost(viewModel: RootViewModel = hiltViewModel()) {
    val authState by viewModel.authState.collectAsStateWithLifecycle()
    val sessionEndReason by viewModel.sessionEndReason.collectAsStateWithLifecycle()
    var previousAuth by remember { mutableStateOf<AuthRepository.State?>(null) }
    val lifecycleOwner = LocalLifecycleOwner.current
    val toastController = remember { ToastController() }
    val shownToast by toastController.current.collectAsStateWithLifecycle()

    // Design §7.2 — every foreground pass refreshes an about-to-expire token
    // before the first request can 401.
    DisposableEffect(lifecycleOwner) {
        val observer =
            LifecycleEventObserver { _, event ->
                if (event == Lifecycle.Event.ON_START) viewModel.onAppStart()
            }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    LaunchedEffect(authState) {
        viewModel.syncAppLock(authState)
        val prev = previousAuth
        previousAuth = authState
        // L2 → signed in: "Welcome back, Ying" (design §3 state B).
        if (authState is AuthRepository.State.SignedIn && prev is AuthRepository.State.Resumable) {
            val name = prev.hint.displayName?.takeIf { it.isNotBlank() }
            toastController.success(if (name != null) "Welcome back, $name" else "Welcome back")
        }
        // Workstream 1.4 — one-shot replay of a deferred content deep link
        // into DeepLinkRouter so RootTabScreen consumers navigate.
        val signedIn = authState as? AuthRepository.State.SignedIn
        if (signedIn != null && prev !is AuthRepository.State.SignedIn) {
            val openedParked = openParkedLink(signedIn.user.id)
            // After the take: a link stashed during launch asks for the login screen from the storage lane.
            DeepLinkRouter.acknowledgeLoginPresentation()
            if (!openedParked && (prev is AuthRepository.State.SignedOut || prev is AuthRepository.State.Resumable)) {
                // Signing in or up (not a session restored at launch) may also open a household invitation emailed
                // to this address before it had an account, else a plan invitation.
                val homeInvite = viewModel.unopenedHomeInvite()
                if (homeInvite != null) {
                    DeepLinkRouter.handle("/invite/$homeInvite")
                } else {
                    viewModel.unopenedPlanInvite()?.let { planId -> DeepLinkRouter.handle("/plans/$planId") }
                }
            }
        }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        AnimatedContent(
            targetState = authState,
            transitionSpec = { fadeIn() togetherWith fadeOut() },
            label = "pantopus-auth-state",
            contentKey = ::authContentKey,
        ) { state ->
            when (state) {
                AuthRepository.State.Unknown -> SplashScreen()
                // A session that ended for a security reason (or expired)
                // lands on the login screen so the banner is seen — not on
                // the Place funnel.
                AuthRepository.State.SignedOut -> PlaceLaunchHost(openAuth = sessionEndReason != null)
                // L2 "Continue as Ying" + BiometricPrompt -> AuthRepository.resume.
                is AuthRepository.State.Resumable -> ContinueAsScreen()
                is AuthRepository.State.SignedIn ->
                    AppLockHost(
                        manager = viewModel.appLockManager,
                        isSignedIn = true,
                        onSignOut = { viewModel.signOutFromAppLock() },
                    ) {
                        // The tabs' headers slide away while a page scrolls down (founder request 2026-11-07).
                        // The guidance cards for new users (founder 2026-11-16) sit over the tabs.
                        ProvideScrollAwayHeaders { GuidanceRoot(content = { RootTabsWhenOrdered() }) }
                        // One-time "What should we call you?" for an account with no name.
                        NamePromptHost(userId = state.user.id)
                        // Step-up coordinator (device_key biometric / password
                        // sheet) for the 403 STEP_UP_REQUIRED interceptor and
                        // the Devices / delete-account flows.
                        StepUpHost(coordinator = viewModel.stepUpCoordinator)
                        // Who runs Pantopus AI, before its first use on any screen.
                        AiNoticeHost()
                    }
            }
        }
        ToastHost(
            controller = toastController,
            modifier = if (shownToast != null) Modifier.testTag(WELCOME_BACK_TOAST_TAG) else Modifier,
        )
    }
}

/**
 * Launch opens on the saved account and the profile read replaces it a moment later: a fresher copy of the same
 * account keeps the signed-in screens (their navigation and state) instead of cross-fading to a rebuilt copy. Another
 * state or another account still cross-fades.
 */
private fun authContentKey(state: AuthRepository.State): Any =
    (state as? AuthRepository.State.SignedIn)?.let { "signed-in:${it.user.id}" } ?: state

/**
 * The signed-out front door: the Place launch funnel, with the existing
 * auth flow shown over it for sign-in / account creation (W6). Once the
 * session flips to signed-in, the parent swaps in [RootTabScreen] and the
 * stashed place is saved by [HomeTabHostViewModel].
 */
@Composable
private fun PlaceLaunchHost(openAuth: Boolean = false) {
    // Saveable: rotating or switching dark mode recreates the activity, and the
    // person stays on the sign-in or sign-up screen they were using.
    var showAuth by rememberSaveable { mutableStateOf(openAuth) }
    // Continue after the address preview opens Create account; Sign in opens Log in.
    var startOnSignUp by rememberSaveable { mutableStateOf(false) }
    // Log in opened because a session ended stands alone, as on iPhone: no X and no Back to the funnel.
    var overFunnel by rememberSaveable { mutableStateOf(!openAuth) }
    val prefersLogin by DeepLinkRouter.prefersLoginPresentation.collectAsStateWithLifecycle()
    val backToPreview = {
        showAuth = false
        startOnSignUp = false
    }

    // Persistent login: a session-end banner is pending → show the login
    // screen (which renders + consumes it) instead of the Place funnel.
    LaunchedEffect(openAuth) {
        if (openAuth) {
            showAuth = true
            overFunnel = false
        }
    }

    // Workstream 1.4 — RN AuthGate parity: a deferred protected (or
    // auth-owned) deep link auto-presents the existing Sign-in path
    // without replacing the Place funnel underneath.
    //
    // The trigger is [DeepLinkRouter.prefersLoginPresentation], NOT the
    // presence of a stashed link. The stash survives process death for 24h,
    // so keying off it would force Sign-in over the Place funnel on every
    // launch after a link the user chose not to sign in for. A link that
    // arrives during this process — including the one that cold-started the
    // app — always sets the flag before this host composes, and the stash is
    // still replayed by the sign-in transition above whenever it happens.
    LaunchedEffect(prefersLogin) {
        if (prefersLogin) {
            showAuth = true
            DeepLinkRouter.acknowledgeLoginPresentation()
        }
    }

    if (showAuth) {
        AuthNavHost(
            startOnSignUp = startOnSignUp,
            onClose = if (overFunnel) backToPreview else null,
        )
    } else {
        app.pantopus.android.ui.screens.place.launch.PlaceLaunchScreen(
            onSignIn = {
                startOnSignUp = false
                showAuth = true
            },
            onCreateAccount = {
                startOnSignUp = true
                showAuth = true
            },
        )
    }
}

/**
 * Launch-time splash while we hydrate the session from DataStore.
 * Mirrors the system launch screen: centered white waving octopus on Pantopus Red
 * (light mode) or pure black (dark mode), with no text or spinner.
 */
@Composable
private fun SplashScreen() {
    Box(
        modifier =
            Modifier
                .fillMaxSize()
                .background(colorResource(id = R.color.pantopus_launch_background)),
        contentAlignment = Alignment.Center,
    ) {
        Image(
            painter = painterResource(id = R.drawable.pantopus_launch_mark),
            contentDescription = "Loading Pantopus",
            contentScale = ContentScale.Fit,
            modifier = Modifier.fillMaxSize(),
        )
    }
}

/**
 * The signed-in tabs, made once their order is known (founder, 2026-11-30). An account this phone doesn't know yet
 * (right after signing up, or signing in here for the first time) shows the splash until its homes and its "Pulse,
 * reinvented" switch have answered, at most [app.pantopus.android.data.homes.RootTabOrder.ORDER_WAIT_MILLIS], so the
 * bar is made in its order from the start and never moves. Every other launch makes the tabs at once. As on iPhone.
 */
@Composable
private fun RootTabsWhenOrdered() {
    val order: app.pantopus.android.ui.screens.root.RootTabOrderViewModel = hiltViewModel()
    var waiting by rememberSaveable { mutableStateOf(order.waitsForOrder()) }
    if (waiting) {
        SplashScreen()
        LaunchedEffect(Unit) {
            order.awaitOrder()
            waiting = false
        }
    } else {
        RootTabScreen()
        SendInChatHost()
    }
}
