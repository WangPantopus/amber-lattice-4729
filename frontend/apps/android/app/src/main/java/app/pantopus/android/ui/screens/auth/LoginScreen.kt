@file:Suppress("LongMethod", "MagicNumber")

package app.pantopus.android.ui.screens.auth

import android.content.Intent
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.core.routing.PendingDeepLinkStore
import app.pantopus.android.data.auth.AccountHint
import app.pantopus.android.data.auth.OAuthBrowserCommand
import app.pantopus.android.data.auth.OAuthProvider
import app.pantopus.android.data.auth.OAuthSessionStore
import app.pantopus.android.ui.components.AvatarWithIdentityRing
import app.pantopus.android.ui.components.IdentityPillar
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.screens.auth.sign_up.ErrorBanner
import app.pantopus.android.ui.screens.settings.legal.LegalDocument
import app.pantopus.android.ui.theme.MarkVariant
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusLockup
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

object LoginScreenTags {
    const val ROOT = "loginScreen"
    const val EMAIL_FIELD = "loginEmailField"
    const val PASSWORD_FIELD = "loginPasswordField"
    const val PASSWORD_VISIBILITY_TOGGLE = "loginPasswordVisibilityToggle"
    const val SUBMIT_BUTTON = "loginSubmitButton"
    const val ERROR_BANNER = "loginErrorBanner"
    const val ERROR_MESSAGE = "loginErrorMessage"
    const val FORGOT_PASSWORD_LINK = "loginForgotPasswordLink"
    const val CREATE_ACCOUNT_LINK = "loginCreateAccountLink"
    const val RESEND_VERIFICATION_BUTTON = "loginResendVerificationButton"
    const val INFO_BANNER = "loginInfoBanner"

    /** What a shared link opened before signing in will show afterwards ("…the plan you were sent"). */
    const val WAITING_LINK = "loginWaitingLink"
    const val GOOGLE_BUTTON = "loginGoogleButton"
    const val APPLE_BUTTON = "loginAppleButton"
    const val LEGAL_TERMS_LINE = "loginLegalTermsLine"

    /** The "Or continue with" rule between the email form and the OAuth buttons. */
    const val METHOD_SEPARATOR = "loginMethodSeparator"

    /** Persistent login — the security / expiry sign-out banner. */
    const val SESSION_END_BANNER = "loginSessionEndBanner"
    const val SESSION_END_BANNER_DISMISS = "loginSessionEndBannerDismiss"

    /** Persistent login — remembered-account header ("Welcome back, Ying · y•••@…") + "Not you?". */
    const val REMEMBERED_ACCOUNT = "loginRememberedAccount"
    const val REMEMBERED_ACCOUNT_FORGET = "loginRememberedAccountForget"

    /** Over the Place funnel, the X back to the address preview (the same identifier as iPhone's). */
    const val DISMISS_LOGIN = "place.launch.dismissLogin"
}

/**
 * Redesigned log-in surface — mirrors `auth-frames.jsx` frame 1 (default)
 * and frame 6 (inline error banner on submit failure). Email form plus
 * browser-based Google / Apple OAuth.
 */
