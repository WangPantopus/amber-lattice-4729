//
//  LoginView.swift
//  Pantopus
//
//  T6.1b Log-in screen redesigned against `auth-frames.jsx` frame 1
//  (default) and frame 6 (inline error banner on submit failure). Per Q3
//  the v1 surface is email-only, plus browser-based OAuth.
//
//  Persistent login (design §3 state C / D, §8): the screen reads the most
//  recent remembered account (`AuthManager.rememberedAccounts`) — a
//  non-secret display hint that survives sign-out — and shows a "Welcome
//  back" card (masked email) with the account's address filled into the
//  email field, so only the password is left; the email field carries
//  `.username` so Password AutoFill / passkeys (associated `webcredentials:`
//  domains) offer the saved password for it. A session that ended with a
//  security code shows the "signed out for security" banner.
//

// swiftlint:disable file_length type_body_length

import SwiftUI

/// The login field the keyboard is in.
private enum LoginField: Hashable {
    case email, password
}

struct LoginView: View {
    @Environment(AuthManager.self) private var auth
    @State private var viewModel = LoginViewModel()
    @State private var path: [AuthRoute] = []
    @State private var showPassword: Bool = false
    /// The form Create account just sent, in memory only: "Change email" opens it again.
    @State private var signedUpForm: SignUpViewModel?
    @State private var showRemoveConfirmation = false
    @State private var deepLink = DeepLinkRouter.shared
    /// The window this is in: signed out in two windows, an email's link opens in the one in use.
    @Environment(\.appSceneID) private var sceneID
    @FocusState private var focusedField: LoginField?
    /// Over the Place funnel, an X that closes Log in back to the address
    /// preview. Only this first screen shows it: a screen pushed from here
    /// (Create account from a friend's link, Forgot password, Terms) keeps
    /// just its own close or back.
    var onClose: (() -> Void)?
    /// The address preview's Continue opens Create account first, with Log in under it. Its X closes back
    /// to the preview until Log in has shown; after that it goes back to Log in, as on Android.
    @State private var signUpIsFirst: Bool
    /// The iPhone Duo's fold where it crosses the form's scroll view, in the scroll view's coordinates.
    @State private var fold: CGRect?
    /// Where the fields start in the form's column, measured from its top (the column as it rests, unscrolled).
    @State private var fieldsTop: CGFloat = 0

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                VStack(spacing: Spacing.s0) {
                    Spacer(minLength: Spacing.s10)
                    BrandLockup()
                        .padding(.bottom, Spacing.s10)
                        .hiddenBesideAuthBrand()

                    VStack(spacing: Spacing.s2) {
                        Text(headerOverline, style: .overline)
                            .foregroundStyle(Theme.Color.primaryInk)
                            .tracking(1.2)
                        Text(headerTitle)
                            .pantopusTextStyle(.h2)
                            .foregroundStyle(Theme.Color.appText)
                            .accessibilityAddTraits(.isHeader)
                        Text(headerSubtitle)
                            .pantopusTextStyle(.small)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .multilineTextAlignment(.center)
                    }
                    .padding(.horizontal, Spacing.s5)
                    .padding(.bottom, Spacing.s5)

                    LoginWaitingLinkNote()

                    if let security = viewModel.securityMessage {
                        SecuritySignOutBanner(message: security) { viewModel.dismissSecurityMessage(using: auth) }
                            .padding(.horizontal, Spacing.s5)
                            .padding(.bottom, Spacing.s3)
                            .accessibilityIdentifier("loginSessionEndBanner")
                    }

                    if let remembered = viewModel.rememberedAccount {
                        RememberedAccountCard(hint: remembered) {
                            showRemoveConfirmation = true
                        }
                        .alert(
                            "Remove this account from this device?",
                            isPresented: $showRemoveConfirmation
                        ) {
                            Button("Remove account", role: .destructive) {
                                Task {
                                    await viewModel.forgetRememberedAccount(userId: remembered.userId, using: auth)
                                }
                            }
                            .accessibilityIdentifier("loginRemoveAccountConfirm")
                            Button("Cancel", role: .cancel) {}
                                .accessibilityIdentifier("loginRemoveAccountCancel")
                        } message: {
                            Text("You'll need to sign in again on this device. Your account itself is not deleted.")
                        }
                        .padding(.horizontal, Spacing.s5)
                        .padding(.bottom, Spacing.s3)
                    }

                    if let error = viewModel.errorMessage {
                        ErrorBanner(error: error, onDismiss: viewModel.clearError)
                            .padding(.horizontal, Spacing.s5)
                            .padding(.bottom, Spacing.s3)
                            .accessibilityIdentifier("loginErrorBanner")
                    }

                    if let info = viewModel.infoMessage {
                        LoginNote(icon: .mail, text: info, identifier: "loginInfoBanner")
                    }

                    // Half folded like a laptop, the fold runs across the form: the heading stays above it and the
                    // fields start below it, instead of a field or "Forgot password?" sitting on the crease.
                    Color.clear
                        .frame(height: fieldsGap)
                        .onGeometryChange(for: CGFloat.self) { proxy in
                            proxy.frame(in: .named(Self.column)).minY
                        } action: { fieldsTop = $0 }

                    VStack(spacing: Spacing.s3) {
                        // `.username` (not `.emailAddress`) so Password AutoFill
                        // and passkeys associated via `webcredentials:` offer the
                        // saved credential for the remembered account.
                        PantopusTextField(
                            "Email",
                            text: $viewModel.email,
                            placeholder: "you@email.com",
                            state: viewModel.emailFieldState,
                            keyboardType: .emailAddress,
                            contentType: .username,
                            identifier: "loginEmailField"
                        )
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .onChange(of: viewModel.email) { _, _ in viewModel.clearError() }
                        // Return moves on to the password, and the password's return signs in.
                        .focused($focusedField, equals: .email)
                        .submitLabel(.next)
                        .onSubmit { focusedField = .password }

                        PasswordField(
                            value: $viewModel.password,
                            isVisible: $showPassword,
                            state: viewModel.passwordFieldState,
                            identifier: "loginPasswordField",
                            onChange: { viewModel.clearError() },
                            trailingLink: ("Forgot password?", { path.append(.forgotPassword) })
                        )
                        .focused($focusedField, equals: .password)
                        .submitLabel(.go)
                        .onSubmit(submitFromKeyboard)
                    }
                    .padding(.horizontal, Spacing.s5)

                    Button(action: signIn) {
                        Group {
                            if viewModel.isLoading {
                                ProgressView()
                                    .tint(Theme.Color.appTextInverse)
                            } else {
                                HStack(spacing: Spacing.s1) {
                                    Text("Sign in")
                                        .pantopusTextStyle(.body)
                                        .fontWeight(.semibold)
                                    Icon(.arrowRight, size: 16, color: Theme.Color.appTextInverse)
                                }
                            }
                        }
                        .foregroundStyle(Theme.Color.appTextInverse)
                        .frame(maxWidth: .infinity, minHeight: 48)
                    }
                    .background(
                        viewModel.canSubmit ? Theme.Color.primary600 : Theme.Color.appBorderStrong
                    )
                    .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .pointerLift(cornerRadius: Radii.lg)
                    .padding(.horizontal, Spacing.s5)
                    .padding(.top, Spacing.s5)
                    .disabled(!viewModel.canSubmit)
                    .accessibilityIdentifier("loginSubmitButton")
                    .accessibilityLabel(viewModel.isLoading ? "Signing in" : "Sign in")
                    .id(LoginKeyboardReveal.submitID)

                    // Unverified sign-in is a dead end without this: the
                    // backend 403s with "Please verify your email before
                    // signing in." (`backend/routes/users.js:1639`) and RN
                    // reveals the same link on that error
                    // (`(auth)/login.tsx:190`).
                    if viewModel.canResendVerification {
                        Button {
                            resendVerification()
                        } label: {
                            Text(
                                viewModel.isResendingVerification
                                    ? "Sending verification…"
                                    : "Resend verification email"
                            )
                            .pantopusTextStyle(.small)
                            .fontWeight(.semibold)
                            .foregroundStyle(Theme.Color.primaryInk)
                            .frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .buttonStyle(.plain)
                        .pointerHighlight(cornerRadius: Radii.md)
                        .disabled(viewModel.isResendingVerification || viewModel.isLoading)
                        .padding(.horizontal, Spacing.s5)
                        .padding(.top, Spacing.s2)
                        .accessibilityIdentifier("loginResendVerificationButton")
                        .accessibilityLabel("Resend verification email")
                    }

                    // Web's login (`(auth)/login/page.tsx`) separates the two
                    // sign-in methods with a hairline carrying "Or continue
                    // with"; the same intent in the iOS idiom.
                    AuthMethodDivider()
                        .padding(.horizontal, Spacing.s5)
                        .padding(.top, Spacing.s5)
                        .padding(.bottom, Spacing.s4)

                    OAuthButtonGroup(
                        isLoading: viewModel.isLoading,
                        onGoogle: { signIn(with: .google) },
                        onApple: { signIn(with: .apple) },
                        googleIdentifier: "loginGoogleButton",
                        appleIdentifier: "loginAppleButton",
                        lastUsed: viewModel.lastUsedOAuthProvider
                    )
                    .padding(.horizontal, Spacing.s5)
                    .padding(.bottom, Spacing.s3)

                    // Sits directly under the two OAuth buttons because it
                    // describes only those two — it travels with them.
                    AuthOAuthTermsLine(identifier: "loginLegalTermsLine") { document in
                        path.append(.legal(document))
                    }
                    .padding(.horizontal, Spacing.s5)

                    HStack(spacing: Spacing.s1) {
                        Text("New to Pantopus?")
                            .pantopusTextStyle(.small)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                        Button {
                            path.append(.signUp(inviteCode: nil))
                        } label: {
                            Text("Create account")
                                .pantopusTextStyle(.small)
                                .fontWeight(.semibold)
                                .foregroundStyle(Theme.Color.primaryInk)
                        }
                        .pointerHighlightsWords()
                        .accessibilityIdentifier("loginCreateAccountLink")
                    }
                    .padding(.top, Spacing.s4)

                    Spacer(minLength: Spacing.s10)

                    AuthTrustFooter()
                        .padding(.bottom, Spacing.s4)
                }
                .frame(maxWidth: .infinity)
                .fillsRoomBesideAuthBrand()
                .coordinateSpace(.named(Self.column))
            }
            .readsActiveFold($fold)
            .modifier(LoginKeyboardReveal(isEditing: focusedField != nil))
            .background(Theme.Color.appSurface)
            .overlay(alignment: .topTrailing) {
                if let onClose {
                    Button(action: onClose) {
                        Icon(.x, size: 20, color: Theme.Color.appTextSecondary)
                            .frame(width: Spacing.s12, height: Spacing.s12)
                    }
                    .buttonStyle(.plain)
                    .pointerHighlight(cornerRadius: Radii.pill)
                    .mailClosesOnEscape(
                        "Back to address preview",
                        dropsWords: !viewModel.email.isEmpty || !viewModel.password.isEmpty,
                        perform: onClose
                    )
                    .accessibilityLabel("Back to address preview")
                    .accessibilityIdentifier("place.launch.dismissLogin")
                    .padding(.trailing, Spacing.s4)
                    // On an iPad the X sits in the window's top-right corner rather than at the column's edge.
                    .frame(maxWidth: .infinity, alignment: .trailing)
                    .topBarSpansWindow()
                }
            }
            // Half folded like a book, the form keeps to one page instead of running its buttons across the crease.
            .readableColumnBesideFold()
            .readableColumn()
            .navigationBarHidden(true)
            .swipesBackFromEdge()
            .navigationDestination(for: AuthRoute.self) { route in
                Group {
                    switch route {
                    case .login:
                        EmptyView()
                    case let .legal(document):
                        LegalContentView(document: document) {
                            if !path.isEmpty { path.removeLast() }
                        }
                        .navigationBarBackButtonHidden(true)
                    case let .signUp(inviteCode):
                        signUpScreen(inviteCode: inviteCode)
                    case .forgotPassword:
                        // Starts with the address typed at sign-in.
                        ForgotPasswordView(email: viewModel.email) {
                            if !path.isEmpty { path.removeLast() }
                        }
                    case let .resetPassword(token):
                        SetNewPasswordView(
                            token: token,
                            onBack: { if !path.isEmpty { path.removeLast() } },
                            onContinue: { path = [] }
                        )
                        // A newer link opened while this page is up starts it over, instead of leaving the old link's answer.
                        .id(token)
                    case let .verifyEmail(email, token):
                        VerifyEmailView(
                            email: email,
                            token: token,
                            softGate: true,
                            onDone: { path = [] },
                            onChangeEmail: { newEmail in
                                // Route back to signup so the user can re-enter
                                // an email. The backend's email-change flow is
                                // documented in `docs/mobile/auth-backend-contracts.md`
                                // §2; today we restart signup with the new value.
                                // The form as it was filled in, with the address just typed.
                                let form = signedUpForm ?? SignUpViewModel()
                                form.email = newEmail
                                signedUpForm = form
                                path = [.signUp(inviteCode: nil)]
                            },
                            onConfirmed: continueToLogin(confirmedEmail:)
                        )
                    case let .verifyEmailLanding(token, email):
                        VerifyEmailLandingView(
                            email: email,
                            token: token,
                            // No session after verification (backend revokes it).
                            // The phone that signed up signs in with the password it
                            // was given; otherwise back to login from that address.
                            onContinue: { continueAfterConfirmation(email: email) },
                            onUseDifferentEmail: { path = [.signUp(inviteCode: nil)] }
                        )
                        .id(token)
                    case let .error(authError):
                        AuthErrorView(
                            error: authError,
                            onRetry: nil
                        ) { if !path.isEmpty { path.removeLast() } }
                    }
                }
                .readableColumn()
            }
            .onAppear {
                viewModel.prepare(using: auth)
                consumeAuthDeepLinkIfNeeded()
            }
            .onChange(of: deepLink.pending(in: sceneID)) { _, _ in consumeAuthDeepLinkIfNeeded() }
            .onChange(of: path) { _, newPath in if newPath.isEmpty { signUpIsFirst = false } }
        }
        // On an iPad and the open Duo, Log in and every screen it pushes sit beside the brand.
        .besideAuthBrand()
    }

    /// After a confirmed email, back to the login screen: sign-in starts from that address.
    private func continueToLogin(confirmedEmail: String?) {
        viewModel.prefill(confirmedEmail: confirmedEmail)
        path = []
    }

    /// Pulls the `auth/reset-password` / `auth/verify-email` / `join/:code`
    /// destinations off `DeepLinkRouter` and pushes the matching `AuthRoute`
    /// onto the stack. Anything else stays pending for the signed-in router
    /// to consume after sign-in. Idempotent on re-entry.
    private func consumeAuthDeepLinkIfNeeded() {
        guard let pending = deepLink.pending(in: sceneID) else { return }
        switch pending {
        case let .resetPassword(token):
            _ = deepLink.consume()
            path = [.resetPassword(token: token)]
        case let .verifyEmail(token, email):
            // The email's deep link always carries a token → land on the
            // §1B-2 post-tap landing, not the pre-tap "we sent you a link"
            // surface (which sign-up reaches with token == nil).
            _ = deepLink.consume()
            path = [.verifyEmailLanding(token: token, email: email)]
        case let .joinInvite(code):
            // A referral link opened by a signed-out visitor. RN replaces the
            // login redirect with `/(auth)/register?invite_code=CODE`
            // (`src/app/_layout.tsx:76`), so land straight on Create account
            // with the code carried into the form.
            _ = deepLink.consume()
            path = [.signUp(inviteCode: code)]
        default:
            break
        }
    }

    private func signIn() {
        // Close the keyboard so the result (or the error banner above the fields) is in view.
        focusedField = nil
        Task { await viewModel.signIn(using: auth) }
    }

    /// The password's return key: sign in when the form is complete, otherwise go to the field that needs fixing.
    private func submitFromKeyboard() {
        if viewModel.canSubmit {
            signIn()
        } else if AuthValidation.email(viewModel.email) != nil {
            focusedField = .email
        } else {
            focusedField = .password
        }
    }

    private func signIn(with provider: OAuthProvider) {
        Task { await viewModel.signIn(with: provider, using: auth) }
    }

    private func resendVerification() {
        Task { await viewModel.resendVerification(using: auth) }
    }
}

