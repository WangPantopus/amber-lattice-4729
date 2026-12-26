//
//  AuthValidation.swift
//  Pantopus
//
//  Pure-function validators shared by `LoginViewModel`, `SignUpViewModel`,
//  `ForgotPasswordViewModel`, etc. Each returns a user-facing error string
//  or nil. Kept here (rather than on `FormValidator`) so the auth surfaces
//  stay decoupled from the Form archetype's validator type.
//

import Foundation

enum AuthValidation {
    /// RFC-5322-ish email shape. Matches `FormValidator.email()` so the
    /// auth surfaces and the form fields agree on what "valid" means.
    static func email(_ value: String) -> String? {
        let trimmed = value.trimmingCharacters(in: .whitespaces)
        if trimmed.isEmpty { return "Email is required." }
        let pattern = #"^[A-Z0-9a-z._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$"#
        return trimmed.range(of: pattern, options: .regularExpression) != nil
            ? nil
            : "Enter a valid email address."
    }

    /// ≥12 chars, ≥1 letter, ≥1 number. The minimum matches the server's
    /// registration and password-reset contract.
    static func password(_ value: String) -> String? {
        if value.isEmpty { return "Password is required." }
        if value.count < 12 { return "Password must be at least 12 characters." }
        if value.count > 128 { return "Password must be 128 characters or fewer." }
        return nil
    }

    /// Lowercase letters / digits / underscore, length 3–20.
    /// A required name part (first or last name): not blank, at most 255
    /// characters (the server's limit).
    static func requiredName(_ value: String, missing: String) -> String? {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return missing }
        return trimmed.count > 255 ? "Use 255 characters or fewer." : nil
    }

    static func username(_ value: String) -> String? {
        let trimmed = value.trimmingCharacters(in: .whitespaces)
        if trimmed.isEmpty { return "Username is required." }
        if trimmed.count < 3 { return "Username must be at least 3 characters." }
        // The server's limit (backend/utils/personalUsername.js).
        if trimmed.count > 30 { return "Username must be 30 characters or fewer." }
        let pattern = #"^[a-z0-9_]+$"#
        return trimmed.range(of: pattern, options: .regularExpression) != nil
            ? nil
            : "Use lowercase letters, numbers, or underscores only."
    }

    /// Required; must be ≥ 18 years ago.
    /// Wedge onboarding: the username is optional (the server generates one);
    /// when typed it must still be well-formed.
    static func usernameOptional(_ value: String) -> String? {
        value.trimmingCharacters(in: .whitespaces).isEmpty ? nil : username(value)
    }

    /// Wedge onboarding: date of birth is optional at sign-up; when given,
    /// the 18+ rule still applies.
    static func dateOfBirthOptional(_ date: Date?, now: Date = Date()) -> String? {
        date == nil ? nil : dateOfBirth(date, now: now)
    }

    static func dateOfBirth(_ date: Date?, now: Date = Date()) -> String? {
        guard let date else { return "Date of birth is required." }
        let calendar = Calendar(identifier: .gregorian)
        guard let age = calendar.dateComponents([.year], from: date, to: now).year else {
            return "Date of birth is invalid."
        }
        if age < 18 { return "You must be at least 18 years old." }
        return nil
    }

    /// Empty allowed; E.164 if present.
    static func phoneOptional(_ value: String) -> String? {
        let trimmed = value.trimmingCharacters(in: .whitespaces)
        if trimmed.isEmpty { return nil }
        let pattern = #"^\+[1-9]\d{1,14}$"#
        return trimmed.range(of: pattern, options: .regularExpression) != nil
            ? nil
            : "Phone must be in E.164 format, e.g. +15555550123."
    }

    /// 0..3 strength bucket: 0 empty / 1 weak / 2 fair / 3 strong.
    static func passwordStrength(_ value: String) -> Int {
        if value.isEmpty { return 0 }
        if value.count < 12 { return 1 }
        return value.count < 16 ? 2 : 3
    }

    /// The rule and how the password stands, in words (as the website says it).
    static func passwordHint(_ value: String) -> String {
        switch passwordStrength(value) {
        case 0: "Use at least 12 characters. A few words together are a strong choice."
        case 1: "Too short. Use at least 12 characters."
        case 2: "Good start. Longer is even better."
        default: "Strong password length."
        }
    }
}