@Composable
fun LoginScreen(
    viewModel: LoginViewModel = hiltViewModel(),
    onOpenLegal: (LegalDocument) -> Unit = {},
    onNavigateToSignUp: () -> Unit = {},
    onNavigateToForgotPassword: () -> Unit = {},
    onNavigateToVerifyEmail: () -> Unit = {},
    onNavigateToResetPassword: (String) -> Unit = {},
    onNavigateToAuthError: () -> Unit = {},
) {
    // Suppress unused-parameter detekt — these are part of the nav contract
    // documented on `AuthNavHost`, even if Login itself wires only signup
    // / forgot / submit. P5 wires the remaining destinations.
    @Suppress("UNUSED_VARIABLE")
    val unusedNavCallbacks =
        listOf(
            onNavigateToVerifyEmail,
            onNavigateToResetPassword,
            onNavigateToAuthError,
        )

    val state by viewModel.uiState.collectAsStateWithLifecycle()
    var showPassword by remember { mutableStateOf(false) }
    // The keyboard's Next moves from the email to the password, and Go signs in.
    val passwordFocus = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
    val submit = { submitSignIn(state.canSubmit, focusManager, viewModel::signIn) }
    var accountToForget by remember { mutableStateOf<AccountHint?>(null) }
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current

    LaunchedEffect(Unit) {
        viewModel.browserAuth.collect { command ->
            when (command) {
                is OAuthBrowserCommand.Open -> openOAuthUrl(context, command.url)
            }
        }
    }

    DisposableEffect(lifecycleOwner) {
        val observer =
            LifecycleEventObserver { _, event ->
                when (event) {
                    Lifecycle.Event.ON_PAUSE -> viewModel.onHostPaused()
                    Lifecycle.Event.ON_RESUME -> viewModel.onHostResumed()
                    else -> Unit
                }
            }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .background(PantopusColors.appSurface)
                // Edge to edge, so the form makes room for the keyboard itself.
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Spacing.s5, vertical = Spacing.s10)
                .testTag(LoginScreenTags.ROOT),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        BrandLockup()
        Box(modifier = Modifier.height(40.dp))

        LoginHeader(arrivedConfirmed = state.arrivedConfirmed)

        Box(modifier = Modifier.height(Spacing.s5))

        LoginWaitingLinkNote()

        // Persistent login — "You were signed out for security. Sign in
        // again." (or plain expiry) shown once; dismiss / sign-in consumes it.
        state.sessionEndReason?.let { reason ->
            SessionEndBanner(
                reason = reason,
                onDismiss = viewModel::dismissSessionEndBanner,
                modifier = Modifier.fillMaxWidth().testTag(LoginScreenTags.SESSION_END_BANNER),
                dismissTag = LoginScreenTags.SESSION_END_BANNER_DISMISS,
            )
            Box(modifier = Modifier.height(Spacing.s3))
        }

        // Persistent login — L3: the most recent remembered account, whose
        // address the view model fills into the email field below.
        state.rememberedAccount?.let { hint ->
            RememberedAccountHeader(
                hint = hint,
                onForget = { accountToForget = hint },
            )
            Box(modifier = Modifier.height(Spacing.s3))
        }

        state.errorMessage?.let { error ->
            ErrorBanner(
                error = error,
                onDismiss = viewModel::clearError,
                modifier = Modifier.fillMaxWidth().testTag(LoginScreenTags.ERROR_BANNER),
            )
            Box(modifier = Modifier.height(Spacing.s3))
        }

        state.infoMessage?.let { info ->
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(Radii.md))
                        .background(PantopusColors.primary100)
                        .padding(Spacing.s3)
                        .testTag(LoginScreenTags.INFO_BANNER)
                        .semantics { liveRegion = LiveRegionMode.Polite },
                verticalAlignment = Alignment.Top,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Mail,
                    contentDescription = null,
                    size = Radii.xl,
                    tint = PantopusColors.primary600,
                )
                Text(
                    text = info,
                    style = PantopusTextStyle.small,
                    color = PantopusColors.appText,
                )
            }
            Box(modifier = Modifier.height(Spacing.s3))
        }

        EmailField(
            value = state.email,
            onChange = viewModel::onEmailChange,
            isError = state.errorMessage != null,
            onNext = { passwordFocus.requestFocus() },
        )
        Box(modifier = Modifier.height(Spacing.s3))
        PasswordFieldWithForgot(
            value = state.password,
            isVisible = showPassword,
            onVisibilityToggle = { showPassword = !showPassword },
            onChange = viewModel::onPasswordChange,
            onForgot = onNavigateToForgotPassword,
            isError = state.errorMessage != null,
            focusRequester = passwordFocus,
            onGo = submit,
        )

        Box(modifier = Modifier.height(Spacing.s5))

        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .height(48.dp)
                    .clip(RoundedCornerShape(Radii.lg))
                    .background(
                        if (state.canSubmit) PantopusColors.primary600 else PantopusColors.appBorderStrong,
                    ).clickable(enabled = state.canSubmit, onClick = submit)
                    .testTag(LoginScreenTags.SUBMIT_BUTTON)
                    .semantics { contentDescription = if (state.isLoading) "Signing in" else "Log in" },
            contentAlignment = Alignment.Center,
        ) {
            if (state.isLoading) {
                CircularProgressIndicator(
                    color = PantopusColors.appTextInverse,
                    strokeWidth = 2.dp,
                    modifier = Modifier.size(20.dp),
                )
            } else {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
                ) {
                    Text(
                        text = "Log in",
                        style = PantopusTextStyle.body.copy(fontWeight = FontWeight.SemiBold),
                        color = PantopusColors.appTextInverse,
                    )
                    PantopusIconImage(
                        icon = PantopusIcon.ArrowRight,
                        contentDescription = null,
                        size = Radii.xl,
                        tint = PantopusColors.appTextInverse,
                    )
                }
            }
        }

        // Unverified sign-in is a dead end without this: the backend 403s
        // with "Please verify your email before signing in."
        // (`backend/routes/users.js:1528`) and RN reveals the same link on
        // that error (`(auth)/login.tsx:190`).
        if (state.canResendVerification) {
            Box(modifier = Modifier.height(Spacing.s2))
            Box(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .height(44.dp)
                        .clickable(
                            enabled = !state.isResendingVerification && !state.isLoading,
                            onClick = viewModel::resendVerification,
                        ).testTag(LoginScreenTags.RESEND_VERIFICATION_BUTTON)
                        .semantics { contentDescription = "Resend verification email" },
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text =
                        if (state.isResendingVerification) {
                            "Sending verification…"
                        } else {
                            "Resend verification email"
                        },
                    style = PantopusTextStyle.small.copy(fontWeight = FontWeight.SemiBold),
                    color = PantopusColors.primary600,
                )
            }
        }

        Box(modifier = Modifier.height(Spacing.s5))

        // Password first, OAuth second — the separator marks the hand-off
        // between the two sign-in methods. Web draws a rule with a centred
        // "Or continue with"; this is the same treatment in Compose.
        AuthMethodSeparator()

        Box(modifier = Modifier.height(Spacing.s5))

        OAuthButtonGroup(
            isLoading = state.isLoading,
            onGoogle = { viewModel.signInWithOAuth(OAuthProvider.Google) },
            onApple = { viewModel.signInWithOAuth(OAuthProvider.Apple) },
            googleTag = LoginScreenTags.GOOGLE_BUTTON,
            appleTag = LoginScreenTags.APPLE_BUTTON,
            lastUsed = state.lastUsedOAuthProvider,
        )
        Box(modifier = Modifier.height(Spacing.s3))

        // Travels with the two buttons above it: the sentence describes
        // Google and Apple only, not the email form.
        AuthOAuthTermsLine(
            testTag = LoginScreenTags.LEGAL_TERMS_LINE,
            onOpenLegal = onOpenLegal,
        )

        Box(modifier = Modifier.height(Spacing.s4))

        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            Text(
                text = "New to Pantopus?",
                style = PantopusTextStyle.small,
                color = PantopusColors.appTextSecondary,
            )
            Text(
                text = "Create account",
                style = PantopusTextStyle.small.copy(fontWeight = FontWeight.SemiBold),
                color = PantopusColors.primary600,
                modifier =
                    Modifier
                        .clickable(onClick = onNavigateToSignUp)
                        .testTag(LoginScreenTags.CREATE_ACCOUNT_LINK),
            )
        }

        Box(modifier = Modifier.height(Spacing.s10))

        AuthTrustFooter()

        // Hidden a11y live region for legacy tests.
        state.errorMessage?.let {
            Text(
                text = it.message,
                modifier =
                    Modifier
                        .padding(PaddingValues(0.dp))
                        .testTag(LoginScreenTags.ERROR_MESSAGE)
                        .semantics { liveRegion = LiveRegionMode.Polite },
                color = PantopusColors.appText,
                fontSize = 1.sp,
            )
        }
    }

    accountToForget?.let { hint ->
        AlertDialog(
            onDismissRequest = { accountToForget = null },
            title = { Text("Remove this account from this device?") },
            text = {
                Text("You'll need to sign in again on this device. Your account itself is not deleted.")
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        accountToForget = null
                        viewModel.forgetRememberedAccount(hint.userId)
                    },
                    modifier = Modifier.testTag("loginRemoveAccountConfirm"),
                ) { Text("Remove account") }
            },
            dismissButton = {
                TextButton(
                    onClick = { accountToForget = null },
                    modifier = Modifier.testTag("loginRemoveAccountCancel"),
                ) { Text("Cancel") }
            },
        )
    }
}

