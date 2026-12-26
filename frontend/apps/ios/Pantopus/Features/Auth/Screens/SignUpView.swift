//
//  SignUpView.swift
//  Pantopus
//
//  T6.1b Create-account form. Renders against `auth-frames.jsx` frame 2,
//  expanded to the 14 backend-required + optional fields per the P4 spec.
//  Uses the FormShell archetype with its new `bottomActionLabel` slot.
//

import SwiftUI

struct SignUpView: View {
    @Environment(AuthManager.self) private var auth
    @State private var viewModel: SignUpViewModel
    /// Return moves to the next field, which scrolls into view above the keyboard and the Create account bar.
    @FocusState private var focusedField: SignUpField?

    /// Referral code carried in from a `pantopus://join/:code` deep link.
    /// Seeds the optional Invite code field on first appear so it rides the
    /// register call as `invite_code`, exactly like RN's
    /// `/(auth)/register?invite_code=CODE`
    /// (`pantopus/frontend/apps/mobile/src/app/(auth)/register.tsx:129`).
    var inviteCode: String?
    /// Caller-supplied dismiss hook — invoked by the top-bar X.
    let onClose: () -> Void
    /// Push an A19 legal document. Fired by the individually-tappable
    /// "Terms" / "Privacy Policy" runs in the consent sentence, which must
    /// **not** toggle the acceptance checkbox — mirrors RN
    /// (`src/app/(auth)/register.tsx:303-341`).
    var onOpenLegal: (LegalDocument) -> Void = { _ in }
    /// "Already have an account? Sign in" — back to Log in.
    var onLogIn: (() -> Void)?
    /// Invoked when signUp returns 201, with the email that was registered
    /// so the host can push `AuthRoute.verifyEmail(email:)` onto the auth
    /// stack and the verify-email surface can render + resend correctly.
    /// The form comes along, for "Change email" to open again as it was filled in.
    let onSuccess: (String, SignUpViewModel) -> Void

    init(
        form: SignUpViewModel? = nil,
        inviteCode: String? = nil,
        onClose: @escaping () -> Void,
        onOpenLegal: @escaping (LegalDocument) -> Void = { _ in },
        onLogIn: (() -> Void)? = nil,
        onSuccess: @escaping (String, SignUpViewModel) -> Void
    ) {
        _viewModel = State(initialValue: form ?? SignUpViewModel())
        self.inviteCode = inviteCode
        self.onClose = onClose
        self.onOpenLegal = onOpenLegal
        self.onLogIn = onLogIn
        self.onSuccess = onSuccess
    }

    var body: some View {
        FormShell(
            title: "Create account",
            rightActionLabel: nil,
            bottomActionLabel: "Create account",
            isValid: viewModel.isValid,
            // Only a form someone has typed into asks "Discard changes?" on close.
            isDirty: viewModel.hasInput,
            isSaving: viewModel.isSubmitting,
            onClose: onClose,
            onCommit: submit,
            // The error banner sits at the top; Create account is usually
            // pressed after scrolling down to the terms box.
            scrollsToTopOnChange: viewModel.topLevelError.map(AnyHashable.init)
        ) {
            if let error = viewModel.topLevelError {
                ErrorBanner(error: error) { viewModel.clearTopLevelError() }
                    .padding(.horizontal, Spacing.s4)
                    .accessibilityIdentifier("signUpErrorBanner")
            }

            if hasInvite, viewModel.inviteSender != .invalid {
                invitedNote
            }

            OAuthButtonGroup(
                isLoading: viewModel.isSubmitting,
                onGoogle: { signIn(with: .google) },
                onApple: { signIn(with: .apple) },
                googleIdentifier: "signUpGoogleButton",
                appleIdentifier: "signUpAppleButton"
            )
            .padding(.horizontal, Spacing.s4)

            AuthOAuthTermsLine(identifier: "signUpLegalTermsLine", onOpenLegal: onOpenLegal)
                .padding(.horizontal, Spacing.s4)

            if let onLogIn {
                HStack(spacing: Spacing.s1) {
                    Text("Already have an account?")
                        .pantopusTextStyle(.small)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Button(action: onLogIn) {
                        Text("Sign in")
                            .pantopusTextStyle(.small)
                            .fontWeight(.semibold)
                            .foregroundStyle(Theme.Color.primaryInk)
                    }
                    .pointerHighlightsWords()
                    .accessibilityIdentifier("signUpLogInLink")
                }
                .frame(maxWidth: .infinity)
            }

            // First and last name are required (middle is optional), as on web:
            // they are how the household, neighbors and helpers know the person.
            // The username is made up server-side; Edit Profile can change it.
            FormFieldGroup("Your name") {
                firstNameField
                middleNameField
                lastNameField
            }

            FormFieldGroup("Account") {
                emailField
                passwordField
                confirmPasswordField
            }

            FormFieldGroup("Account type") {
                AccountTypePicker(selection: $viewModel.accountType)
                    .accessibilityIdentifier("signUpAccountTypePicker")
            }

            FormFieldGroup("Optional") {
                phoneField
                inviteCodeField
            }

            TermsCheckbox(
                isOn: Binding(get: { viewModel.agreedToTerms }, set: { viewModel.agreedToTerms = $0 }),
                onOpenLegal: onOpenLegal
            )
            .accessibilityIdentifier("signUpTermsCheckbox")
            .padding(.horizontal, Spacing.s4)
        }
        .toolbar(.hidden, for: .navigationBar)
        // Half folded like a book, the form keeps to one page instead of running its buttons across the crease.
        .readableColumnBesideFold()
        .onAppear { seedInviteCode() }
        .task { await seedInvitedEmail() }
        .task { await viewModel.loadInviteSender(code: inviteCode) }
        .onChange(of: viewModel.didSucceed) { _, succeeded in
            guard succeeded else { return }
            let email = viewModel.email.trimmingCharacters(in: .whitespaces).lowercased()
            viewModel.acknowledgeSuccess()
            onSuccess(email, viewModel)
        }
    }

