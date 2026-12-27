@file:Suppress("LongMethod")

package app.pantopus.android.ui.screens.auth

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.ui.components.ClosesKeyboardOnNavigation
import app.pantopus.android.ui.screens.auth.auth_error.AuthErrorScreen
import app.pantopus.android.ui.screens.auth.forgot_password.ForgotPasswordScreen
import app.pantopus.android.ui.screens.auth.set_password.SetNewPasswordScreen
import app.pantopus.android.ui.screens.auth.set_password.SetNewPasswordViewModel
import app.pantopus.android.ui.screens.auth.sign_up.SignUpScreen
import app.pantopus.android.ui.screens.auth.sign_up.SignUpViewModel
import app.pantopus.android.ui.screens.auth.verify_email.VerifyEmailScreen
import app.pantopus.android.ui.screens.auth.verify_email.VerifyEmailViewModel
import app.pantopus.android.ui.screens.settings.legal.LegalContentScreen
import app.pantopus.android.ui.screens.settings.legal.LegalDocument
import app.pantopus.android.ui.screens.status.verify_email.VerifyEmailLandingScreen
import app.pantopus.android.ui.screens.status.verify_email.VerifyEmailLandingViewModel
import app.pantopus.android.ui.theme.PantopusColors

/**
 * Nav graph rooted at [AuthRoutes.LOGIN] for the signed-out experience.
 * Mirrors iOS `LoginView`'s `NavigationStack` + `navigationDestination`.
 *
 * P4 wires Login → SignUp / Forgot, and SignUp success → VerifyEmail
 * (since the backend currently hard-gates `/login` until verified —
 * see `docs/mobile/auth-backend-contracts.md`). P5 wires the Verify /
 * Reset deep links and the inline AuthError destination.
 *
 * The address preview's Continue opens Create account first ([startOnSignUp]),
 * and Log in is put under any screen it leads to, as when Create account is
 * reached from Log in. Over the Place funnel ([onClose]) the graph's first
 * screen goes back to the preview: Log in's X, Create account's X when
 * Continue opened it, and system Back on either. Screens pushed from them
 * keep their own close or back.
 */