/**
 * The rule between the two sign-in methods: email above, Google / Apple
 * below. Mirrors web's centred "Or continue with" divider
 * (`(auth)/login/page.tsx`) — a hairline through the middle with the label
 * sitting in the gap, not a heavy block.
 */
@Composable
private fun AuthMethodSeparator() {
    Row(
        modifier = Modifier.fillMaxWidth().testTag(LoginScreenTags.METHOD_SEPARATOR),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        HorizontalDivider(modifier = Modifier.weight(1f), color = PantopusColors.appBorder)
        Text(
            text = "Or continue with",
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextSecondary,
        )
        HorizontalDivider(modifier = Modifier.weight(1f), color = PantopusColors.appBorder)
    }
}

/** Shared Google / Apple buttons — tags/copy match iOS `OAuthButtonGroup`. */
@Composable
fun OAuthButtonGroup(
    isLoading: Boolean,
    onGoogle: () -> Unit,
    onApple: () -> Unit,
    googleTag: String,
    appleTag: String,
    modifier: Modifier = Modifier,
    /** Persistent login — the remembered account's last OAuth method gets a "Last used" pill. */
    lastUsed: OAuthProvider? = null,
) {
    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        OAuthButton(
            title = "Continue with Google",
            enabled = !isLoading,
            onClick = onGoogle,
            testTag = googleTag,
            lastUsed = lastUsed == OAuthProvider.Google,
        )
        OAuthButton(
            title = "Continue with Apple",
            enabled = !isLoading,
            onClick = onApple,
            testTag = appleTag,
            lastUsed = lastUsed == OAuthProvider.Apple,
        )
    }
}

