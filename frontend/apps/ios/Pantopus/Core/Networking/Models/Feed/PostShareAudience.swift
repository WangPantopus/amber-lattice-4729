//
//  PostShareAudience.swift
//  Pantopus
//
//  Which posts can be shared outside the app (founder, 2026-11-29: everything is public and shareable except what its
//  author kept to themselves or their connections). Mirrors `backend/services/pulse/readAccess.js`
//  `isPubliclyShareable` for the Share buttons; the server decides.
//

import Foundation

/// Whether a post's audience lets its link open for anyone, signed out: everything but what its author kept to
/// themselves, their household or their connections, or to verified homes (a `read_scope` other than public). The
/// server sends its own answer as `allow_external_share` (backend/services/pulse/readAccess.js isPubliclyShareable)
/// and checks again before the share sheet opens; this only keeps a Share button off a post it would refuse.
public enum PostShareAudience {
    private static let closed: Set<String> = ["private", "household", "connections", "followers"]

    public static func isOpen(readScope: String?, visibility: String?, audience: String?) -> Bool {
        if let readScope { return readScope == "public" }
        return !closed.contains(visibility ?? "") && !closed.contains(audience ?? "")
    }
}
