import Foundation

/// A denied Home can expose only its current applicant context or an independently
/// granted task collection. Neither case authorizes the shared dashboard.
public struct HomeDashboardLimitedContent: Sendable {
    public let verificationKind: String?
    public let verificationStatus: String?
    public let canOpenTasks: Bool
    /// The claim to this Home that Pantopus turned down, when that is why the page is closed: the notice about it opens here.
    var refused: RefusedClaimDTO?

    var title: String {
        // A private setup (the person's own Home, its tasks open to them) hasn't asked anyone for anything.
        if verificationKind == "residency" { return canOpenTasks ? "Your private setup" : "Your residency request" }
        if verificationKind == "ownership" { return "Home ownership verification" }
        if let refused { return "\(refused.home?.street ?? "Your home"): not approved" }
        return "Home access unavailable"
    }

    var message: String {
        if verificationKind == "residency" {
            return canOpenTasks
                ? "Household tools open once you're verified at this address. Your own tasks are ready now."
                : "Your residency is not yet verified. Check for updates to your request."
        }
        if verificationKind == "ownership" {
            return "Complete your ownership verification to request access to this Home."
        }
        if let refused { return [refused.words, refused.quotedReason, refused.waits()].compactMap { $0 }.joined(separator: " ") }
        // The server answered: this account has no shared access. Say so plainly (as web Place does).
        return "You don't have access to this Home."
    }
}

struct HomeDashboardAuthoritySnapshot {
    let access: HomeAccessDTO?
    let verificationKind: String?
    let verificationStatus: String?
    let fingerprint: Data
    let expiresAt: Date?
    /// The reply as received, kept as the dashboard's access copy for owners
    /// and household roles (Instant Screens decision 3).
    let body: Data
}

@MainActor
final class HomeDashboardAccess {
    private let api: APIClient
    private let homeId: String
    private let scope: HomeClaimSessionScope

    init(homeId: String, api: APIClient, identity: (() -> String?)? = nil) {
        self.homeId = homeId
        self.api = api
        scope = HomeClaimSessionScope(api: api, identity: identity)
    }

    var isCurrent: Bool {
        scope.isCurrent
    }

    /// `GET /api/homes/:id/dashboard-access` (`backend/routes/home.js:4343`).
    static func endpoint(homeId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/homes/\(homeId)/dashboard-access", cachePolicy: .reloadIgnoringLocalAndRemoteCacheData)
    }

    func read() async throws -> HomeDashboardAuthoritySnapshot {
        try scope.requireCurrent()
        guard UUID(uuidString: homeId) != nil else { throw APIError.invalidResponse }
        let response = try await api.requestDataResponse(Self.endpoint(homeId: homeId), includingForbidden: true)
        try scope.requireCurrent()
        try Task.checkCancellation()
        guard let body = try JSONSerialization.jsonObject(with: response.data) as? [String: Any],
              let hasAccess = body["hasAccess"] as? Bool, let permissions = body["permissions"] as? [String],
              body["home_id"] as? String == homeId,
              let revision = body["access_revision"] as? String, HomeClaimReviewSnapshot.validToken(revision) else {
            throw APIError.invalidResponse
        }
        let fingerprint = try JSONSerialization.data(withJSONObject: body, options: [.sortedKeys])
        if response.response.statusCode == 200 {
            guard hasAccess else { throw APIError.invalidResponse }
            let expiresAt: Date?
            if let raw = body["access_expires_at"], !(raw is NSNull) {
                let formatter = ISO8601DateFormatter()
                formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
                guard let value = raw as? String,
                      let date = formatter.date(from: value) ?? ISO8601DateFormatter().date(from: value),
                      date > Date() else { throw APIError.invalidResponse }
                expiresAt = date
            } else { expiresAt = nil }
            return try HomeDashboardAuthoritySnapshot(
                access: JSONDecoder().decode(HomeAccessDTO.self, from: response.data),
                verificationKind: nil,
                verificationStatus: nil,
                fingerprint: fingerprint,
                expiresAt: expiresAt,
                body: response.data
            )
        }
        guard response.response.statusCode == 403, !hasAccess, permissions.isEmpty else { throw APIError.invalidResponse }
        let status = body["verification_status"] as? String
        let kind = body["verification_kind"] as? String
        let pending = body["verification_required"] as? Bool == true
            && ["ownership", "residency"].contains(kind ?? "")
            && [
                "unverified",
                "provisional",
                "provisional_bootstrap",
                "pending_doc",
                "pending_postcard",
                "pending_approval",
                "pending",
                "none"
            ].contains(status ?? "")
        return HomeDashboardAuthoritySnapshot(
            access: nil,
            verificationKind: pending ? kind : nil,
            verificationStatus: pending ? status : nil,
            fingerprint: fingerprint,
            expiresAt: nil,
            body: response.data
        )
    }
}