    // MARK: - Invite

    /// True when the screen was reached from a `join/:code` link.
    private var hasInvite: Bool {
        !(inviteCode ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// RN swaps the sign-up subtitle for the invited copy when the register
    /// route carries `invite_code`
    /// (`pantopus/frontend/apps/mobile/src/app/(auth)/register.tsx:174`).
    private var invitedNote: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.userPlus, size: 16, color: Theme.Color.primaryInk)
            Text(invitedLine)
                .pantopusTextStyle(.small)
                .foregroundStyle(Theme.Color.appText)
            Spacer(minLength: 0)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.primary50)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .padding(.horizontal, Spacing.s4)
        .accessibilityIdentifier("signUpInvitedBanner")
    }

    /// "Sam invited you to Pantopus", as web's join page says; the general line
    /// until the inviter's name is known, or when it can't be read.
    private var invitedLine: String {
        if case let .named(name) = viewModel.inviteSender {
            return "\(name) invited you to Pantopus"
        }
        return "You've been invited to join Pantopus!"
    }

    /// Seed the optional Invite code field once, without clobbering a value
    /// the user typed themselves.
    private func seedInviteCode() {
        guard viewModel.inviteCode.isEmpty,
              let code = inviteCode?.trimmingCharacters(in: .whitespacesAndNewlines),
              !code.isEmpty else { return }
        viewModel.inviteCode = code
        viewModel.suggestedInviteCode = code
    }

    /// An emailed household invitation waiting for sign-in only works for its address, so the Email field
    /// starts with it, never over something the person already typed.
    private func seedInvitedEmail() async {
        guard viewModel.email.isEmpty, let email = await ParkedInvitationEmail.load(), viewModel.email.isEmpty else { return }
        viewModel.email = email
        viewModel.suggestedEmail = email
    }

    // MARK: - Field bindings

    private var emailField: some View {
        PantopusTextField(
            "Email",
            text: $viewModel.email,
            placeholder: "you@email.com",
            state: state(for: .email),
            keyboardType: .emailAddress,
            contentType: .emailAddress,
            identifier: "signUpEmailField"
        )
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .onChange(of: viewModel.email) { _, _ in viewModel.clearError(for: .email) }
        .focused($focusedField, equals: .email)
        .submitLabel(.next)
        .onSubmit { focusedField = .password }
    }

    private var passwordField: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            PantopusTextField(
                "Password",
                text: $viewModel.password,
                placeholder: "12+ characters",
                state: state(for: .password),
                isSecure: true,
                contentType: .newPassword,
                identifier: "signUpPasswordField"
            )
            .onChange(of: viewModel.password) { _, _ in viewModel.clearError(for: .password) }
            .focused($focusedField, equals: .password)
            .submitLabel(.next)
            .onSubmit { focusedField = .confirmPassword }
            PasswordStrengthMeter(score: viewModel.passwordStrength, label: viewModel.passwordStrengthLabel)
                .accessibilityIdentifier("signUpPasswordStrengthMeter")
        }
    }

    private var confirmPasswordField: some View {
        PantopusTextField(
            "Confirm password",
            text: $viewModel.confirmPassword,
            placeholder: "Repeat your password",
            state: state(for: .confirmPassword),
            isSecure: true,
            contentType: .newPassword,
            identifier: "signUpConfirmPasswordField"
        )
        .onChange(of: viewModel.confirmPassword) { _, _ in viewModel.clearError(for: .confirmPassword) }
        .focused($focusedField, equals: .confirmPassword)
        .submitLabel(.done)
        .onSubmit { focusedField = nil }
    }

    private var firstNameField: some View {
        PantopusTextField(
            "First name",
            text: $viewModel.firstName,
            placeholder: "Maria",
            state: state(for: .firstName),
            contentType: .givenName,
            identifier: "signUpFirstNameField"
        )
        .onChange(of: viewModel.firstName) { _, _ in viewModel.clearError(for: .firstName) }
        .focused($focusedField, equals: .firstName)
        .submitLabel(.next)
        .onSubmit { focusedField = .middleName }
    }

    private var middleNameField: some View {
        PantopusTextField(
            "Middle name (optional)",
            text: $viewModel.middleName,
            placeholder: "Optional",
            state: state(for: .middleName),
            contentType: .middleName,
            identifier: "signUpMiddleNameField"
        )
        .focused($focusedField, equals: .middleName)
        .submitLabel(.next)
        .onSubmit { focusedField = .lastName }
    }

    private var lastNameField: some View {
        PantopusTextField(
            "Last name",
            text: $viewModel.lastName,
            placeholder: "Kowalski",
            state: state(for: .lastName),
            contentType: .familyName,
            identifier: "signUpLastNameField"
        )
        .onChange(of: viewModel.lastName) { _, _ in viewModel.clearError(for: .lastName) }
        .focused($focusedField, equals: .lastName)
        .submitLabel(.next)
        .onSubmit { focusedField = .email }
    }

    private var phoneField: some View {
        PantopusTextField(
            "Phone (optional)",
            text: $viewModel.phoneNumber,
            placeholder: "+15555550123",
            state: state(for: .phoneNumber),
            keyboardType: .phonePad,
            contentType: .telephoneNumber,
            identifier: "signUpPhoneField"
        )
        .onChange(of: viewModel.phoneNumber) { _, _ in viewModel.clearError(for: .phoneNumber) }
    }

    private var inviteCodeField: some View {
        PantopusTextField(
            "Invite code (optional)",
            text: $viewModel.inviteCode,
            placeholder: "abc123",
            state: state(for: .inviteCode),
            identifier: "signUpInviteCodeField"
        )
        .textInputAutocapitalization(.never)
    }

    // MARK: - Helpers

    private func submit() {
        Task { await viewModel.submit(using: auth) }
    }

    private func signIn(with provider: OAuthProvider) {
        Task { await viewModel.signIn(with: provider, using: auth) }
    }

    private func state(for field: SignUpField) -> PantopusFieldState {
        if let message = visibleError(for: field) { return .error(message) }
        return .default
    }

    private func visibleError(for field: SignUpField) -> String? {
        if let active = viewModel.fieldErrors[field] { return active }
        if viewModel.hasAttemptedSubmit, let live = viewModel.validate(field) { return live }
        return nil
    }

    private static let maxDate: Date = // Today minus 18 years.
        Calendar.current.date(byAdding: .year, value: -18, to: Date()) ?? Date()

    private static let defaultDate: Date = Calendar.current.date(byAdding: .year, value: -25, to: Date()) ?? Date()
}

