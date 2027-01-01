//
//  ParkedInvitation.swift
//  Pantopus
//
//  An emailed invitation (to a home, or to a business's team) only works for
//  the address it was sent to. When someone opens one while signed out, the
//  link waits in `PendingDeepLinkStore` until they sign in. Sign-in and
//  sign-up say who invites them and which address it was sent to, and sign-up
//  starts with that address instead of an empty field (as the web does).
//

import Foundation

struct ParkedInvitation: Equatable {
    /// "Maya Torres invites you to join Maya's home in Camas, WA."
    let line: String
    /// The invited address; nil for a link anyone may use.
    let email: String?

    /// Who invites and which address, for the note above sign-up.
    var note: String {
        guard let email else { return line }
        return "\(line) It was sent to \(email)."
    }

    /// The same above sign-in, with what to do.
    var signInNote: String {
        guard let email else { return "\(line) Sign in or create an account to answer." }
        return "\(line) Sign in or create an account with \(email) to answer."
    }

    /// The invitation waiting for sign-in, while it can still be answered.
    @MainActor
    static func load(api: APIClient = .shared) async -> ParkedInvitation? {
        guard let path = PendingDeepLinkStore.peek(), let link = link(in: path) else { return nil }
        return link.isTeam ? await team(link.token, api) : await home(link.token, api)
    }

    private static func home(_ token: String, _ api: APIClient) async -> ParkedInvitation? {
        guard let response: HomeInviteResponse = try? await api.request(TokenAcceptEndpoints.homeInvite(token: token)),
              response.invitation?.status == "pending", response.expired != true else { return nil }
        let who = response.inviter?.name?.nonBlank ?? "Someone"
        let home = response.home?.name?.nonBlank ?? "their home"
        let place = response.home?.city?.nonBlank.map { " in \($0)" } ?? ""
        return ParkedInvitation(line: "\(who) invites you to join \(home)\(place).", email: address(response.invitation?.inviteeEmail))
    }

    private static func team(_ token: String, _ api: APIClient) async -> ParkedInvitation? {
        let endpoint = TokenAcceptEndpoints.businessSeatInvite(token: token, signedIn: false)
        guard let response: BusinessSeatInviteResponse = try? await api.request(endpoint) else { return nil }
        return ParkedInvitation(
            line: "\(response.business?.name?.nonBlank ?? "A business") invites you to its team.",
            email: address(response.inviteEmail)
        )
    }

    private static func address(_ value: String?) -> String? {
        guard let email = value?.nonBlank, email.contains("@") else { return nil }
        return email
    }

    /// The token of a parked `invite/<token>` (a home) or `invite/seat?token=<token>` (a team) link; a lease's isn't here.
    static func link(in path: String) -> (token: String, isTeam: Bool)? {
        guard let start = path.range(of: "invite/")?.upperBound else { return nil }
        let rest = path[start...]
        let isTeam = rest.hasPrefix("seat?") || rest.hasPrefix("seat/?")
        let raw = isTeam
            ? URLComponents(string: path)?.queryItems?.first { $0.name == "token" }?.value ?? ""
            : String(rest.prefix { $0 != "/" && $0 != "?" && $0 != "#" })
        return raw.range(of: "^[A-Za-z0-9]{16,128}$", options: .regularExpression) == nil ? nil : (raw, isTeam)
    }
}

private extension String {
    var nonBlank: String? {
        let text = trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? nil : text
    }
}