@Composable
private fun OAuthButton(
    title: String,
    enabled: Boolean,
    onClick: () -> Unit,
    testTag: String,
    lastUsed: Boolean = false,
) {
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(48.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(
                    1.dp,
                    if (lastUsed) PantopusColors.primary600 else PantopusColors.appBorderStrong,
                    RoundedCornerShape(Radii.lg),
                ).clickable(enabled = enabled, onClick = onClick)
                .testTag(testTag)
                .semantics { contentDescription = if (lastUsed) "$title, last used" else title },
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = title,
            style = PantopusTextStyle.body.copy(fontWeight = FontWeight.SemiBold),
            color = PantopusColors.appText,
        )
        if (lastUsed) {
            Text(
                text = "Last used",
                style = PantopusTextStyle.caption.copy(fontWeight = FontWeight.SemiBold),
                color = PantopusColors.primary600,
                modifier =
                    Modifier
                        .align(Alignment.CenterEnd)
                        .padding(end = Spacing.s3)
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(PantopusColors.primary100)
                        .padding(horizontal = Spacing.s2, vertical = Spacing.s1),
            )
        }
    }
}

/**
 * Persistent login — the remembered-account strip above the form: avatar,
 * "Welcome back, Ying", masked email, and "Not you?" which forgets the
 * account on this device. The form below is filled in with the account's
 * address. Mirrors iOS `LoginView`'s remembered-account header.
 */