private extension LoginView {
    static let column = "loginColumn"

    /// Room before the fields while the Duo's fold runs across the screen (tabletop), so they start just below it.
    /// The fold is read on the scroll view, which doesn't move, and the fields' top in the column as it rests, so the
    /// gap holds still while the form scrolls. None for a fold down the screen (book) or no fold.
    var fieldsGap: CGFloat {
        guard let fold, fold.width > fold.height, fieldsTop < fold.maxY else { return 0 }
        return fold.maxY - fieldsTop
    }

    /// Create account. A friend's link that arrives while it is open swaps the code on the screen already showing,
    /// which filled in its code and inviter only when it opened; one screen per code starts Create account over for
    /// the new link, as Android does.
    func signUpScreen(inviteCode: String?) -> some View {
        SignUpView(
            form: signedUpForm,
            inviteCode: inviteCode,
            onClose: closeSignUp,
            onOpenLegal: { document in path.append(.legal(document)) },
            onLogIn: { path = [] },
            onSuccess: { email, form in
                // "Change email" comes back to this form with everything but the address as it was.
                signedUpForm = form
                // Backend hard-gates login on email_confirmed_at
                // today (see docs/mobile/auth-backend-contracts.md
                // §"Backend gap discovered"). Route through the
                // verify-email surface until soft-gate lands;
                // we hand it the email so the body copy + resend
                // CTA render correctly.
                path = [.verifyEmail(email: email, token: nil)]
            }
        )
        .id(inviteCode)
    }

