@file:Suppress(
    "CyclomaticComplexMethod",
    "MagicNumber",
    "PackageNaming",
    "SwallowedException",
    "TooGenericExceptionCaught",
    "TooManyFunctions",
)

package app.pantopus.android.ui.screens.auth.sign_up

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.services.TokenAcceptApi
import app.pantopus.android.data.auth.AccountType
import app.pantopus.android.data.auth.AuthError
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.auth.OAuthBrowserCommand
import app.pantopus.android.data.auth.OAuthProvider
import app.pantopus.android.data.auth.OAuthSessionStore
import app.pantopus.android.ui.screens.auth.AuthValidation
import app.pantopus.android.ui.screens.shared.form.PhoneAsTyped
import app.pantopus.android.ui.screens.token_accept.parkedInvitation
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.UUID
import javax.inject.Inject
import kotlin.coroutines.cancellation.CancellationException

/** Fields tracked by the signup form. */
enum class SignUpField {
    Email,
    Password,
    ConfirmPassword,
    Username,
    FirstName,
    MiddleName,
    LastName,
    DateOfBirth,
    PhoneNumber,
    Address,
    City,
    State,
    Zipcode,
    InviteCode,
}

/**
 * Form values + lifecycle for the Create-account surface. Mirrors iOS
 * `SignUpViewModel` 1:1 — same field set, same validators (`AuthValidation`),
 * same success / failure model, plus browser OAuth.
 */
