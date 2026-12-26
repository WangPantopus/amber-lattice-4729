//
//  SignUpViewModel.swift
//  Pantopus
//
//  T6.1b SignUp form view-model. Validates the 14 backend-required and
//  optional fields client-side, derives an aggregated `isValid` for the
//  bottom CTA, and submits to `AuthManager.signUp`.
//
//  On success: pushes `AuthRoute.verifyEmail`. The Q4 soft-gate decision
//  says "sign in immediately on Create Account success", but the backend
//  currently hard-gates `/login` on `email_confirmed_at` (see
//  `docs/mobile/auth-backend-contracts.md` § "Backend gap"), so the
//  pragmatic flow today routes through the verify-email screen.
//

import Foundation

/// Fields tracked by the signup form. Identifiers double as
/// `accessibilityIdentifier` suffixes (`signUpEmailField`, etc).
public enum SignUpField: String, Hashable, Sendable, CaseIterable {
    case email
    case password
    case confirmPassword
    case username
    case firstName
    case middleName
    case lastName
    case dateOfBirth
    case phoneNumber
    case address
    case city
    case state
    case zipcode
    case inviteCode
}

@Observable
@MainActor
public final class SignUpViewModel {
    // Form values.
    public var email: String = ""
    public var password: String = ""
    public var confirmPassword: String = ""
    public var username: String = ""
    public var firstName: String = ""
    public var middleName: String = ""
    public var lastName: String = ""
    public var dateOfBirth: Date?
    public var phoneNumber: String = ""
    public var address: String = ""
    public var city: String = ""
    public var state: String = ""
    public var zipcode: String = ""
    public var inviteCode: String = ""
    public var agreedToTerms: Bool = false

    // Field-level error state, populated lazily after first submit attempt.
    public private(set) var fieldErrors: [SignUpField: String] = [:]
    public private(set) var hasAttemptedSubmit: Bool = false

    // Submission lifecycle.
    public private(set) var isSubmitting: Bool = false
    public private(set) var topLevelError: AuthError?
    public private(set) var didSucceed: Bool = false

    /// Whose invite a friend's link carries, for Create account's note.
    public enum InviteSender: Equatable, Sendable {
        case named(String)
        /// The link's code isn't a live invite: no note.
        case invalid
    }

    /// `nil` until the link's code is read, and when the read fails (the
    /// general invited line stays).
    public private(set) var inviteSender: InviteSender?

    public init() {}

    // MARK: - Validation

    // swiftlint:disable cyclomatic_complexity
    /// Validates a single field and returns the error message (or nil).
    /// Public so the view can render error states per-field on touch.
    public func validate(_ field: SignUpField) -> String? {
        switch field {
        case .email:
            return AuthValidation.email(email)
        case .password:
            return AuthValidation.password(password)
        case .confirmPassword:
            if confirmPassword.isEmpty { return "Confirm your password." }
            if confirmPassword != password { return "Passwords don't match." }
            return nil
        // First and last name are required, as on web; middle is optional.
        case .firstName:
            return AuthValidation.requiredName(firstName, missing: "Enter your first name.")
        case .lastName:
            return AuthValidation.requiredName(lastName, missing: "Enter your last name.")
        case .middleName:
            return middleName.count > 255 ? "Use 255 characters or fewer." : nil
        // The username is made up server-side (Edit Profile can change it), so
        // the form has no username field; anything set is still checked.
        case .username:
            return AuthValidation.usernameOptional(username)
        case .dateOfBirth:
            return AuthValidation.dateOfBirthOptional(dateOfBirth)
        case .phoneNumber:
            return AuthValidation.phoneOptional(phoneNumber)
        case .address:
            let trimmed = address.trimmingCharacters(in: .whitespaces)
            if trimmed.isEmpty { return nil }
            return trimmed.count < 5 ? "Address must be at least 5 characters." : nil
        case .city:
            let trimmed = city.trimmingCharacters(in: .whitespaces)
            if trimmed.isEmpty { return nil }
            return trimmed.count < 2 ? "City must be at least 2 characters." : nil
        case .state:
            let trimmed = state.trimmingCharacters(in: .whitespaces)
            if trimmed.isEmpty { return nil }
            return trimmed.count < 2 ? "State must be at least 2 characters." : nil
        case .zipcode:
            let trimmed = zipcode.trimmingCharacters(in: .whitespaces)
            if trimmed.isEmpty { return nil }
            return trimmed.count < 3 ? "ZIP must be at least 3 characters." : nil
        case .inviteCode:
            return nil // optional
        }
    }

