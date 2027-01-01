import Foundation

/// A person's own address, `https://pantopus.com/<username>` (the link "Share your profile" sends, and the code on
/// their card). Signed in, it opens their profile here, once the server says the name is a person's. A page of the
/// site's ("/pricing"), a business, nobody, or anyone signed out gets the web's page, which needs no account.
///
/// `DeepLinkRouter` doesn't know these addresses: any word could be a page the web adds after this build, and only the
/// server can tell.
@MainActor
enum ProfileWebLink {
    /// What only the web opens at that address: the printable card, a piece, the circle, the Known for list and a preview.
    private static let webOnly: Set<String> = ["card", "piece", "circle", "known", "preview"]
    /// How long the server has to answer before the link opens on the web instead.
    private static let patience: Duration = .seconds(3)
    /// The link being looked up; a newer one, or the same one delivered twice, takes its place.
    private static var lookup: Task<Void, Never>?

    /// True when `url` is such an address: it opens here or on the web, once that is known.
    static func openIfNeeded(_ url: URL) -> Bool {
        guard let username = username(in: url) else { return false }
        lookup?.cancel()
        lookup = Task {
            let opensHere = if await isSignedIn() { await isPerson(username) } else { false }
            guard !Task.isCancelled else { return }
            if opensHere {
                let tab = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "tab" }?.value
                DeepLinkRouter.shared.handle(path: "/u/\(username)" + (tab.map { "?tab=\($0)" } ?? ""))
            } else {
                _ = WebLinkFallback.openIfNeeded(url)
            }
        }
        return true
    }

    private static func username(in url: URL) -> String? {
        guard url.scheme?.lowercased() == "https",
              let host = url.host?.lowercased(), WebLinkFallback.hosts.contains(host),
              case .unknown = DeepLinkRouter.shared.resolve(url: url) else { return nil }
        let segments = url.pathComponents.filter { $0 != "/" }
        guard segments.count == 1, let name = segments.first,
              name.range(of: "^[A-Za-z0-9_]{3,30}$", options: .regularExpression) != nil else { return nil }
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        return query.contains { webOnly.contains($0.name) } ? nil : name
    }

    /// Whether someone is signed in, waiting for a cold start to read the saved session.
    private static func isSignedIn() async -> Bool {
        while case .unknown = AuthManager.shared.state {
            do { try await Task.sleep(for: .milliseconds(100)) } catch { return false }
        }
        if case .signedIn = AuthManager.shared.state { return true }
        return false
    }

    private static func isPerson(_ username: String) async -> Bool {
        let read = Task { @MainActor in
            try await APIClient.shared.request(UserSocialEndpoints.profileByUsername(username), as: PublicProfile.self)
        }
        let deadline = Task {
            try? await Task.sleep(for: patience)
            read.cancel()
        }
        defer { deadline.cancel() }
        guard let profile = try? await read.value else { return false }
        return profile.accountType != "business"
    }
}
