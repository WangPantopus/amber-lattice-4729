@file:Suppress("PackageNaming", "LongMethod", "LongParameterList", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.auth.sign_up

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.auth.AuthError
import app.pantopus.android.data.auth.OAuthBrowserCommand
import app.pantopus.android.data.auth.OAuthProvider
import app.pantopus.android.ui.components.PantopusFieldState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.screens.auth.AuthLegalSentence
import app.pantopus.android.ui.screens.auth.AuthOAuthTermsLine
import app.pantopus.android.ui.screens.auth.AuthValidation
import app.pantopus.android.ui.screens.auth.OAuthButtonGroup
import app.pantopus.android.ui.screens.auth.openOAuthUrl
import app.pantopus.android.ui.screens.settings.legal.LegalDocument
import app.pantopus.android.ui.screens.shared.form.FormFieldGroup
import app.pantopus.android.ui.screens.shared.form.FormShell
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

object SignUpScreenTags {
    const val ROOT = "signUpScreen"
    const val ERROR_BANNER = "signUpErrorBanner"
    const val EMAIL = "signUpEmailField"
    const val PASSWORD = "signUpPasswordField"
    const val CONFIRM_PASSWORD = "signUpConfirmPasswordField"
    const val USERNAME = "signUpUsernameField"
    const val FIRST_NAME = "signUpFirstNameField"
    const val MIDDLE_NAME = "signUpMiddleNameField"
    const val LAST_NAME = "signUpLastNameField"
    const val DATE_OF_BIRTH = "signUpDateOfBirthField"
    const val ADDRESS = "signUpAddressField"
    const val CITY = "signUpCityField"
    const val STATE = "signUpStateField"
    const val ZIPCODE = "signUpZipField"
    const val INVITE_CODE = "signUpInviteCodeField"
    const val INVITE_CODE_BUTTON = "signUpInviteCodeButton"
    const val INVITED_BANNER = "signUpInvitedBanner"
    const val TERMS = "signUpTermsCheckbox"
    const val STRENGTH = "signUpPasswordStrengthMeter"
    const val GOOGLE_BUTTON = "signUpGoogleButton"
    const val APPLE_BUTTON = "signUpAppleButton"
    const val LEGAL_TERMS_LINE = "signUpLegalTermsLine"
    const val LOG_IN_LINK = "signUpLogInLink"
    const val TERMS_TOGGLE = "signUpTermsCheckboxToggle"
    const val TERMS_LINKS = "signUpTermsLinks"
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun SignUpScreen(
    onClose: () -> Unit = {},
    onOpenLegal: (LegalDocument) -> Unit = {},
    // "Already have an account? Log in" — back to Log in.
    onLogIn: (() -> Unit)? = null,
    // The form comes along, for "Change email" to open again as it was filled in ([form]).
    onSuccess: (String, SignUpViewModel.UiState) -> Unit = { _, _ -> },
    form: SignUpViewModel.UiState? = null,
    viewModel: SignUpViewModel = hiltViewModel(),
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val termsRequester = remember { BringIntoViewRequester() }
    var submitAttempt by remember { mutableIntStateOf(0) }

    LaunchedEffect(Unit) { form?.let(viewModel::startFrom) }

    LaunchedEffect(submitAttempt) {
        if (submitAttempt > 0 && !state.agreedToTerms) termsRequester.bringIntoView()
    }

    LaunchedEffect(state.didSucceed) {
        if (state.didSucceed) {
            val email = state.email.trim().lowercase()
            viewModel.acknowledgeSuccess()
            onSuccess(email, state)
        }
    }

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

    FormShell(
        title = "Create account",
        rightActionLabel = null,
        bottomActionLabel = "Create account",
        // A tap explains what is missing instead of silently disabling the form.
        isValid = true,
        isDirty = state.hasInput,
        isSaving = state.isSubmitting,
        onClose = onClose,
        onCommit = {
            viewModel.submit()
            submitAttempt += 1
        },
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().testTag(SignUpScreenTags.ROOT),
            verticalArrangement = Arrangement.spacedBy(Spacing.s5),
        ) {
            state.topLevelError?.let { error ->
                RevealedErrorBanner(
                    error = error,
                    submitAttempt = submitAttempt,
                    onDismiss = viewModel::clearTopLevelError,
                    modifier =
                        Modifier
                            .padding(horizontal = Spacing.s4)
                            .testTag(SignUpScreenTags.ERROR_BANNER),
                )
            }

            if (viewModel.arrivedByInvite && state.inviteSender != SignUpViewModel.InviteSender.Invalid) {
                InvitedNote(SignUpViewModel.invitedLine(state.inviteSender))
            } else {
                state.invitationNote?.let { InvitedNote(it) }
            }

            OAuthButtonGroup(
                isLoading = state.isSubmitting,
                onGoogle = { viewModel.signInWithOAuth(OAuthProvider.Google) },
                onApple = { viewModel.signInWithOAuth(OAuthProvider.Apple) },
                googleTag = SignUpScreenTags.GOOGLE_BUTTON,
                appleTag = SignUpScreenTags.APPLE_BUTTON,
                modifier = Modifier.padding(horizontal = Spacing.s4),
            )

            AuthOAuthTermsLine(
                testTag = SignUpScreenTags.LEGAL_TERMS_LINE,
                onOpenLegal = onOpenLegal,
                modifier = Modifier.padding(horizontal = Spacing.s4),
            )

            onLogIn?.let { logIn ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s1, Alignment.CenterHorizontally),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = "Already have an account?",
                        style = PantopusTextStyle.small,
                        color = PantopusColors.appTextSecondary,
                    )
                    Text(
                        text = "Sign in",
                        style = PantopusTextStyle.small.copy(fontWeight = FontWeight.SemiBold),
                        color = PantopusColors.primary600,
                        modifier = Modifier.clickable(onClick = logIn).testTag(SignUpScreenTags.LOG_IN_LINK),
                    )
                }
            }

            // First and last name are required (middle is optional), as on web:
            // they are how the household, neighbors and helpers know the person.
            // The username is made up server-side; Edit Profile can change it.
            FormFieldGroup("Your name") {
                FieldWithLiveError(state, SignUpField.FirstName) {
                    PantopusTextField(
                        label = "First name",
                        value = state.firstName,
                        onValueChange = viewModel::onFirstNameChange,
                        placeholder = "Maria",
                        state = fieldState(state, SignUpField.FirstName),
                        fieldTestTag = SignUpScreenTags.FIRST_NAME,
                    )
                }
                PantopusTextField(
                    label = "Middle name (optional)",
                    value = state.middleName,
                    onValueChange = viewModel::onMiddleNameChange,
                    placeholder = "Optional",
                    fieldTestTag = SignUpScreenTags.MIDDLE_NAME,
                )
                FieldWithLiveError(state, SignUpField.LastName) {
                    PantopusTextField(
                        label = "Last name",
                        value = state.lastName,
                        onValueChange = viewModel::onLastNameChange,
                        placeholder = "Kowalski",
                        state = fieldState(state, SignUpField.LastName),
                        fieldTestTag = SignUpScreenTags.LAST_NAME,
                    )
                }
            }

            FormFieldGroup("Account") {
                FieldWithLiveError(state, SignUpField.Email) {
                    PantopusTextField(
                        label = "Email",
                        value = state.email,
                        onValueChange = viewModel::onEmailChange,
                        placeholder = "you@email.com",
                        state = fieldState(state, SignUpField.Email),
                        keyboardType = KeyboardType.Email,
                        fieldTestTag = SignUpScreenTags.EMAIL,
                    )
                }
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                    PasswordField(
                        label = "Password",
                        value = state.password,
                        onValueChange = viewModel::onPasswordChange,
                        state = fieldState(state, SignUpField.Password),
                        testTag = SignUpScreenTags.PASSWORD,
                    )
                    PasswordStrengthMeter(state)
                }
                PasswordField(
                    label = "Confirm password",
                    value = state.confirmPassword,
                    onValueChange = viewModel::onConfirmPasswordChange,
                    state = fieldState(state, SignUpField.ConfirmPassword),
                    testTag = SignUpScreenTags.CONFIRM_PASSWORD,
                )
            }

            InviteCodeSection(state, onChange = viewModel::onInviteCodeChange)

            Column(
                modifier =
                    Modifier
                        .padding(horizontal = Spacing.s4)
                        .bringIntoViewRequester(termsRequester),
                verticalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                TermsCheckbox(
                    isOn = state.agreedToTerms,
                    onToggle = viewModel::onTermsToggle,
                    onOpenLegal = onOpenLegal,
                    modifier = Modifier.testTag(SignUpScreenTags.TERMS),
                )
                if (state.hasAttemptedSubmit && !state.agreedToTerms) {
                    Text(
                        text = "Agree to the Terms and Privacy Policy to create your account.",
                        style = PantopusTextStyle.small,
                        color = PantopusColors.error,
                        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    )
                }
            }
        }
    }
}