    // swiftlint:enable cyclomatic_complexity

    /// Aggregate validity — true when every required field passes and
    /// terms are accepted. Drives the bottom CTA's enabled state.
    /// True once any field carries user input; drives the discard prompt.
    /// An address filled in for the person (an emailed invitation's); leaving it as it is isn't input.
    public var suggestedEmail = ""
    /// The code a friend's join link filled in; leaving it as it is isn't input either.
    public var suggestedInviteCode = ""

    public var hasInput: Bool {
        let typedEmail = email == suggestedEmail ? "" : email
        let typedInviteCode = inviteCode == suggestedInviteCode ? "" : inviteCode
        return ![typedEmail, password, confirmPassword, username, firstName, middleName, lastName, phoneNumber, typedInviteCode]
            .allSatisfy(\.isEmpty) || dateOfBirth != nil || agreedToTerms
    }

    public var isValid: Bool {
        guard agreedToTerms else { return false }
        for field in SignUpField.allCases where validate(field) != nil {
            return false
        }
        return true
    }

    /// Strength bucket for the password meter — 0 (empty), 1 (weak),
    /// 2 (fair), 3 (strong). Drives the design's 3-band meter.
    public var passwordStrength: Int {
        AuthValidation.passwordStrength(password)
    }

    /// User-facing strength label for the meter trailing text.
    public var passwordStrengthLabel: String {
        switch passwordStrength {
        case 1: "Weak"
        case 2: "Fair"
        case 3: "Strong"
        default: "—"
        }
    }

    // MARK: - Submit

    /// Runs validation, then submits to `AuthManager.signUp`. On success
    /// sets `didSucceed = true` so the caller pushes `AuthRoute.verifyEmail`.
    /// Optional profile fields travel as absent keys, never as "".
    static func nilIfEmpty(_ value: String) -> String? {
        value.isEmpty ? nil : value
    }

    func submit(using auth: AuthManager) async {
        hasAttemptedSubmit = true
        let errors = Self.validateAll(self)
        fieldErrors = errors
        topLevelError = nil
        if !errors.isEmpty || !agreedToTerms {
            return
        }

        isSubmitting = true
        defer { isSubmitting = false }

        do {
            _ = try await auth.signUp(
                email: email.trimmingCharacters(in: .whitespaces).lowercased(),
                password: password,
                phoneNumber: phoneNumber.isEmpty ? nil : phoneNumber,
                username: Self.nilIfEmpty(username.trimmingCharacters(in: .whitespaces).lowercased()),
                firstName: Self.nilIfEmpty(firstName.trimmingCharacters(in: .whitespaces)),
                middleName: middleName.isEmpty ? nil : middleName.trimmingCharacters(in: .whitespaces),
                lastName: Self.nilIfEmpty(lastName.trimmingCharacters(in: .whitespaces)),
                dateOfBirth: dateOfBirth,
                address: Self.nilIfEmpty(address.trimmingCharacters(in: .whitespaces)),
                city: Self.nilIfEmpty(city.trimmingCharacters(in: .whitespaces)),
                state: Self.nilIfEmpty(state.trimmingCharacters(in: .whitespaces)),
                zipcode: Self.nilIfEmpty(zipcode.trimmingCharacters(in: .whitespaces)),
                // Everybody signs up as themselves; a business is added later (List your business).
                accountType: .personal,
                inviteCode: inviteCode.isEmpty ? nil : inviteCode.trimmingCharacters(in: .whitespaces)
            )
            didSucceed = true
        } catch let error as AuthError {
            topLevelError = error
            Observability.shared.capture(error)
        } catch {
            topLevelError = .unknown
            Observability.shared.capture(error)
        }
    }