@Composable
private fun RememberedAccountHeader(
    hint: AccountHint,
    onForget: () -> Unit,
) {
    val name = hint.displayName?.takeIf { it.isNotBlank() } ?: "you"
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurfaceMuted)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .padding(Spacing.s3)
                .testTag(LoginScreenTags.REMEMBERED_ACCOUNT),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        AvatarWithIdentityRing(
            name = name,
            identity = IdentityPillar.Personal,
            ringProgress = 0f,
            imageUrl = hint.avatarUrl,
            size = Spacing.s10,
        )
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = "Welcome back, $name",
                style = PantopusTextStyle.body.copy(fontWeight = FontWeight.SemiBold),
                color = PantopusColors.appText,
            )
            hint.maskedEmail?.let { masked ->
                Text(
                    text = masked,
                    style = PantopusTextStyle.caption,
                    color = PantopusColors.appTextSecondary,
                )
            }
        }
        Text(
            text = "Not you?",
            style = PantopusTextStyle.caption.copy(fontWeight = FontWeight.SemiBold),
            color = PantopusColors.primary600,
            modifier =
                Modifier
                    .clickable(onClick = onForget)
                    .testTag(LoginScreenTags.REMEMBERED_ACCOUNT_FORGET)
                    .semantics { contentDescription = "Not you? Forget this account on this device" },
        )
    }
}

/**
 * Opens the authorization URL in Custom Tabs, falling back to any browser
 * that handles `ACTION_VIEW`.
 *
 * The browser is launched into the **caller's task** — no
 * `FLAG_ACTIVITY_NEW_TASK` — so the `pantopus://auth/callback` redirect
 * re-fronts the `singleTask` MainActivity sitting underneath it and the
 * browser goes away. A separate task would leave it stranded behind the app.
 *
 * Both launches are guarded: on a device with no browser at all,
 * `startActivity` throws `ActivityNotFoundException`, which would otherwise
 * escape the collecting `LaunchedEffect` and crash the app. Instead the
 * in-flight attempt is failed so the ViewModel surfaces a normal auth error,
 * mirroring iOS's `OAuthWebAuthenticationError.unableToStart`.
 */
internal fun openOAuthUrl(
    context: android.content.Context,
    url: String,
) {
    // The server's sign-in address opens only as a web page; anything else fails the attempt.
    val uri = ExternalLinks.webUri(url)
    if (uri == null) {
        OAuthSessionStore.failBrowserLaunch()
        return
    }
    val launched =
        runCatching {
            CustomTabsIntent.Builder()
                .setShowTitle(true)
                .build()
                .launchUrl(context, uri)
        }.recoverCatching {
            context.startActivity(Intent(Intent.ACTION_VIEW, uri))
        }.isSuccess
    if (!launched) {
        OAuthSessionStore.failBrowserLaunch()
    }
}

@Composable
private fun BrandLockup() {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        // Mark + wordmark at 36.dp holds the h1-sized wordmark the hero had.
        PantopusLockup(size = 36.dp, variant = MarkVariant.Light)
        Text(
            text = "Your home, verified.",
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextSecondary,
        )
    }
}

/**
 * Over the Place funnel, the X in Log in's top corner goes back to the address
 * preview, as on iPhone. [AuthNavHost] draws it over Log in only.
 */
@Composable
internal fun BackToPreviewButton(
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier =
            modifier
                .padding(end = Spacing.s4)
                .size(Spacing.s12)
                .clickable(role = Role.Button, onClick = onClose)
                .testTag(LoginScreenTags.DISMISS_LOGIN)
                .semantics { contentDescription = "Back to address preview" },
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(
            icon = PantopusIcon.X,
            contentDescription = null,
            size = 20.dp,
            tint = PantopusColors.appTextSecondary,
        )
    }
}

/** Right after confirming an email, this is someone new, not a return: the header says so. */
@Composable
private fun LoginHeader(arrivedConfirmed: Boolean) {
    Text(
        text = if (arrivedConfirmed) "EMAIL CONFIRMED" else "WELCOME BACK",
        style = PantopusTextStyle.overline,
        color = PantopusColors.primary600,
    )
    Box(modifier = Modifier.height(Spacing.s1))
    Text(
        text = if (arrivedConfirmed) "Log in to finish" else "Log in to Pantopus",
        style = PantopusTextStyle.h2,
        color = PantopusColors.appText,
        modifier = Modifier.semantics { heading() },
    )
    Box(modifier = Modifier.height(Spacing.s1))
    Text(
        text =
            if (arrivedConfirmed) {
                "Use the password you chose when you signed up."
            } else {
                "Pick up where you left off on your block."
            },
        style = PantopusTextStyle.small,
        color = PantopusColors.appTextSecondary,
    )
}