@Composable
fun AuthNavHost(
    startOnSignUp: Boolean = false,
    onClose: (() -> Unit)? = null,
) {
    val navController = rememberNavController()
    ClosesKeyboardOnNavigation(navController)
    val pendingDeepLink by DeepLinkRouter.pending.collectAsStateWithLifecycle()
    val currentEntry by navController.currentBackStackEntryAsState()
    // Kept while this phone is signing up or in, in memory only: the address typed at sign-in for "Forgot password?",
    // and the form that was sent, for "Change email".
    var typedEmail by remember { mutableStateOf("") }
    var signedUpForm by remember { mutableStateOf<SignUpViewModel.UiState?>(null) }

    // Without this, Back on the first screen closes the app. NavHost's own Back still pops the screens above it.
    BackHandler(enabled = onClose != null && currentEntry != null && navController.previousBackStackEntry == null) {
        onClose?.invoke()
    }

    // Pull auth deep links (reset / verify / join-invite) off DeepLinkRouter
    // and push them onto the nav stack. Anything else stays pending for the
    // signed-in tab tree to consume after sign-in.
    LaunchedEffect(pendingDeepLink) {
        when (val pending = pendingDeepLink) {
            is DeepLinkRouter.Destination.ResetPassword -> {
                DeepLinkRouter.consume()
                navController.putLogInFirst()
                navController.navigate(AuthRoutes.resetPassword(pending.token)) {
                    popUpTo(AuthRoutes.LOGIN)
                }
            }
            is DeepLinkRouter.Destination.VerifyEmail -> {
                // The email's deep link always carries a token → land on the
                // §1B-2 post-tap landing, not the pre-tap "we sent you a link"
                // surface (which sign-up reaches with no token).
                DeepLinkRouter.consume()
                navController.putLogInFirst()
                navController.navigate(
                    AuthRoutes.verifyEmailLanding(email = pending.email, token = pending.token),
                ) {
                    popUpTo(AuthRoutes.LOGIN)
                }
            }
            is DeepLinkRouter.Destination.JoinInvite -> {
                // A referral link opened by a signed-out visitor. RN replaces
                // the login redirect with `/(auth)/register?invite_code=CODE`
                // (`src/app/_layout.tsx:76`), so land straight on Create
                // account with the code carried into the form.
                DeepLinkRouter.consume()
                navController.putLogInFirst()
                navController.navigate(AuthRoutes.signUp(pending.code)) {
                    popUpTo(AuthRoutes.LOGIN)
                }
            }
            else -> Unit
        }
    }

    // The app draws edge to edge (MainActivity.enableEdgeToEdge). The signed-in
    // tabs get their system-bar insets from the root Scaffold; the signed-out
    // screens get them here, so no top bar or bottom button sits under a bar.
    NavHost(
        navController = navController,
        startDestination = if (startOnSignUp) AuthRoutes.SIGN_UP_PATTERN else AuthRoutes.LOGIN,
        modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).systemBarsPadding(),
    ) {
        composable(
            route = AuthRoutes.LEGAL_PATTERN,
            arguments = listOf(navArgument(AuthRoutes.LEGAL_DOCUMENT_KEY) { type = NavType.StringType }),
        ) { entry ->
            val rowId = entry.arguments?.getString(AuthRoutes.LEGAL_DOCUMENT_KEY).orEmpty()
            LegalContentScreen(
                document = LegalDocument.entries.firstOrNull { it.rowId == rowId } ?: LegalDocument.Terms,
                onBack = { navController.popBackStack() },
            )
        }
        composable(AuthRoutes.LOGIN) {
            Box(modifier = Modifier.fillMaxSize()) {
                LoginScreen(
                    onOpenLegal = { document -> navController.navigate(AuthRoutes.legal(document.rowId)) },
                    onNavigateToSignUp = { navController.navigate(AuthRoutes.signUp()) },
                    onNavigateToForgotPassword = { email ->
                        typedEmail = email
                        navController.navigate(AuthRoutes.FORGOT_PASSWORD)
                    },
                    onNavigateToVerifyEmail = { navController.navigate(AuthRoutes.verifyEmail()) },
                    onNavigateToResetPassword = { token ->
                        navController.navigate(AuthRoutes.resetPassword(token))
                    },
                    onNavigateToAuthError = { navController.navigate(AuthRoutes.AUTH_ERROR) },
                )
                onClose?.let { BackToPreviewButton(onClose = it, modifier = Modifier.align(Alignment.TopEnd)) }
            }
        }
        composable(
            route = AuthRoutes.SIGN_UP_PATTERN,
            arguments =
                listOf(
                    navArgument(SignUpViewModel.INVITE_CODE_KEY) {
                        type = NavType.StringType
                        nullable = true
                        defaultValue = null
                    },
                ),
        ) {
            SignUpScreen(
                onClose = {
                    if (navController.previousBackStackEntry == null) onClose?.invoke() else navController.popBackStack()
                },
                onOpenLegal = { document -> navController.navigate(AuthRoutes.legal(document.rowId)) },
                onLogIn = {
                    navController.putLogInFirst()
                    navController.popBackStack(AuthRoutes.LOGIN, inclusive = false)
                },
                form = signedUpForm,
                onSuccess = { email, form ->
                    signedUpForm = form
                    // Backend hard-gates login on email_confirmed_at today
                    // (see docs/mobile/auth-backend-contracts.md
                    // §"Backend gap"). Route the user to verify-email so
                    // they can finish onboarding. We hand it the email so
                    // the body copy + resend CTA render correctly.
                    navController.putLogInFirst()
                    navController.navigate(AuthRoutes.verifyEmail(email = email)) {
                        popUpTo(AuthRoutes.LOGIN)
                    }
                },
            )
        }
        composable(AuthRoutes.FORGOT_PASSWORD) {
            ForgotPasswordScreen(onBack = { navController.popBackStack() }, typedEmail = typedEmail)
        }
        composable(
            route = AuthRoutes.RESET_PASSWORD_PATTERN,
            arguments = listOf(navArgument(SetNewPasswordViewModel.TOKEN_KEY) { type = NavType.StringType }),
        ) { entry ->
            val token = entry.arguments?.getString(SetNewPasswordViewModel.TOKEN_KEY).orEmpty()
            SetNewPasswordScreen(
                token = token,
                onBack = { navController.popBackStack() },
                onContinue = {
                    navController.popBackStack(AuthRoutes.LOGIN, inclusive = false)
                },
            )
        }
        composable(
            route = AuthRoutes.VERIFY_EMAIL_PATTERN,
            arguments =
                listOf(
                    navArgument(VerifyEmailViewModel.EMAIL_KEY) {
                        type = NavType.StringType
                        nullable = true
                        defaultValue = null
                    },
                    navArgument(VerifyEmailViewModel.TOKEN_KEY) {
                        type = NavType.StringType
                        nullable = true
                        defaultValue = null
                    },
                ),
        ) { entry ->
            // Login's view-model lives on its own back-stack entry; "Already confirmed?"
            // hands it the email so the person only types their password.
            val loginEntry = remember(entry) { navController.getBackStackEntry(AuthRoutes.LOGIN) }
            val loginViewModel: LoginViewModel = hiltViewModel(loginEntry)
            VerifyEmailScreen(
                onDone = {
                    navController.popBackStack(AuthRoutes.LOGIN, inclusive = false)
                },
                onChangeEmail = { _ ->
                    navController.navigate(AuthRoutes.signUp()) {
                        popUpTo(AuthRoutes.LOGIN)
                    }
                },
                onConfirmed = { email ->
                    loginViewModel.onEmailConfirmed(email)
                    navController.popBackStack(AuthRoutes.LOGIN, inclusive = false)
                },
            )
        }
        composable(
            route = AuthRoutes.VERIFY_EMAIL_LANDING_PATTERN,
            arguments =
                listOf(
                    navArgument(VerifyEmailLandingViewModel.EMAIL_KEY) {
                        type = NavType.StringType
                        nullable = true
                        defaultValue = null
                    },
                    navArgument(VerifyEmailLandingViewModel.TOKEN_KEY) {
                        type = NavType.StringType
                        nullable = true
                        defaultValue = null
                    },
                ),
        ) { entry ->
            // The same hand-off as "Already confirmed?" above: sign-in starts from the address that was just confirmed.
            val loginEntry = remember(entry) { navController.getBackStackEntry(AuthRoutes.LOGIN) }
            val loginViewModel: LoginViewModel = hiltViewModel(loginEntry)
            val confirmedEmail = entry.arguments?.getString(VerifyEmailLandingViewModel.EMAIL_KEY)
            val landingViewModel: VerifyEmailLandingViewModel = hiltViewModel()
            VerifyEmailLandingScreen(
                viewModel = landingViewModel,
                // No session after verification (backend revokes it). The phone
                // that signed up signs in with the password it was given;
                // otherwise Continue drops back to login to sign in.
                onContinue = {
                    landingViewModel.continueAfterConfirmation {
                        loginViewModel.onEmailConfirmed(confirmedEmail)
                        navController.popBackStack(AuthRoutes.LOGIN, inclusive = false)
                    }
                },
                onUseDifferentEmail = {
                    navController.navigate(AuthRoutes.signUp()) {
                        popUpTo(AuthRoutes.LOGIN)
                    }
                },
            )
        }
        composable(AuthRoutes.AUTH_ERROR) {
            AuthErrorScreen(
                onBack = { navController.popBackStack() },
            )
        }
    }
}

/**
 * Create account opened by the address preview's Continue is the graph's
 * first screen. The screens after it look up Log in's entry (the confirmed
 * email is handed to its view-model), so put Log in in its place first.
 */
private fun NavController.putLogInFirst() {
    if (runCatching { getBackStackEntry(AuthRoutes.LOGIN) }.isFailure) {
        navigate(AuthRoutes.LOGIN) {
            popUpTo(AuthRoutes.SIGN_UP_PATTERN) { inclusive = true }
        }
    }
}
