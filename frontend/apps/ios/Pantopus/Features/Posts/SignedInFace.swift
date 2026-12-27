//
//  SignedInFace.swift
//  Pantopus
//
//  Whoever is signed in, as a reply box shows them: their picture, or the letters of their own name.
//

import Foundation

@MainActor
enum SignedInFace {
    static var name: String {
        user?.displayName ?? "You"
    }

    static var pictureURL: URL? {
        user?.avatarURL
    }

    private static var user: UserDTO? {
        guard case let .signedIn(user) = AuthManager.shared.state else { return nil }
        return user
    }
}