@HiltViewModel
class SignUpViewModel
    @Inject
    constructor(
        private val authRepository: AuthRepository,
        savedStateHandle: SavedStateHandle,
        private val invitations: TokenAcceptApi?,
    ) : ViewModel() {
        internal constructor(
            authRepository: AuthRepository,
            savedStateHandle: SavedStateHandle,
        ) : this(authRepository, savedStateHandle, null)

        /** Whose invite a friend's link carries, for Create account's note. */
        sealed interface InviteSender {
            data class Named(
                val name: String,
            ) : InviteSender

            /** The link's code isn't a live invite: no note. */
            data object Invalid : InviteSender
        }

        data class UiState(
            val email: String = "",
            val password: String = "",
            val confirmPassword: String = "",
            val username: String = "",
            val firstName: String = "",
            val middleName: String = "",
            val lastName: String = "",
            val dateOfBirth: LocalDate? = null,
            val phoneNumber: String = "",
            val address: String = "",
            val city: String = "",
            val state: String = "",
            val zipcode: String = "",
            val inviteCode: String = "",
            val agreedToTerms: Boolean = false,
            val fieldErrors: Map<SignUpField, String> = emptyMap(),
            val hasAttemptedSubmit: Boolean = false,
            val isSubmitting: Boolean = false,
            val topLevelError: AuthError? = null,
            val didSucceed: Boolean = false,
            /** An address filled in for the person (an emailed invitation's); leaving it as it is isn't input. */
            val suggestedEmail: String = "",
            /** The code a friend's join link filled in; leaving it as it is isn't input either. */
            val suggestedInviteCode: String = "",
            /** `null` until the link's code is read, and when the read fails (the general invited line stays). */
            val inviteSender: InviteSender? = null,
            /** Who sent the invitation waiting for sign-in, and to which address. */
            val invitationNote: String? = null,
        ) {
            val passwordStrength: Int get() = AuthValidation.passwordStrength(password)

            val passwordStrengthLabel: String get() =
                when (passwordStrength) {
                    1 -> "Weak"
                    2 -> "Fair"
                    3 -> "Strong"
                    else -> "—"
                }

            val isValid: Boolean get() =
                agreedToTerms && SignUpField.values().all { validate(it) == null }

            /** Anything typed or chosen; closing an untouched form doesn't ask to discard (iOS `hasInput`). */
            val hasInput: Boolean get() =
                listOf(
                    email.takeIf { it != suggestedEmail }.orEmpty(),
                    password,
                    confirmPassword,
                    username,
                    firstName,
                    middleName,
                    lastName,
                    phoneNumber,
                    inviteCode.takeIf { it != suggestedInviteCode }.orEmpty(),
                )
                    .any { it.isNotEmpty() } || dateOfBirth != null || agreedToTerms

            fun validate(field: SignUpField): String? =
                when (field) {
                    SignUpField.Email -> AuthValidation.email(email)
                    SignUpField.Password -> AuthValidation.password(password)
                    SignUpField.ConfirmPassword ->
                        when {
                            confirmPassword.isEmpty() -> "Confirm your password."
                            confirmPassword != password -> "Passwords don't match."
                            else -> null
                        }
                    // First and last name are required, as on web; middle is optional.
                    SignUpField.FirstName -> AuthValidation.requiredName(firstName, missing = "Enter your first name.")
                    SignUpField.LastName -> AuthValidation.requiredName(lastName, missing = "Enter your last name.")
                    SignUpField.MiddleName -> if (middleName.length > 255) "Use 255 characters or fewer." else null
                    // The username is made up server-side (Edit Profile can change it),
                    // so the form has no username field; anything set is still checked.
                    SignUpField.Username -> AuthValidation.usernameOptional(username)
                    SignUpField.DateOfBirth -> AuthValidation.dateOfBirthOptional(dateOfBirth)
                    SignUpField.PhoneNumber -> AuthValidation.phoneOptional(phoneNumber)
                    SignUpField.Address -> {
                        val trimmed = address.trim()
                        if (trimmed.isEmpty() || trimmed.length >= 5) null else "Address must be at least 5 characters."
                    }
                    SignUpField.City -> {
                        val trimmed = city.trim()
                        if (trimmed.isEmpty() || trimmed.length >= 2) null else "City must be at least 2 characters."
                    }
                    SignUpField.State -> {
                        val trimmed = state.trim()
                        if (trimmed.isEmpty() || trimmed.length >= 2) null else "State must be at least 2 characters."
                    }
                    SignUpField.Zipcode -> {
                        val trimmed = zipcode.trim()
                        if (trimmed.isEmpty() || trimmed.length >= 3) null else "ZIP must be at least 3 characters."
                    }
                    SignUpField.InviteCode -> null
                }

            fun validateAll(): Map<SignUpField, String> =
                buildMap {
                    SignUpField.values().forEach { field ->
                        validate(field)?.let { put(field, it) }
                    }
                }
        }

        /**
         * Referral code carried in from a `pantopus://join/:code` deep link
         * (`AuthRoutes.signUp`). Seeds the optional Invite code field so it
         * rides the register call as `invite_code`, exactly like RN's
         * `/(auth)/register?invite_code=CODE`
         * (`pantopus/frontend/apps/mobile/src/app/(auth)/register.tsx:129`).
         */
        private val seededInviteCode: String =
            savedStateHandle.get<String>(INVITE_CODE_KEY).orEmpty().trim()

        /** True when the screen was reached from a `join/:code` link. */
        val arrivedByInvite: Boolean = seededInviteCode.isNotEmpty()

        private val _uiState =
            MutableStateFlow(UiState(inviteCode = seededInviteCode, suggestedInviteCode = seededInviteCode))
        val uiState: StateFlow<UiState> = _uiState.asStateFlow()

        init {
            // The note names whoever's link this is ("Sam invited you to Pantopus"), as web's join page does; offline or
            // a server error keeps the general line.
            if (arrivedByInvite) {
                viewModelScope.launch {
                    val sender =
                        try {
                            val lookup = authRepository.lookupInvite(seededInviteCode)
                            val name = lookup.referrerName?.trim().orEmpty()
                            when {
                                !lookup.valid -> InviteSender.Invalid
                                name.isNotEmpty() -> InviteSender.Named(name)
                                else -> null
                            }
                        } catch (e: CancellationException) {
                            throw e
                        } catch (e: Throwable) {
                            null
                        }
                    _uiState.update { it.copy(inviteSender = sender) }
                }
            }
            // An emailed invitation waiting for sign-in only works for its address: the note says who sent it and where,
            // and Email starts with that address (never over something the person already typed).
            invitations?.let { api ->
                viewModelScope.launch {
                    val invitation = parkedInvitation(api) ?: return@launch
                    val email = invitation.email
                    _uiState.update {
                        val noted = it.copy(invitationNote = invitation.note)
                        if (email != null && it.email.isEmpty()) noted.copy(email = email, suggestedEmail = email) else noted
                    }
                }
            }
        }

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

        private fun update(transform: (UiState) -> UiState) {
            _uiState.update(transform)
        }

        // Field setters used by the screen.
        fun onEmailChange(value: String) =
            update {
                it.copy(
                    email = value,
                    fieldErrors = it.fieldErrors - SignUpField.Email,
                    topLevelError = null,
                )
            }

        fun onPasswordChange(value: String) =
            update {
                it.copy(
                    password = value,
                    fieldErrors = it.fieldErrors - SignUpField.Password,
                )
            }

        fun onConfirmPasswordChange(value: String) =
            update {
                it.copy(
                    confirmPassword = value,
                    fieldErrors = it.fieldErrors - SignUpField.ConfirmPassword,
                )
            }

        fun onUsernameChange(value: String) = update { it.copy(username = value, fieldErrors = it.fieldErrors - SignUpField.Username) }

        fun onFirstNameChange(value: String) = update { it.copy(firstName = value, fieldErrors = it.fieldErrors - SignUpField.FirstName) }

        fun onMiddleNameChange(value: String) = update { it.copy(middleName = value) }

        fun onLastNameChange(value: String) = update { it.copy(lastName = value, fieldErrors = it.fieldErrors - SignUpField.LastName) }

        fun onDateOfBirthChange(value: LocalDate?) =
            update {
                it.copy(
                    dateOfBirth = value,
                    fieldErrors = it.fieldErrors - SignUpField.DateOfBirth,
                )
            }

        fun onPhoneChange(value: String) = update { it.copy(phoneNumber = value, fieldErrors = it.fieldErrors - SignUpField.PhoneNumber) }

        fun onAddressChange(value: String) = update { it.copy(address = value, fieldErrors = it.fieldErrors - SignUpField.Address) }

        fun onCityChange(value: String) = update { it.copy(city = value, fieldErrors = it.fieldErrors - SignUpField.City) }

        fun onStateChange(value: String) = update { it.copy(state = value, fieldErrors = it.fieldErrors - SignUpField.State) }

        fun onZipcodeChange(value: String) = update { it.copy(zipcode = value, fieldErrors = it.fieldErrors - SignUpField.Zipcode) }

        fun onInviteCodeChange(value: String) = update { it.copy(inviteCode = value) }

        fun onTermsToggle() = update { it.copy(agreedToTerms = !it.agreedToTerms) }

        fun clearTopLevelError() = update { it.copy(topLevelError = null) }

        fun acknowledgeSuccess() = update { it.copy(didSucceed = false) }

        /**
         * The subset of [submit]'s validation the OAuth path can still
         * honour: the 18+
         * date-of-birth gate, and the Terms agreement. Nothing else on the
         * form is sent by the browser flow, so nothing else is gated.
         * Returns the banner copy when the attempt must not start, and
         * flags the date-of-birth field when that is the blocker. Identical
         * on iOS (`SignUpViewModel.oauthPrerequisiteMessage`).
         */
        private fun oauthPrerequisiteMessage(): String? {
            val snapshot = _uiState.value
            val dateOfBirthError = AuthValidation.dateOfBirthOptional(snapshot.dateOfBirth)
            if (dateOfBirthError != null) {
                update {
                    it.copy(
                        hasAttemptedSubmit = true,
                        fieldErrors = it.fieldErrors + (SignUpField.DateOfBirth to dateOfBirthError),
                    )
                }
                return dateOfBirthError
            }
            if (!snapshot.agreedToTerms) return OAUTH_TERMS_MESSAGE
            return null
        }

        fun signInWithOAuth(provider: OAuthProvider) {
            if (_uiState.value.isSubmitting) return
            update { it.copy(topLevelError = null) }
            val blocked = oauthPrerequisiteMessage()
            if (blocked != null) {
                update { it.copy(topLevelError = AuthError.ServerError(blocked)) }
                return
            }
            update { it.copy(isSubmitting = true, topLevelError = null) }
            // A friend's link credits them whichever way the account is made.
            val inviteCode = oauthInviteCode()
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
                        update { it.copy(isSubmitting = false) }
                        return@launch
                    }
                    when (callback) {
                        is OAuthSessionStore.Callback.Cancelled -> Unit
                        // Mirrors iOS `OAuthWebAuthenticationError.unableToStart`.
                        is OAuthSessionStore.Callback.Malformed,
                        is OAuthSessionStore.Callback.BrowserUnavailable,
                        ->
                            update { it.copy(topLevelError = AuthError.Unknown) }
                        // Attempt ended after a forged / unverifiable callback —
                        // no code was ever exchanged. Mirrors the iOS
                        // `rejectedCallback` -> `AuthError.serverError` mapping.
                        is OAuthSessionStore.Callback.Rejected ->
                            update {
                                it.copy(topLevelError = AuthError.ServerError(OAuthSessionStore.REJECTED_MESSAGE))
                            }
                        is OAuthSessionStore.Callback.ProviderFailed ->
                            update {
                                it.copy(topLevelError = AuthError.ServerError(OAuthSessionStore.PROVIDER_FAILED_MESSAGE))
                            }
                        is OAuthSessionStore.Callback.Code ->
                            authRepository.exchangeOAuthCode(callback.value, inviteCode = inviteCode)
                        is OAuthSessionStore.Callback.Tokens ->
                            authRepository.exchangeOAuthTokens(
                                accessToken = callback.accessToken,
                                refreshToken = callback.refreshToken,
                                inviteCode = inviteCode,
                            )
                    }
                    update { it.copy(isSubmitting = false) }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: AuthError) {
                    update { it.copy(isSubmitting = false, topLevelError = e) }
                } catch (e: Throwable) {
                    update { it.copy(isSubmitting = false, topLevelError = AuthError.Unknown) }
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
         * The Invite code field as Google or Apple sign-in sends it: the
         * trimmed code, or null when it is empty or not shaped like one.
         */
        private fun oauthInviteCode(): String? = _uiState.value.inviteCode.trim().takeIf { INVITE_CODE_SHAPE.matches(it) }

        /**
         * Called when the host screen leaves the foreground — the browser
         * is now in front. Arms [onHostResumed]'s back-out heuristic.
         */
        fun onHostPaused() {
            if (!awaitingResumeAfterBrowser) return
            hostLeftForeground = true
        }

        /**
         * Called when the host screen resumes. Only a resume that follows a
         * real [onHostPaused] counts — see [hostLeftForeground].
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

        /** "Change email" opens the form as it was sent, for a new address. Never over anything typed since. */
        fun startFrom(form: UiState) =
            _uiState.update { now ->
                if (now.hasInput) {
                    now
                } else {
                    form.copy(
                        fieldErrors = emptyMap(),
                        hasAttemptedSubmit = false,
                        isSubmitting = false,
                        topLevelError = null,
                        didSucceed = false,
                    )
                }
            }

        /**
         * Runs validation, then submits to `AuthRepository.signUp`. On
         * success flips `didSucceed = true` so the screen can route to the
         * verify-email surface (per the Q4 + backend-gap analysis in
         * `docs/mobile/auth-backend-contracts.md`).
         */
        fun submit() {
            val snapshot = _uiState.value
            if (snapshot.isSubmitting) return
            val errors = snapshot.validateAll()
            // Terms feedback is beside the checkbox; other validation uses the
            // existing revealed banner as well as each field's inline error.
            val error = if (snapshot.agreedToTerms) errors.values.firstOrNull()?.let { AuthError.ServerError(it) } else null
            update { it.copy(fieldErrors = errors, topLevelError = error, hasAttemptedSubmit = true) }
            if (errors.isNotEmpty() || !snapshot.agreedToTerms) return

            update { it.copy(isSubmitting = true) }
            viewModelScope.launch {
                try {
                    authRepository.signUp(
                        email = snapshot.email.trim().lowercase(),
                        password = snapshot.password,
                        phoneNumber = PhoneAsTyped.stored(snapshot.phoneNumber),
                        username = snapshot.username.trim().lowercase().ifBlank { null },
                        firstName = snapshot.firstName.trim().ifBlank { null },
                        middleName = snapshot.middleName.ifBlank { null }?.trim(),
                        lastName = snapshot.lastName.trim().ifBlank { null },
                        dateOfBirth = snapshot.dateOfBirth?.format(DateTimeFormatter.ISO_LOCAL_DATE),
                        address = snapshot.address.trim().ifBlank { null },
                        city = snapshot.city.trim().ifBlank { null },
                        state = snapshot.state.trim().ifBlank { null },
                        zipcode = snapshot.zipcode.trim().ifBlank { null },
                        // Everybody signs up as themselves; a business is added later (List your business).
                        accountType = AccountType.Personal,
                        inviteCode = snapshot.inviteCode.ifBlank { null }?.trim(),
                    )
                    update { it.copy(isSubmitting = false, didSucceed = true) }
                } catch (e: AuthError) {
                    update { it.copy(isSubmitting = false, topLevelError = e) }
                } catch (e: Throwable) {
                    update { it.copy(isSubmitting = false, topLevelError = AuthError.Unknown) }
                }
            }
        }

        companion object {
            /**
             * `SavedStateHandle` key for the optional `invite_code` query arg
             * on [app.pantopus.android.ui.screens.auth.AuthRoutes.SIGN_UP_PATTERN].
             */
            const val INVITE_CODE_KEY = "invite_code"

            /** Copy shown when the form was opened from a `join/:code` link. */
            const val INVITED_MESSAGE = "You've been invited to join Pantopus!"

            /** What an invite code looks like (register's `invite_code` rule). */
            private val INVITE_CODE_SHAPE = Regex("^[A-Za-z0-9_-]{6,12}$")

            /** "Sam invited you to Pantopus", as web's join page says; [INVITED_MESSAGE] until the name is known. */
            fun invitedLine(sender: InviteSender?): String =
                (sender as? InviteSender.Named)?.let { "${it.name} invited you to Pantopus" } ?: INVITED_MESSAGE

            /**
             * Blocked because the browser flow never sends the form, so the
             * 18+ gate the email path enforces would be skipped. Mirrors iOS
             * `SignUpViewModel.oauthTermsMessage`.
             */
            const val OAUTH_TERMS_MESSAGE =
                "Agree to the Terms and Privacy Policy before continuing with Google or Apple."
        }
    }
