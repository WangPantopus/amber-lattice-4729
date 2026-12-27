//
//  EditProfileViewModel+Username.swift
//  Pantopus
//
//  The username leg of Edit Profile and two small display helpers, kept
//  out of `EditProfileViewModel.swift` to stay inside the 500-line budget.
//

import Foundation

extension EditProfileViewModel {
    /// A save the server refused because of the username (taken since the
    /// check, reserved, or malformed) shows on the username field.
    func markUsernameError(_ error: Error) {
        if case let .clientError(_, message)? = error as? APIError, message == "Phone number already in use" {
            return mark(.phoneNumber, message)
        }
        guard case let .clientError(status, message)? = error as? APIError,
              let message, status == 409 || message.localizedCaseInsensitiveContains("username")
              || message.hasPrefix("Use 3 to 30") else { return }
        mark(.username, message)
    }

    /// The refusal stands at the field it is about until that field changes, not only in a message that goes away.
    private func mark(_ field: EditProfileField, _ message: String?) {
        guard var snapshot = fields[field], snapshot.isDirty else { return }
        snapshot.error = message
        snapshot.touched = true
        fields[field] = snapshot
    }

    /// Bridge between the string-valued form machinery and the two boolean
    /// contact-visibility keys.
    static func boolString(_ value: Bool?) -> String {
        (value ?? false) ? "true" : "false"
    }

    /// First glyph of the best available display name — matches the RN
    /// `displayInitial` fallback on the avatar circle. Callers pass only a
    /// username the person chose (`MadeUpUsername.chosen`).
    static func initial(firstName: String, name: String, username: String) -> String {
        for candidate in [firstName, name, username] {
            let trimmed = candidate.trimmingCharacters(in: .whitespacesAndNewlines)
            if let first = trimmed.first { return String(first).uppercased() }
        }
        return "?"
    }
}