/**
 * RN swaps the sign-up subtitle for the invited copy when the register route
 * carries `invite_code`
 * (`pantopus/frontend/apps/mobile/src/app/(auth)/register.tsx:174`). Mirrors
 * iOS `SignUpView.invitedNote`.
 */

/**
 * Few people have a code, so its field stays folded away behind "I have an invite code". One typed before (the form comes
 * back for "Change email") shows at once; one that a friend's link brought rides along without the field.
 */
@Composable
private fun InviteCodeSection(
    state: SignUpViewModel.UiState,
    onChange: (String) -> Unit,
) {
    var opened by rememberSaveable { mutableStateOf(false) }
    if (opened || (state.inviteCode.isNotEmpty() && state.inviteCode != state.suggestedInviteCode)) {
        FormFieldGroup("Optional") {
            PantopusTextField(
                label = "Invite code (optional)",
                value = state.inviteCode,
                onValueChange = onChange,
                placeholder = "abc123",
                fieldTestTag = SignUpScreenTags.INVITE_CODE,
            )
        }
    } else {
        InviteCodeButton { opened = true }
    }
}

/** "I have an invite code": opens the field for one. */
@Composable
private fun InviteCodeButton(onOpen: () -> Unit) {
    Box(
        contentAlignment = Alignment.CenterStart,
        modifier =
            Modifier
                .padding(horizontal = Spacing.s4)
                .heightIn(min = 48.dp)
                .clickable(role = Role.Button, onClick = onOpen)
                .testTag(SignUpScreenTags.INVITE_CODE_BUTTON),
    ) {
        Text(
            text = "I have an invite code",
            style = PantopusTextStyle.small.copy(fontWeight = FontWeight.SemiBold),
            color = PantopusColors.primary600,
        )
    }
}

