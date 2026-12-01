//
//  CardTableShareLinks.swift
//  Pantopus
//
//  What a card's share links say: its public page (with a public card's own id), Facebook's sharer and the Meta app
//  ID. Moved out of CardTableShareSheet.swift to keep it under the file length limit.
//

import Foundation

/// What a card's share links say.
enum CardTableShareLinks {
    /// The card's public page, carrying the person's invite code so sign-ups credit them. A sealed card links to the
    /// page of all cards, so its picture stays a surprise.
    /// `publicId`: a card its sender made public links to its own page, which shows its words (2026-11-29).
    @MainActor
    static func cardPage(_ content: CardTableContent, inviteCode: String?, publicId: String? = nil) -> String {
        var path = "/cards"
        var query: [String] = []
        if !content.sealed, let slug = content.slug, !slug.isEmpty {
            path += "/\(slug)"
            if let publicId { query.append("card=\(publicId)") }
        }
        if let inviteCode, !inviteCode.isEmpty {
            query.append("ref=\(inviteCode.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? inviteCode)")
        }
        if !query.isEmpty { path += "?" + query.joined(separator: "&") }
        return InviteLinks.publicPageURLString(path: path)
    }

    /// Facebook reads the Link preview from the card's page.
    static func facebookSharer(_ page: String) -> URL? {
        let encoded = page.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? page
        return URL(string: "https://www.facebook.com/sharer/sharer.php?u=\(encoded)")
    }

    /// The free Meta app ID in this build, if there's one: it makes a Story one tap.
    static var metaAppID: String? {
        let id = Bundle.main.object(forInfoDictionaryKey: "PantopusMetaAppID") as? String
        guard let id, !id.isEmpty, !id.hasPrefix("$(") else { return nil }
        return id
    }
}