    /// Right after confirming an email this is someone new, not a return: the header says so.
    var headerOverline: String {
        viewModel.arrivedConfirmed ? "Email confirmed" : "Welcome back"
    }

    var headerTitle: String {
        viewModel.arrivedConfirmed ? "Sign in to finish" : "Sign in to Pantopus"
    }

    var headerSubtitle: String {
        viewModel.arrivedConfirmed ? "Use the password you chose when you signed up." : "Pick up where you left off on your block."
    }

    /// After the email link: signed in when this phone just signed up with that address.
    func continueAfterConfirmation(email: String?) {
        Task {
            if await auth.signInAfterConfirmation(email: email) != .signedIn {
                continueToLogin(confirmedEmail: email)
            }
        }
    }

    /// Create account opened by the address preview's Continue closes back to
    /// the preview, like Log in's own X; reached from Log in, it goes back there.
    func closeSignUp() {
        if signUpIsFirst, path.count == 1, let onClose {
            onClose()
        } else if !path.isEmpty {
            path.removeLast()
        }
    }
}

extension LoginView {
    init(startsOnSignUp: Bool = false, onClose: (() -> Void)? = nil) {
        _signUpIsFirst = State(initialValue: startsOnSignUp)
        self.onClose = onClose
        _path = State(initialValue: startsOnSignUp ? [.signUp(inviteCode: nil)] : [])
    }