@Composable
private fun InvitedNote(text: String) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4)
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.primary50)
                .padding(Spacing.s3)
                .testTag(SignUpScreenTags.INVITED_BANNER),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        verticalAlignment = Alignment.Top,
    ) {
        PantopusIconImage(
            icon = PantopusIcon.UserPlus,
            contentDescription = null,
            size = 16.dp,
            tint = PantopusColors.primary600,
        )
        Text(
            text = text,
            style = PantopusTextStyle.small,
            color = PantopusColors.appText,
        )
    }
}

@Composable
private fun fieldState(
    state: SignUpViewModel.UiState,
    field: SignUpField,
): PantopusFieldState {
    val active = state.fieldErrors[field]
    if (active != null) return PantopusFieldState.Error(active)
    if (state.hasAttemptedSubmit) {
        state.validate(field)?.let { return PantopusFieldState.Error(it) }
    }
    return PantopusFieldState.Default
}

@Composable
@Suppress("UnusedParameter")
private fun FieldWithLiveError(
    state: SignUpViewModel.UiState,
    field: SignUpField,
    content: @Composable () -> Unit,
) {
    // PantopusTextField already renders the error from its state. This
    // wrapper exists for parity with iOS — both platforms gate the live
    // error on `hasAttemptedSubmit`.
    content()
}

@Composable
private fun PasswordStrengthMeter(state: SignUpViewModel.UiState) {
    val color =
        when (state.passwordStrength) {
            1 -> PantopusColors.error
            2 -> PantopusColors.warning
            3 -> PantopusColors.success
            else -> PantopusColors.appBorder
        }
    Column(
        modifier = Modifier.testTag(SignUpScreenTags.STRENGTH),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            repeat(3) { index ->
                Box(
                    modifier =
                        Modifier
                            .weight(1f)
                            .height(5.dp)
                            .clip(RoundedCornerShape(3.dp))
                            .background(
                                if (index < state.passwordStrength) color else PantopusColors.appSurfaceSunken,
                            ),
                )
            }
            Text(
                text = state.passwordStrengthLabel,
                style = PantopusTextStyle.caption,
                color = color,
                modifier = Modifier.width(48.dp),
            )
        }
        Text(
            text = AuthValidation.passwordHint(state.password),
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextSecondary,
        )
    }
}

/**
 * Password input with show/hide toggle. Local to auth flows for now.
 */
