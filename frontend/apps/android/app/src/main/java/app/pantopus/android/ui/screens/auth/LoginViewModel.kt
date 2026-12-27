@file:Suppress("MagicNumber", "TooGenericExceptionCaught")

package app.pantopus.android.ui.screens.auth

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.services.TokenAcceptApi
import app.pantopus.android.data.auth.AccountHint
import app.pantopus.android.data.auth.AuthError
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.auth.OAuthBrowserCommand
import app.pantopus.android.data.auth.OAuthProvider
import app.pantopus.android.data.auth.OAuthSessionStore
import app.pantopus.android.data.auth.SessionEndReason
import app.pantopus.android.ui.screens.token_accept.parkedInvitation
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import retrofit2.HttpException
import java.io.IOException
import java.util.UUID
import javax.inject.Inject
import kotlin.coroutines.cancellation.CancellationException

@HiltViewModel
class LoginViewModel
    @Inject
    constructor(
        private val authRepository: AuthRepository,
        private val invitations: TokenAcceptApi?,
    ) : ViewModel() {
        internal constructor(authRepository: AuthRepository) : this(authRepository, null)

        /** Who sent the invitation waiting for sign-in and to which address, once the server has answered. */
        suspend fun waitingInvitationLine(): String? = invitations?.let { parkedInvitation(it) }?.signInNote

        data class UiState(
            val email: String = "",
            val password: String = "",
            val isLoading: Boolean = false,
            /**
             * Typed error so the redesigned banner can render its own
             * headline + body. `null` when no error is currently surfaced.
             */
            val errorMessage: AuthError? = null,
            /**
             * Neutral confirmation shown after a successful resend — the
             * backend's anti-enumeration copy (`backend/routes/users.js:3060`).
             */
            val infoMessage: String? = null,
            /** True while `POST /api/users/resend-verification` is in flight. */
            val isResendingVerification: Boolean = false,
            /**
             * Persistent login (design §3 state **C**, §9): the most recent
             * remembered account (name, avatar, masked email, address, last
             * method). Drives the "Welcome back" header + "Not you?", and its
             * address is filled into [email] so only the password is left.
             */
            val rememberedAccount: AccountHint? = null,
            /**
             * Why the previous session ended without the user asking
             * (security code / expiry). Rendered once as a banner and
             * consumed on dismiss or successful sign-in.
             */
            val sessionEndReason: SessionEndReason? = null,
            /** A confirmed email led here: the header says "Email confirmed" instead of "Welcome back". */
            val arrivedConfirmed: Boolean = false,
        ) {
            val canSubmit: Boolean
                get() = !isLoading && AuthValidation.email(email) == null && password.length >= 6

            /** "Continue with Google" / "Apple" carries a "Last used" hint when that was the last method. */
            val lastUsedOAuthProvider: OAuthProvider?
                get() =
                    when (rememberedAccount?.lastMethod) {
                        AccountHint.METHOD_GOOGLE -> OAuthProvider.Google
                        AccountHint.METHOD_APPLE -> OAuthProvider.Apple
                        else -> null
                    }

            /**
             * The backend blocks an unverified sign-in with 403 "Please verify
             * your email before signing in." (`backend/routes/users.js:1528`),
             * which [mapLoginError] turns into `AuthError.ServerError`. RN
             * reveals its resend link on the same signal — any login error
             * whose copy mentions "verify"
             * (`pantopus/frontend/apps/mobile/src/app/(auth)/login.tsx:58`).
             */
            val canResendVerification: Boolean
                get() = errorMessage?.message?.contains("verify", ignoreCase = true) == true
        }

        private val _uiState = MutableStateFlow(UiState())
        val uiState: StateFlow<UiState> = _uiState.asStateFlow()

        private val _browserAuth = Channel<OAuthBrowserCommand>(Channel.BUFFERED)
        val browserAuth = _browserAuth.receiveAsFlow()

        private var oauthOwnerId: String? = null
        private var awaitingResumeAfterBrowser: Boolean = false

        /**
         * The host actually left the foreground after the browser command
         * was issued. Custom Tabs (and the `ACTION_VIEW` fallback) always
         * pause the host before covering it, so a resume that was *not*
         * preceded by a pause is never the user backing out of the browser
         * — it is the host being re-attached, and a `LifecycleEventObserver`
         * added while the owner is already RESUMED replays ON_RESUME
         * synchronously. Cancelling on that would consume the pending
         * session and silently drop the real redirect.
         */
        private var hostLeftForeground: Boolean = false
        private var cancelJob: Job? = null
        private var rememberedHintDismissed = false

        /** The address filled in from the remembered account (once per screen), so "Not you?" can take it back out. */
        private var prefilledEmail: String? = null

        init {
            // Persistent login — mirror the repository's remembered-account
            // hint + session-end banner into the screen state. After "Use a
            // different account" the form starts blank.
            viewModelScope.launch {
                combine(authRepository.rememberedAccounts, authRepository.loginStartsBlank) { accounts, blank ->
                    if (blank || rememberedHintDismissed) null else accounts.firstOrNull()
                }.collect { hint ->
                    _uiState.update { it.copy(rememberedAccount = hint) }
                    prefillRememberedEmail(hint)
                }
            }
            viewModelScope.launch {
                authRepository.sessionEndReason.collect { reason ->
                    _uiState.update { it.copy(sessionEndReason = reason) }
                }
            }
        }

        /**
         * Put the remembered account's address in the email field so only the
         * password is left. Once per screen, only into an empty field, and not
         * for a Google / Apple account (its "Last used" button is the way back).
         */
        private fun prefillRememberedEmail(hint: AccountHint?) {
            if (hint == null || prefilledEmail != null || _uiState.value.email.isNotEmpty()) return
            if (hint.lastMethod == AccountHint.METHOD_GOOGLE || hint.lastMethod == AccountHint.METHOD_APPLE) return
            val address = hint.email?.trim()?.takeIf { it.isNotEmpty() } ?: return
            prefilledEmail = address
            _uiState.update { it.copy(email = address) }
        }

        /** The session-end banner's dismiss affordance. */
        fun dismissSessionEndBanner() = authRepository.consumeSessionEndReason()

        /**
         * "Not you?" on the remembered-account header — forget that account
         * on this device (Block Store hint + resume grant).
         */
        fun forgetRememberedAccount(userId: String? = null) {
            val targetId = userId ?: _uiState.value.rememberedAccount?.userId ?: return
            if (_uiState.value.isLoading || _uiState.value.rememberedAccount?.userId != targetId) return
            rememberedHintDismissed = true
            // Whatever the user typed stays; the address the hint filled in goes with it.
            _uiState.update {
                it.copy(
                    rememberedAccount = null,
                    email = if (it.email == prefilledEmail) "" else it.email,
                    isLoading = true,
                )
            }
            viewModelScope.launch {
                try {
                    authRepository.removeRememberedAccount(targetId)
                } finally {
                    _uiState.update { it.copy(isLoading = false) }
                }
            }
        }

        fun onEmailChange(value: String) = _uiState.update { it.copy(email = value, errorMessage = null, infoMessage = null) }

        /** A confirmed email led here: sign-in starts from it, and the header says so instead of "Welcome back". */
        fun onEmailConfirmed(email: String?) =
            _uiState.update { state ->
                state.copy(
                    email = email?.takeIf { it.isNotBlank() } ?: state.email,
                    arrivedConfirmed = true,
                    errorMessage = null,
                    infoMessage = null,
                )
            }

        fun onPasswordChange(value: String) = _uiState.update { it.copy(password = value, errorMessage = null, infoMessage = null) }

        fun clearError() = _uiState.update { it.copy(errorMessage = null, infoMessage = null) }

        /**
         * `POST /api/users/resend-verification` (route
         * `backend/routes/users.js:3049`) — mirrors RN
         * `(auth)/login.tsx:60`. Requires an email in the field; the response
         * is always the same generic message whether or not the account
         * exists, so the confirmation copy is anti-enumeration safe.
         */
        fun resendVerification() {
            val snapshot = _uiState.value
            if (snapshot.isResendingVerification) return
            val email = snapshot.email.trim()
            if (email.isEmpty()) {
                _uiState.update {
                    it.copy(errorMessage = AuthError.ServerError("Enter your email first to resend verification."))
                }
                return
            }
            _uiState.update { it.copy(isResendingVerification = true, infoMessage = null) }
            viewModelScope.launch {
                try {
                    authRepository.resendVerification(email.lowercase())
                    _uiState.update {
                        it.copy(
                            isResendingVerification = false,
                            infoMessage = "If that email needs verification, we will attempt to send a new link.",
                        )
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (t: Throwable) {
                    _uiState.update {
                        it.copy(
                            isResendingVerification = false,
                            errorMessage =
                                (t as? AuthError)
                                    ?: AuthError.ServerError("Could not resend verification email."),
                        )
                    }
                }
            }
        }

        fun signIn() {
            val snapshot = _uiState.value
            if (!snapshot.canSubmit) return
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            viewModelScope.launch {
                authRepository
                    .signIn(snapshot.email.trim().lowercase(), snapshot.password)
                    .onFailure { e ->
                        _uiState.update { it.copy(isLoading = false, errorMessage = mapLoginError(e)) }
                    }.onSuccess {
                        authRepository.consumeSessionEndReason()
                        _uiState.update { it.copy(isLoading = false) }
                    }
            }
        }

        fun signInWithOAuth(provider: OAuthProvider) {
            if (_uiState.value.isLoading) return
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            viewModelScope.launch {
                val ownerId = UUID.randomUUID().toString()
                oauthOwnerId = ownerId
                val nonce = OAuthSessionStore.begin(ownerId)
                try {
                    val url = authRepository.oauthAuthorizationUrl(provider, nonce)
                    awaitingResumeAfterBrowser = true
                    _browserAuth.send(OAuthBrowserCommand.Open(url))
                    val callback =
                        OAuthSessionStore.callback
                            .filterNotNull()
                            .first { it.ownerId == ownerId }
                    if (!OAuthSessionStore.claim(ownerId, callback)) {
                        _uiState.update { it.copy(isLoading = false) }
                        return@launch
                    }
                    when (callback) {
                        is OAuthSessionStore.Callback.Cancelled -> Unit
                        // Mirrors iOS `OAuthWebAuthenticationError.unableToStart`.
                        is OAuthSessionStore.Callback.Malformed,
                        is OAuthSessionStore.Callback.BrowserUnavailable,
                        ->
                            _uiState.update { it.copy(errorMessage = AuthError.Unknown) }
                        // Attempt ended after a forged / unverifiable callback —
                        // no code was ever exchanged. Mirrors the iOS
                        // `rejectedCallback` -> `AuthError.serverError` mapping.
                        is OAuthSessionStore.Callback.Rejected ->
                            _uiState.update {
                                it.copy(errorMessage = AuthError.ServerError(OAuthSessionStore.REJECTED_MESSAGE))
                            }
                        is OAuthSessionStore.Callback.ProviderFailed ->
                            _uiState.update {
                                it.copy(errorMessage = AuthError.ServerError(OAuthSessionStore.PROVIDER_FAILED_MESSAGE))
                            }
                        is OAuthSessionStore.Callback.Code ->
                            authRepository.exchangeOAuthCode(callback.value)
                        is OAuthSessionStore.Callback.Tokens ->
                            authRepository.exchangeOAuthTokens(
                                accessToken = callback.accessToken,
                                refreshToken = callback.refreshToken,
                            )
                    }
                    if (authRepository.state.value is AuthRepository.State.SignedIn) {
                        authRepository.consumeSessionEndReason()
                    }
                    _uiState.update { it.copy(isLoading = false) }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: AuthError) {
                    _uiState.update { it.copy(isLoading = false, errorMessage = e) }
                } catch (t: Throwable) {
                    _uiState.update { it.copy(isLoading = false, errorMessage = mapLoginError(t)) }
                } finally {
                    awaitingResumeAfterBrowser = false
                    hostLeftForeground = false
                    cancelJob?.cancel()
                    OAuthSessionStore.clear(ownerId)
                    if (oauthOwnerId == ownerId) oauthOwnerId = null
                }
            }
        }

        /**
         * Called when the host screen leaves the foreground — the browser
         * is now in front. Arms [onHostResumed]'s back-out heuristic.
         */
        fun onHostPaused() {
            if (!awaitingResumeAfterBrowser) return
            hostLeftForeground = true
        }

        /**
         * Called when the host screen resumes. After Custom Tabs returns
         * without a callback, silently clear the loading state. Only a
         * resume that follows a real [onHostPaused] counts — see
         * [hostLeftForeground].
         */
        fun onHostResumed() {
            if (!awaitingResumeAfterBrowser) return
            if (!hostLeftForeground) return
            hostLeftForeground = false
            val owner = oauthOwnerId ?: return
            cancelJob?.cancel()
            cancelJob =
                viewModelScope.launch {
                    delay(400)
                    if (OAuthSessionStore.cancelIfAwaiting(owner)) {
                        awaitingResumeAfterBrowser = false
                    }
                }
        }

        /**
         * `AuthRepository.signIn` returns a generic `Result<UserDto>` — we
         * map the raw failure to a typed [AuthError] here so the screen
         * banner can render headline + body. Mirrors the iOS
         * `AuthManager.mapSignInError`.
         */
        private fun mapLoginError(error: Throwable): AuthError =
            when {
                error is AuthError -> error
                error is HttpException && error.code() == 401 -> AuthError.InvalidCredentials
                error is HttpException && error.code() == 403 ->
                    AuthError.ServerError(
                        "Please verify your email before signing in.",
                    )
                error is HttpException && error.code() == 429 -> AuthError.RateLimited
                error is HttpException && error.code() in 500..599 ->
                    AuthError.ServerError("Server error ${error.code()}.")
                error is IOException -> AuthError.NetworkError
                else -> AuthError.Unknown
            }
    }