    /// A shared link opened before signing in waits in `PendingDeepLinkStore`
    /// and opens once the person is in. Say what it is, so someone new who
    /// tapped a neighbor's plan doesn't meet a bare "Welcome back".
    @MainActor static func waitingLine(path: String? = PendingDeepLinkStore.peek()) -> String? {
        guard let path, let url = URL(string: path) else { return nil }
        let thing: String
        switch DeepLinkRouter.shared.resolve(url: url) {
        case .plan, .planRequests, .planGuests, .planCheck, .planChange: thing = "open the plan you were sent"
        case .post: thing = "open the post you were sent"
        case .supportTrain, .supportTrainManage: thing = "open the Support Train you were sent"
        case .invite: thing = "answer your invitation"
        case .unknown, .resetPassword, .verifyEmail, .joinInvite: return nil
        default: thing = "open the link you were sent"
        }
        return "Sign in or create an account to \(thing)."
    }
}

// MARK: - Login subcomponents

/// A tinted one-line note above the login form.
private struct LoginNote: View {
    let icon: PantopusIcon
    let text: String
    let identifier: String

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(icon, size: 16, color: Theme.Color.primaryInk)
            Text(text)
                .pantopusTextStyle(.small)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.primary100)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .padding(.horizontal, Spacing.s5)
        .padding(.bottom, Spacing.s3)
        .accessibilityIdentifier(identifier)
    }
}