@Composable
fun PasswordField(
    label: String,
    value: String,
    onValueChange: (String) -> Unit,
    state: PantopusFieldState,
    testTag: String,
    modifier: Modifier = Modifier,
) {
    var visible by remember { mutableStateOf(false) }
    Column(
        modifier = modifier,
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Text(
            text = label,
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
                    .border(
                        borderState(state),
                        RoundedCornerShape(Radii.md),
                    ).padding(horizontal = Spacing.s3),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            BasicTextField(
                value = value,
                onValueChange = onValueChange,
                textStyle = PantopusTextStyle.body.copy(color = PantopusColors.appText),
                cursorBrush = SolidColor(PantopusColors.primary600),
                singleLine = true,
                visualTransformation =
                    if (visible) VisualTransformation.None else PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                modifier =
                    Modifier
                        .weight(1f)
                        .testTag(testTag),
            )
            Box(
                modifier =
                    Modifier
                        .size(28.dp)
                        .clickable { visible = !visible }
                        .semantics {
                            contentDescription = if (visible) "Hide password" else "Show password"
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
        if (state is PantopusFieldState.Error) {
            Text(
                text = state.message,
                style = PantopusTextStyle.caption,
                color = PantopusColors.error,
            )
        }
    }
}

private fun borderState(state: PantopusFieldState) =
    BorderStroke(
        width = 1.dp,
        color =
            when (state) {
                is PantopusFieldState.Error -> PantopusColors.error
                PantopusFieldState.Valid -> PantopusColors.success
                PantopusFieldState.Default -> PantopusColors.appBorder
            },
    )

/**
 * Terms agreement checkbox with individually tappable Terms / Privacy
 * links.
 *
 * The checkbox and the sentence are **separate** hit targets: tapping a
 * link opens the A19 document and leaves [isOn] untouched, exactly like
 * RN's register screen, where the checkbox is its own `TouchableOpacity`
 * and the two link runs carry their own `onPress`
 * (`src/app/(auth)/register.tsx:303-341`). Wrapping the whole row in one
 * clickable (the previous native shape) is what made the documents
 * unreachable before sign-in. Mirrors iOS `TermsCheckbox`.
 */
@Composable
private fun TermsCheckbox(
    isOn: Boolean,
    onToggle: () -> Unit,
    onOpenLegal: (LegalDocument) -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier,
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Box(
            modifier =
                Modifier
                    .size(20.dp)
                    .clip(RoundedCornerShape(Radii.xs))
                    .background(if (isOn) PantopusColors.primary600 else PantopusColors.appSurface)
                    .border(
                        BorderStroke(
                            width = 1.5.dp,
                            color = if (isOn) PantopusColors.primary600 else PantopusColors.appBorderStrong,
                        ),
                        RoundedCornerShape(Radii.xs),
                    )
                    .toggleable(value = isOn, role = Role.Checkbox, onValueChange = { onToggle() })
                    .testTag(SignUpScreenTags.TERMS_TOGGLE)
                    .semantics {
                        contentDescription =
                            if (isOn) "Agreed to terms and privacy" else "Not agreed to terms and privacy"
                    },
            contentAlignment = Alignment.Center,
        ) {
            if (isOn) {
                PantopusIconImage(
                    icon = PantopusIcon.Check,
                    contentDescription = null,
                    size = 11.dp,
                    tint = PantopusColors.appTextInverse,
                )
            }
        }
        AuthLegalSentence(
            lead = "I agree to the ",
            termsLabel = "Terms",
            privacyLabel = "Privacy Policy",
            onOpenLegal = onOpenLegal,
            testTag = SignUpScreenTags.TERMS_LINKS,
            modifier = Modifier.weight(1f),
            style = PantopusTextStyle.small,
            plainColor = PantopusColors.appText,
        )
    }
}

/**
 * The top-of-form [ErrorBanner], scrolled into view when it appears: Create
 * account is usually pressed after scrolling down to the terms box, so the
 * banner would otherwise show up off screen.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun RevealedErrorBanner(
    error: AuthError,
    submitAttempt: Int,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val requester = remember { BringIntoViewRequester() }
    LaunchedEffect(error, submitAttempt) { requester.bringIntoView() }
    ErrorBanner(error = error, onDismiss = onDismiss, modifier = modifier.bringIntoViewRequester(requester))
}

@Composable
fun ErrorBanner(
    error: AuthError,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier =
            modifier
                .background(PantopusColors.errorBg, RoundedCornerShape(Radii.md))
                .padding(Spacing.s3),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.AlertCircle,
            contentDescription = null,
            size = 18.dp,
            tint = PantopusColors.error,
        )
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(
                text = "Couldn't complete that",
                style = PantopusTextStyle.small,
                color = PantopusColors.error,
            )
            Text(
                text = error.message,
                style = PantopusTextStyle.caption,
                color = PantopusColors.error,
            )
        }
        Box(
            modifier =
                Modifier
                    .clickable(onClick = onDismiss)
                    .semantics { contentDescription = "Dismiss error" },
        ) {
            PantopusIconImage(
                icon = PantopusIcon.X,
                contentDescription = null,
                size = Radii.xl,
                tint = PantopusColors.error,
            )
        }
    }
}
