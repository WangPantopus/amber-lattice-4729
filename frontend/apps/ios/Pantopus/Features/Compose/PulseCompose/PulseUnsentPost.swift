//
//  PulseUnsentPost.swift
//  Pantopus
//
//  A new post being written stays on this phone until it goes out or is discarded: the system can close the app at any
//  time (a call, the camera, another app), and what was typed went with it. The next new post opens with it, and ✕ asks
//  "Discard changes?" as for anything typed. Photos aren't kept. Android does the same (`PulseUnsentPost.kt`).
//

import Foundation

struct PulseUnsentPost: Codable, Equatable {
    /// What was typed, by the form's field (`PulseComposeField`).
    var typed: [String: String]
    /// The kind picked for people nearby (`PulseComposePurpose`); connections have none.
    var kind: String
    /// Only connections were to see it, so it never comes back as a post for everyone nearby.
    var toConnections: Bool
}

/// This account's only, one at a time, gone on sign-out and after 30 days.
@MainActor
enum PulseUnsentPostStore {
    private static let key = "pantopus.unsentPost.v1"
    private static let lifetime: TimeInterval = 30 * 24 * 60 * 60

    private struct Kept: Codable {
        var user: String
        var savedAt: Date
        var post: PulseUnsentPost
    }

    static func read() -> PulseUnsentPost? {
        guard let user,
              let data = UserDefaults.standard.data(forKey: key),
              let kept = try? JSONDecoder().decode(Kept.self, from: data),
              kept.user == user, Date().timeIntervalSince(kept.savedAt) < lifetime else { return nil }
        return kept.post
    }

    /// Nil: nothing is typed any more, or it went out.
    static func save(_ post: PulseUnsentPost?) {
        guard let user, let post, let data = try? JSONEncoder().encode(Kept(user: user, savedAt: Date(), post: post)) else {
            return clear()
        }
        UserDefaults.standard.set(data, forKey: key)
    }

    static func clear() {
        UserDefaults.standard.removeObject(forKey: key)
    }

    private static var user: String? {
        guard case let .signedIn(user) = AuthManager.shared.state else { return nil }
        return user.id
    }
}

extension PulseComposeViewModel {
    /// What a closed app would lose now. Nil in every composer that doesn't keep it (`keepsUnsent`), with nothing typed,
    /// and once the post is made. Under the made-up name nothing is kept: it would come back under the person's own.
    var unsentPost: PulseUnsentPost? {
        guard keepsUnsent, !isEditing, !isSent, voice == .own else { return nil }
        let typed = fields.values
            .filter { !$0.value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            .reduce(into: [String: String]()) { $0[$1.id] = $1.value }
        guard !typed.isEmpty else { return nil }
        return PulseUnsentPost(typed: typed, kind: nearbyPurpose.rawValue, toConnections: effectiveAudience == "connections")
    }

    /// The composer opened empty: the post left unsent on this phone comes back as it was.
    func takeUp(_ unsent: PulseUnsentPost) {
        for (key, value) in unsent.typed {
            if let field = PulseComposeField(rawValue: key) { update(field, to: value) }
        }
        nearbyPurpose = PulseComposePurpose(rawValue: unsent.kind) ?? .localUpdate
        if unsent.toConnections {
            retarget(.connections, purpose: nil)
        } else {
            retarget(postingTarget, purpose: nearbyPurpose)
            if nearbyPurpose.hasOwnFields { (isShort, openedByKind) = (false, true) }
        }
        // A headline shows only in the whole form.
        if unsent.typed[PulseComposeField.title.rawValue] != nil { isShort = false }
    }
}