@Composable
private fun EmailField(
    value: String,
    onChange: (String) -> Unit,
    isError: Boolean,
    onNext: () -> Unit,
) {
    val borderColor = if (isError) PantopusColors.error else PantopusColors.appBorder
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Text(
            text = "Email",
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextSecondary,
        )
        Row(
            modifier =
                Modifier
                    .keepsKeyboard()
                    .fillMaxWidth()
                    .height(44.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.appSurface)
                    .border(1.dp, borderColor, RoundedCornerShape(Radii.md))
                    .padding(horizontal = Spacing.s3),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(
                icon = PantopusIcon.AtSign,
                contentDescription = null,
                size = Radii.xl,
                tint = PantopusColors.appTextSecondary,
            )
            BasicTextField(
                value = value,
                onValueChange = onChange,
                textStyle = PantopusTextStyle.body.copy(color = PantopusColors.appText),
                cursorBrush = SolidColor(PantopusColors.primary600),
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next),
                keyboardActions = KeyboardActions(onNext = { onNext() }),
                modifier =
                    Modifier
                        .weight(1f)
                        .onHardwareEnter(onNext)
                        .authAutofill(listOf(AuthAutofillKind.EmailAddress, AuthAutofillKind.Username), onChange)
                        .testTag(LoginScreenTags.EMAIL_FIELD)
                        .semantics { contentDescription = "Email address" },
                decorationBox = { inner ->
                    if (value.isEmpty()) {
                        Text(
                            text = "you@email.com",
                            style = PantopusTextStyle.body,
                            color = PantopusColors.appTextMuted,
                        )
                    }
                    inner()
                },
            )
        }
    }
}

/**
 * Log in from the button or the keyboard's Go. The keyboard closes so the result (or the error banner above
 * the fields) is in view; an incomplete form keeps it open.
 */
private fun submitSignIn(
    canSubmit: Boolean,
    focusManager: FocusManager,
    signIn: () -> Unit,
) {
    if (!canSubmit) return
    focusManager.clearFocus()
    signIn()
}

/**
 * A hardware keyboard's Enter runs [action] when the key comes back up, and both halves of the press stop
 * here. A field acts on Enter's key-down; once that moved focus (signing in clears it), the key-up landed on
 * the next focused control, so signing in also opened "Not you?"'s "Remove this account" dialog. The soft
 * keyboard's Next / Go still arrive as [KeyboardActions].
 */
private fun Modifier.onHardwareEnter(action: () -> Unit): Modifier =
    onPreviewKeyEvent { event ->
        if (event.key != Key.Enter && event.key != Key.NumPadEnter) return@onPreviewKeyEvent false
        if (event.type == KeyEventType.KeyUp) action()
        true
    }