/// What a shared link is waiting to show once the person signs in; nothing
/// when no link waits. Re-read when another link arrives.
private struct LoginWaitingLinkNote: View {
    @State private var deepLink = DeepLinkRouter.shared
    @State private var text: String?

    /// An invitation says who sent it and to which address, once the server has answered.
    private func read() async {
        text = LoginView.waitingLine()
        if let invitation = await ParkedInvitation.load(), !Task.isCancelled { text = invitation.signInNote }
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            Color.clear.frame(height: 0)
            if let text {
                LoginNote(icon: .link, text: text, identifier: "loginWaitingLink")
            }
        }
        .task(id: deepLink.parkedArrivals) { await read() }
    }
}

/// Keeps "Log in" in view above the keyboard while a field is being edited; on a small phone the keyboard
/// otherwise covers it.
private struct LoginKeyboardReveal: ViewModifier {
    static let submitID = "loginSubmit"
    let isEditing: Bool

    func body(content: Content) -> some View {
        ScrollViewReader { proxy in
            content.onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in
                guard isEditing else { return }
                withAnimation(.easeOut(duration: 0.2)) {
                    proxy.scrollTo(Self.submitID, anchor: .bottom)
                }
            }
        }
    }
}

/// Centered brand lockup — the horizontal `PantopusLockup` at 36pt with the
/// tagline beneath. The canonical lockup owns the mark/wordmark gap and the
/// x-height optical centring, so no auth screen hand-rolls a stack of its
/// own; Android's login draws the identical `PantopusLockup(size = 36.dp)`.
private struct BrandLockup: View {
    var body: some View {
        VStack(spacing: Spacing.s2) {
            PantopusLockup(size: 36)
            Text("Your home, verified.")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Pantopus — Your home, verified.")
    }
}

/// Hairline + centred label separating the password form from the OAuth
/// block, mirroring web's "Or continue with" rule.
private struct AuthMethodDivider: View {
    var body: some View {
        HStack(spacing: Spacing.s3) {
            line
            Text("Or continue with")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
            line
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Or continue with")
        .accessibilityIdentifier("loginOAuthDivider")
    }

    private var line: some View {
        Rectangle()
            .fill(Theme.Color.appBorder)
            .frame(height: 1)
    }
}

/// Password input with show/hide eye toggle. Optional trailing link (used
/// for "Forgot password?" inline link in the design).
struct PasswordField: View {
    @Binding var value: String
    @Binding var isVisible: Bool
    let state: PantopusFieldState
    let identifier: String
    let onChange: () -> Void
    /// Optional inline link rendered next to the label — typically
    /// `"Forgot password?"`.
    let trailingLink: (label: String, action: () -> Void)?

