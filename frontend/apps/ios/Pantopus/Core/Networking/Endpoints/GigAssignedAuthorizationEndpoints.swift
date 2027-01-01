import Foundation

enum GigAssignedAuthorizationEndpoints {
    /// Route backend/routes/gigs.js:7936. Reconciles provider state without creating or confirming a hold.
    /// With `renewal`, about the renewal of a standing hold that this sheet has started.
    static func status(gigId: String, renewal: String? = nil) -> Endpoint {
        guard let renewal else { return Endpoint(method: .post, path: "/api/gigs/\(gigId)/refresh-payment-status") }
        return Endpoint(method: .post, path: "/api/gigs/\(gigId)/refresh-payment-status", body: GigRenewalStatusBody(renewal: renewal))
    }

    /// Route backend/routes/gigs.js:7935. Resumes the displayed payment under its opening server session.
    static func resume(gigId: String, body: GigAssignedAuthorizationBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/gigs/\(gigId)/continue-authorization", body: body)
    }
}