// MARK: - Subcomponents

/// Two-segment Personal / Business picker rendered as a token-styled
/// segmented control. Kept private to the SignUp feature for now; promote
/// if a second screen needs the same control.
private struct AccountTypePicker: View {
    @Binding var selection: SignUpAccountTypeChoice

    var body: some View {
        HStack(spacing: Spacing.s0) {
            ForEach(SignUpAccountTypeChoice.allCases) { choice in
                Button {
                    selection = choice
                } label: {
                    Text(choice.label)
                        .pantopusTextStyle(.small)
                        .fontWeight(.semibold)
                        .foregroundStyle(selection == choice
                            ? Theme.Color.appTextInverse
                            : Theme.Color.appText)
                        .frame(maxWidth: .infinity, minHeight: 36)
                        .background(selection == choice
                            ? Theme.Color.primary600
                            : Theme.Color.appSurface)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                }
                .pointerLift(cornerRadius: Radii.md)
                .accessibilityIdentifier("signUpAccountType\(choice.label)")
            }
        }
        .padding(Spacing.s1)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
    }
}

/// 3-band password strength meter — matches the design's `StrengthMeter`
/// from `auth-frames.jsx:489-517`.
private struct PasswordStrengthMeter: View {
    let score: Int
    let label: String

    private var color: SwiftUI.Color {
        switch score {
        case 1: Theme.Color.error
        case 2: Theme.Color.warning
        case 3: Theme.Color.success
        default: Theme.Color.appBorder
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            HStack(spacing: 6) {
                ForEach(0..<3, id: \.self) { index in
                    Capsule()
                        .fill(index < score ? color : Theme.Color.appSurfaceSunken)
                        .frame(height: 5)
                }
                Text(label)
                    .pantopusTextStyle(.caption)
                    .fontWeight(.semibold)
                    .foregroundStyle(color)
                    .frame(width: 48, alignment: .trailing)
            }
            Text("Min 12 chars · letters + numbers. Symbols make it stronger.")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }
}

/// Terms agreement checkbox with individually tappable Terms / Privacy
/// links.
///
/// The checkbox and the sentence are **separate** hit targets: tapping a
/// link opens the A19 document and leaves `isOn` untouched, exactly like
/// RN's register screen, where the checkbox is its own `TouchableOpacity`
/// and the two link runs carry their own `onPress`
/// (`src/app/(auth)/register.tsx:303-341`). Wrapping the whole row in one
/// Button (the previous native shape) is what made the documents
/// unreachable before sign-in.
private struct TermsCheckbox: View {
    @Binding var isOn: Bool
    let onOpenLegal: (LegalDocument) -> Void

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Button {
                isOn.toggle()
            } label: {
                RoundedRectangle(cornerRadius: Radii.xs, style: .continuous)
                    .fill(isOn ? Theme.Color.primary600 : SwiftUI.Color.clear)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.xs, style: .continuous)
                            .stroke(
                                isOn ? Theme.Color.primary600 : Theme.Color.appBorderStrong,
                                lineWidth: 1.5
                            )
                    )
                    .overlay {
                        if isOn {
                            Icon(.check, size: 11, color: Theme.Color.appTextInverse)
                        }
                    }
                    .frame(width: 20, height: 20)
                    .pointerHighlightsIcon(reach: 6)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("signUpTermsCheckboxToggle")
            .accessibilityLabel(isOn
                ? "Agreed to terms and privacy"
                : "Not agreed to terms and privacy")

            Text(AuthLegalLink.consentSentence)
                .pantopusTextStyle(.small)
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.leading)
                .legalLinkHandler(onOpenLegal)
                .accessibilityIdentifier("signUpTermsLinks")
            Spacer(minLength: Spacing.s0)
        }
    }
}

/// Inline top-of-form error banner. Mirrors `auth-frames.jsx` frame 6 —
/// red rounded card with alert-circle icon, headline, body.
struct ErrorBanner: View {
    let error: AuthError
    let onDismiss: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.alertCircle, size: 18, color: Theme.Color.error)
            VStack(alignment: .leading, spacing: 2) {
                Text("Couldn't complete that")
                    .pantopusTextStyle(.small)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.error)
                Text(error.errorDescription ?? "Try again in a moment.")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.error)
            }
            Spacer(minLength: Spacing.s0)
            Button(action: onDismiss) {
                Icon(.x, size: 16, color: Theme.Color.error)
                    .pointerHighlightsIcon()
            }
            .accessibilityLabel("Dismiss error")
        }
        .padding(Spacing.s3)
        .background(Theme.Color.errorBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
    }
}

#Preview {
    SignUpView(onClose: {}, onSuccess: { _, _ in })
        .environment(AuthManager.previewSignedOut)
}