    @FocusState private var isFocused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            HStack {
                Text("Password")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Spacer()
                if let trailingLink {
                    Button(action: trailingLink.action) {
                        Text(trailingLink.label)
                            .pantopusTextStyle(.caption)
                            .fontWeight(.semibold)
                            .foregroundStyle(Theme.Color.primaryInk)
                    }
                    .pointerHighlightsWords()
                    .accessibilityIdentifier("loginForgotPasswordLink")
                }
            }

            HStack(spacing: Spacing.s2) {
                Group {
                    // Words, not dots: a dotted placeholder reads as a password already entered.
                    if isVisible {
                        TextField("Enter your password", text: $value)
                            .textContentType(.password)
                            .autocorrectionDisabled()
                            .textInputAutocapitalization(.never)
                    } else {
                        SecureField("Enter your password", text: $value)
                            .textContentType(.password)
                    }
                }
                .accessibilityLabel("Password")
                .accessibilityIdentifier(identifier)
                .focused($isFocused)
                .onChange(of: value) { _, _ in onChange() }

                Button {
                    isVisible.toggle()
                } label: {
                    Icon(.eye, size: 16, color: Theme.Color.appTextSecondary)
                        .frame(width: 28, height: 28)
                        .hitArea(horizontal: 8, vertical: 8)
                }
                .pointerHighlight(cornerRadius: Radii.pill)
                .accessibilityLabel(isVisible ? "Hide password" : "Show password")
                .accessibilityIdentifier("loginPasswordVisibilityToggle")

                Group {
                    if case .error = state {
                        Icon(.alertCircle, size: 18, color: Theme.Color.error)
                    } else if case .valid = state {
                        Icon(.check, size: 18, color: Theme.Color.success)
                    }
                }
                .allowsHitTesting(false)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 44)
            // A tap anywhere in the box types in the password, not only on its line of text.
            .typesInFieldOnTap($isFocused)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(borderColor, lineWidth: 1)
            )

            if case let .error(message) = state {
                Text(message)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.error)
            }
        }
    }

    private var borderColor: SwiftUI.Color {
        switch state {
        case .error: Theme.Color.error
        case .valid: Theme.Color.success
        case .default: Theme.Color.appBorder
        }
    }
}

/// "Welcome back, Ying · y•••@gmail.com" card above the sign-in controls
/// when a remembered account exists (design §3 state C). The form below is
/// filled in with that account's address; nothing here authenticates.
/// "Not you?" forgets the hint on this device.
struct RememberedAccountCard: View {
    let hint: AccountHint
    let onForget: () -> Void

    var body: some View {
        HStack(spacing: Spacing.s3) {
            ZStack {
                Circle().fill(Theme.Color.personalBg)
                if let url = hint.avatarUrl {
                    AsyncImage(url: url) { phase in
                        switch phase {
                        case let .success(image): image.resizable().scaledToFill()
                        default: initialsLabel
                        }
                    }
                } else {
                    initialsLabel
                }
            }
            .frame(width: 40, height: 40)
            .clipShape(Circle())
            .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: Spacing.s0) {
                Text(greeting)
                    .pantopusTextStyle(.small)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                    .accessibilityIdentifier("loginRememberedAccountName")
                if let email = hint.maskedEmail, !email.isEmpty {
                    Text(email)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(1)
                        .accessibilityIdentifier("loginRememberedAccountEmail")
                }
            }
            Spacer(minLength: Spacing.s2)
            Button(action: onForget) {
                Text("Not you?")
                    .pantopusTextStyle(.caption)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minHeight: 44)
            }
            .buttonStyle(.plain)
            .pointerHighlightsWords()
            .accessibilityIdentifier("loginRememberedAccountForget")
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .background(Theme.Color.primary25)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(Theme.Color.primary100, lineWidth: 1)
        )
        .accessibilityIdentifier("loginRememberedAccount")
    }

    private var greeting: String {
        if let name = ContinueAsViewModel.firstName(of: hint.displayName) {
            return "Welcome back, \(name)"
        }
        return "Welcome back"
    }

    private var initialsLabel: some View {
        Text(initials)
            .pantopusTextStyle(.small)
            .foregroundStyle(Theme.Color.personal)
    }

    private var initials: String {
        let parts = (hint.displayName ?? "").split(separator: " ").prefix(2).compactMap { $0.first.map(String.init) }
        if !parts.isEmpty { return parts.joined().uppercased() }
        return hint.maskedEmail?.first.map { String($0).uppercased() } ?? "?"
    }
}