    /// Blocked because the browser flow never sends the form, so the 18+
    /// gate the email path enforces would be skipped. Mirrors Android
    /// `SignUpViewModel.oauthTermsMessage`.
    public static let oauthTermsMessage =
        "Agree to the Terms and Privacy Policy before continuing with Google or Apple."

    /// The subset of `submit`'s validation the OAuth path can still honour:
    /// the 18+ date-of-birth gate and the Terms agreement. Nothing else on the form is sent by
    /// the browser flow, so nothing else is gated. Returns the banner copy
    /// when the attempt must not start. Identical on Android
    /// (`SignUpViewModel.oauthPrerequisiteMessage`).
    func oauthPrerequisiteMessage() -> String? {
        if let dateOfBirthError = AuthValidation.dateOfBirthOptional(dateOfBirth) {
            hasAttemptedSubmit = true
            fieldErrors[.dateOfBirth] = dateOfBirthError
            return dateOfBirthError
        }
        if !agreedToTerms { return Self.oauthTermsMessage }
        return nil
    }

    /// The Invite code field as Google or Apple sign-in sends it, so a friend's
    /// link credits them whichever way the account is made: the trimmed code,
    /// or nil when it is empty or not shaped like one.
    var oauthInviteCode: String? {
        let code = inviteCode.trimmingCharacters(in: .whitespacesAndNewlines)
        return code.range(of: "^[A-Za-z0-9_-]{6,12}$", options: .regularExpression) == nil ? nil : code
    }

    func signIn(with provider: OAuthProvider, using auth: AuthManager) async {
        topLevelError = nil
        if let blocked = oauthPrerequisiteMessage() {
            topLevelError = .serverError(blocked)
            return
        }
        isSubmitting = true
        defer { isSubmitting = false }
        do {
            try await auth.signIn(with: provider, inviteCode: oauthInviteCode)
        } catch OAuthWebAuthenticationError.cancelled {
            return
        } catch let error as AuthError {
            topLevelError = error
            Observability.shared.capture(error)
        } catch {
            topLevelError = .unknown
            Observability.shared.capture(error)
        }
    }

    public func acknowledgeSuccess() {
        didSucceed = false
    }

    /// Reads whose invite the link's code is (`GET /api/users/public/join/:code`,
    /// no sign-in), so the note can say "Sam invited you to Pantopus" as web's
    /// join page does. Offline or a server error leaves the general line.
    func loadInviteSender(code: String?, client: APIClient = .shared) async {
        let code = code?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !code.isEmpty, inviteSender == nil else { return }
        do {
            let lookup: PublicJoinLookup = try await client.request(AuthEndpoints.publicJoin(code: code))
            let name = lookup.referrerName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if !lookup.valid {
                inviteSender = .invalid
            } else if !name.isEmpty {
                inviteSender = .named(name)
            }
        } catch {
            // The general line stays.
        }
    }

    public func clearError(for field: SignUpField) {
        if fieldErrors[field] != nil {
            fieldErrors[field] = nil
        }
    }

    public func clearTopLevelError() {
        topLevelError = nil
    }

    /// Convenience: validate every field and return a dictionary of errors.
    /// Used by `submit` and unit tests.
    static func validateAll(_ vm: SignUpViewModel) -> [SignUpField: String] {
        var errors: [SignUpField: String] = [:]
        for field in SignUpField.allCases {
            if let error = vm.validate(field) {
                errors[field] = error
            }
        }
        return errors
    }
}
