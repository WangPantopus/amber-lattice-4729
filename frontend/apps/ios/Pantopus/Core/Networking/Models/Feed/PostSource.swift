//
//  PostSource.swift
//  Pantopus
//
//  Where a post's story was published, from the marks the server puts in `post_metadata` (`FeedDTOs.swift`).
//

import Foundation

/// Where a post's story was published: an Around you headline's outlet
/// ("Read at The Columbian"), or an Official or curator notice's source.
/// A web link only; anything else reads as no source.
public struct PostSource: Sendable, Hashable {
    public let url: URL
    /// The outlet's name, when the post names it.
    public let name: String?

    public init?(url raw: String?, name: String?) {
        guard let raw, let url = URL(string: raw), ["https", "http"].contains(url.scheme?.lowercased() ?? ""),
              url.host != nil else { return nil }
        self.url = url
        let trimmed = name?.trimmingCharacters(in: .whitespacesAndNewlines)
        self.name = trimmed?.isEmpty == false ? trimmed : nil
    }

    /// "Read at The Columbian", or "Source: clark.wa.gov" without a name.
    public var label: String {
        if let name { return "Read at \(name)" }
        let host = url.host.map { $0.hasPrefix("www.") ? String($0.dropFirst(4)) : $0 } ?? url.absoluteString
        return "Source: \(host)"
    }
}