/// "You were signed out for security. Sign in again." — shown when the
/// previous session ended with one of the contract's security codes
/// (`SessionEndReason.isSecurity`), or the plain-expiry copy otherwise.
struct SecuritySignOutBanner: View {
    let message: String
    let onDismiss: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.shieldAlert, size: 18, color: Theme.Color.warning)
            Text(message)
                .pantopusTextStyle(.small)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s0)
            Button(action: onDismiss) {
                Icon(.x, size: 16, color: Theme.Color.appTextSecondary)
                    .pointerHighlightsIcon()
            }
            .accessibilityLabel("Dismiss")
            .accessibilityIdentifier("loginSessionEndBannerDismiss")
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.warningBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
    }
}

/// Trust footer used at the bottom of every auth surface — mirrors
/// `auth-frames.jsx:247-260`.
struct AuthTrustFooter: View {
    var body: some View {
        HStack(spacing: Spacing.s1) {
            Icon(.shieldCheck, size: 12, color: Theme.Color.appTextSecondary)
            Text("Encrypted connection")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .accessibilityLabel("Encrypted connection")
    }
}

struct OAuthButtonGroup: View {
    let isLoading: Bool
    let onGoogle: () -> Void
    let onApple: () -> Void
    let googleIdentifier: String
    let appleIdentifier: String
    /// The provider the remembered account last signed in with — its
    /// button gets a "Last used" marker (design §3 state C).
    var lastUsed: OAuthProvider?

    var body: some View {
        VStack(spacing: Spacing.s2) {
            oauthButton(
                title: "Continue with Google",
                identifier: googleIdentifier,
                isLastUsed: lastUsed == .google,
                action: onGoogle
            )
            oauthButton(
                title: "Continue with Apple",
                identifier: appleIdentifier,
                isLastUsed: lastUsed == .apple,
                action: onApple
            )
        }
    }

    private func oauthButton(
        title: String,
        identifier: String,
        isLastUsed: Bool,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            ZStack {
                Text(title)
                    .pantopusTextStyle(.body)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .frame(maxWidth: .infinity, minHeight: 48)
                if isLastUsed {
                    HStack {
                        Spacer()
                        StatusChip("Last used", variant: .info)
                            .padding(.trailing, Spacing.s3)
                            .accessibilityIdentifier("\(identifier)LastUsed")
                    }
                }
            }
        }
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorderStrong, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .pointerLift(cornerRadius: Radii.lg)
        .disabled(isLoading)
        .accessibilityIdentifier(identifier)
    }
}

@Observable
@MainActor
final class LoginViewModel {
    var email: String = ""
    var password: String = ""
    var isLoading: Bool = false
    /// Typed error surface so the redesigned banner can render an icon +
    /// headline + body rather than a single string. Older callers can read
    /// `errorMessage?.errorDescription` for the legacy stringy form.
    private(set) var errorMessage: AuthError?
    /// Neutral confirmation shown after a successful resend — the backend's
    /// anti-enumeration message (`backend/routes/users.js:3322`).
    private(set) var infoMessage: String?
    /// True while `POST /api/users/resend-verification` is in flight.
    private(set) var isResendingVerification: Bool = false

    /// The most recent remembered account on this device. Drives the
    /// "Welcome back" card, the filled-in email and the "Last used" OAuth
    /// marker.
    private(set) var rememberedAccount: AccountHint?
    /// The address filled in from `rememberedAccount` (once per screen), so
    /// "Not you?" can take it back out without touching anything typed.
    private var prefilledEmail: String?
    /// "You were signed out for security…" when the last session ended
    /// with a security code; dismissable.
    private(set) var securityMessage: String?
    /// The banner is dismissed per screen instance: `AuthManager
    /// .sessionEndReason` outlives it (it is only cleared by the next
    /// successful sign-in), so `prepare` must not resurrect it on the next
    /// `onAppear`.
    private var didDismissSecurityMessage = false
    private var rememberedHintDismissed = false

    var canSubmit: Bool {
        !isLoading && AuthValidation.email(email) == nil && password.count >= 6
    }

    /// True once a confirmed email led here: the header says so instead of "Welcome back".
    private(set) var arrivedConfirmed = false

    /// The address a person just confirmed: sign-in starts from it.
    func prefill(confirmedEmail: String?) {
        arrivedConfirmed = true
        guard let confirmedEmail, !confirmedEmail.isEmpty else { return }
        email = confirmedEmail
    }

    /// Read the remembered account + the reason the last session ended, and
    /// fill in the remembered address. Idempotent; called from `onAppear`.
    func prepare(using auth: AuthManager) {
        // Still `.resumable` here only behind "Use a different account" on the
        // Continue-as card: that person asked for a blank form, not this account.
        let isDifferentAccount = if case .resumable = auth.state { true } else { false }
        rememberedAccount = rememberedHintDismissed || isDifferentAccount ? nil : auth.rememberedAccounts.first
        prefillRememberedEmail()
        if let reason = auth.sessionEndReason, securityMessage == nil, !didDismissSecurityMessage {
            securityMessage = reason.message
        }
    }

