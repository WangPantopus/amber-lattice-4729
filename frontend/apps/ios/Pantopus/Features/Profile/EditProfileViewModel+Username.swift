//
//  EditProfileViewModel+Username.swift
//  Pantopus
//
//  The username leg of Edit Profile and two small display helpers, kept
//  out of `EditProfileViewModel.swift` to stay inside the 500-line budget.
//

import Foundation

extension EditProfileViewModel {
    /// A save the server refused because of the username (taken since the check, reserved, or malformed) or of a phone
    /// number somebody else has shows on that field, in the server's sentence.
    func markUsernameError(_ error: Error) {
        guard let error = error as? APIError, case let .clientError(status, _) = error,
              let said = error.errorDescription else { return }
        if said.localizedCaseInsensitiveContains("phone number") {
            mark(.phoneNumber, said)
        } else if status == 409 || said.localizedCaseInsensitiveContains("username") || said.hasPrefix("Use 3 to 30") {
            mark(.username, said)
        }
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