@Suppress("LongParameterList")
@Composable
private fun PasswordFieldWithForgot(
    value: String,
    isVisible: Boolean,
    onVisibilityToggle: () -> Unit,
    onChange: (String) -> Unit,
    onForgot: () -> Unit,
    isError: Boolean,
    focusRequester: FocusRequester,
    onGo: () -> Unit,
) {
    val borderColor = if (isError) PantopusColors.error else PantopusColors.appBorder
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                text = "Password",
                style = PantopusTextStyle.caption,
                color = PantopusColors.appTextSecondary,
            )
            Text(
                text = "Forgot password?",
                style = PantopusTextStyle.caption.copy(fontWeight = FontWeight.SemiBold),
                color = PantopusColors.primary600,
                modifier =
                    Modifier
                        .clickable(onClick = onForgot)
                        .testTag(LoginScreenTags.FORGOT_PASSWORD_LINK),
            )
        }
        Row(
            modifier =
                Modifier
                    .keepsKeyboard()
                    .fillMaxWidth()
                    .height(44.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.appSurface)
                    .border(1.dp, borderColor, RoundedCornerShape(Radii.md))
                    .padding(horizontal = Spacing.s3),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Lock,
                contentDescription = null,
                size = Radii.xl,
                tint = PantopusColors.appTextSecondary,
            )
            BasicTextField(
                value = value,
                onValueChange = onChange,
                textStyle = PantopusTextStyle.body.copy(color = PantopusColors.appText),
                cursorBrush = SolidColor(PantopusColors.primary600),
                singleLine = true,
                visualTransformation =
                    if (isVisible) VisualTransformation.None else PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Go),
                keyboardActions = KeyboardActions(onGo = { onGo() }),
                modifier =
                    Modifier
                        .weight(1f)
                        .focusRequester(focusRequester)
                        .onHardwareEnter(onGo)
                        .authAutofill(listOf(AuthAutofillKind.Password), onChange)
                        .testTag(LoginScreenTags.PASSWORD_FIELD)
                        .semantics { contentDescription = "Password" },
                decorationBox = { inner ->
                    // Words, not dots: a dotted placeholder reads as a password already entered.
                    if (value.isEmpty()) {
                        Text(
                            text = "Enter your password",
                            style = PantopusTextStyle.body,
                            color = PantopusColors.appTextMuted,
                        )
                    }
                    inner()
                },
            )
            Box(
                modifier =
                    Modifier
                        .size(28.dp)
                        .clickable(onClick = onVisibilityToggle)
                        .testTag(LoginScreenTags.PASSWORD_VISIBILITY_TOGGLE)
                        .semantics {
                            contentDescription = if (isVisible) "Hide password" else "Show password"
                        },
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Eye,
                    contentDescription = null,
                    size = Radii.xl,
                    tint = PantopusColors.appTextSecondary,
                )
            }
        }
    }
}

/** Trust footer matching iOS `AuthTrustFooter`. */
@Composable
fun AuthTrustFooter() {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.ShieldCheck,
            contentDescription = null,
            size = Radii.lg,
            tint = PantopusColors.appTextSecondary,
        )
        Text(
            text = "Verified by address",
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextSecondary,
        )
    }
}

/**
 * A shared link opened before signing in waits in [PendingDeepLinkStore] and opens once the person is in. Say what it
 * is, so someone new who tapped a neighbor's plan doesn't meet a bare "Welcome back". Mirrors iOS `LoginWaitingLinkNote`.
 */
@Composable
private fun LoginWaitingLinkNote() {
    val parked by DeepLinkRouter.parkedArrivals.collectAsStateWithLifecycle()
    var text by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(parked) {
        text = waitingLinkLine(PendingDeepLinkStore.peekAsync())
    }
    val line = text ?: return
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.primary100)
                .padding(Spacing.s3)
                .testTag(LoginScreenTags.WAITING_LINK),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.Link,
            contentDescription = null,
            size = Radii.xl,
            tint = PantopusColors.primary600,
        )
        Text(text = line, style = PantopusTextStyle.small, color = PantopusColors.appText)
    }
    Box(modifier = Modifier.height(Spacing.s3))
}

/** The words for a link waiting in [PendingDeepLinkStore] ([path]), or null when none waits. */
internal fun waitingLinkLine(path: String?): String? {
    val thing =
        when (path?.let(DeepLinkRouter::resolveString)) {
            null, is DeepLinkRouter.Destination.Unknown, is DeepLinkRouter.Destination.ResetPassword,
            is DeepLinkRouter.Destination.VerifyEmail, is DeepLinkRouter.Destination.JoinInvite,
            -> return null
            is DeepLinkRouter.Destination.Plan,
            is DeepLinkRouter.Destination.PlanRequests,
            is DeepLinkRouter.Destination.PlanGuests,
            is DeepLinkRouter.Destination.PlanCheck,
            -> "open the plan you were sent"
            is DeepLinkRouter.Destination.Post -> "open the post you were sent"
            is DeepLinkRouter.Destination.SupportTrain, is DeepLinkRouter.Destination.SupportTrainManage ->
                "open the Support Train you were sent"
            is DeepLinkRouter.Destination.Invite -> "answer your invitation"
            else -> "open the link you were sent"
        }
    return "Log in or create an account to $thing."
}