    /// Put the remembered account's address in the email field so only the
    /// password is left. Once per screen, only into an empty field, and not
    /// for an Apple / Google account (its "Last used" button is the way back).
    private func prefillRememberedEmail() {
        guard prefilledEmail == nil, email.isEmpty, let remembered = rememberedAccount,
              let address = remembered.email, !address.isEmpty else { return }
        switch remembered.lastMethod {
        case .apple, .google:
            return
        case .password, .passkey, .resume, nil:
            email = address
            prefilledEmail = address
        }
    }

    /// OAuth provider the remembered account last used, if any.
    var lastUsedOAuthProvider: OAuthProvider? {
        switch rememberedAccount?.lastMethod {
        case .apple: .apple
        case .google: .google
        default: nil
        }
    }

    /// "Not you?" on the remembered-account card: forget the hint (and any
    /// stored tokens for that user) on this device.
    func forgetRememberedAccount(userId: String? = nil, using auth: AuthManager) async {
        guard !isLoading, let remembered = rememberedAccount,
              userId == nil || userId == remembered.userId else { return }
        rememberedHintDismissed = true
        // Whatever the user typed stays; this visit's hint and the address it filled in go.
        rememberedAccount = nil
        if let prefilledEmail, email == prefilledEmail {
            email = ""
        }
        isLoading = true
        defer { isLoading = false }
        await auth.removeRememberedAccount(userId: remembered.userId)
    }

    /// Dismissing is final: the reason is cleared on `AuthManager` too, so a
    /// later login screen (after a trip to sign-up, or the next launch)
    /// does not resurrect a banner the user already read.
    func dismissSecurityMessage(using auth: AuthManager? = nil) {
        securityMessage = nil
        didDismissSecurityMessage = true
        auth?.setSessionEndReason(nil)
    }

    /// Only the sign-in refusal for an unconfirmed email offers email recovery.
    /// Device-verification outages also mention "verify", but resending an
    /// email cannot resolve those failures.
    var canResendVerification: Bool {
        errorMessage == .serverError("Please verify your email before signing in.")
    }

    /// `POST /api/users/resend-verification` (route
    /// `backend/routes/users.js:3322`) — mirrors RN
    /// `login.tsx:60`. Requires an email in the field; the response is
    /// always the same generic message whether or not the account exists.
    func resendVerification(using auth: AuthManager) async {
        let trimmed = email.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            errorMessage = .serverError("Enter your email first to resend verification.")
            return
        }
        guard !isResendingVerification else { return }
        isResendingVerification = true
        infoMessage = nil
        defer { isResendingVerification = false }
        do {
            try await auth.resendVerification(email: trimmed.lowercased())
            infoMessage = "If that email needs verification, we will attempt to send a new link."
        } catch let error as AuthError {
            errorMessage = error
            Observability.shared.capture(error)
        } catch {
            errorMessage = .serverError("Could not resend verification email.")
            Observability.shared.capture(error)
        }
    }

    var emailFieldState: PantopusFieldState {
        guard !email.isEmpty, errorMessage != nil else { return .default }
        // Don't mark the email field red on a generic login error; only
        // when the local-only validator fails.
        if let message = AuthValidation.email(email) {
            return .error(message)
        }
        return .default
    }

    var passwordFieldState: PantopusFieldState {
        guard errorMessage != nil else { return .default }
        return .error("")
    }

    func signIn(using auth: AuthManager) async {
        clearError()
        isLoading = true
        defer { isLoading = false }
        do {
            try await auth.signIn(email: email.lowercased(), password: password)
        } catch let error as AuthError {
            errorMessage = error
            Observability.shared.capture(error)
        } catch {
            errorMessage = .unknown
            Observability.shared.capture(error)
        }
    }

    func signIn(with provider: OAuthProvider, using auth: AuthManager) async {
        clearError()
        isLoading = true
        defer { isLoading = false }
        do {
            try await auth.signIn(with: provider)
        } catch OAuthWebAuthenticationError.cancelled {
            return
        } catch let error as AuthError {
            errorMessage = error
            Observability.shared.capture(error)
        } catch {
            errorMessage = .unknown
            Observability.shared.capture(error)
        }
    }

    func clearError() {
        if errorMessage != nil {
            errorMessage = nil
        }
        if infoMessage != nil {
            infoMessage = nil
        }
    }
}

#Preview {
    LoginView()
        .environment(AuthManager.shared)
}
