import CryptoKit
import Foundation
import Observation

@Observable
@MainActor
final class GigAssignedAuthorizationViewModel: Identifiable {
    struct Identity: Equatable {
        let actor: String
        let session: String
        let origin: String
    }

    /// What the poster does here: the first hold, or the same amount again (`hold_again`).
    enum Purpose: Equatable {
        case first
        /// The hold is gone. `done`: the work is marked done, and the three days to answer begin again.
        case again(done: Bool)
        /// It ends soon: the new hold stands before the old one is let go.
        case renew
    }

    nonisolated let id: String
    let amount: Int
    let purpose: Purpose
    private(set) var busy = false
    private(set) var error: String?
    private var progress: GigAssignedAuthorizationProgress?
    private var serverSession: String?
    private var retired = false
    /// The renewal this sheet has started, asked about by its id until it is through.
    private var renewal: String?
    private let api: APIClient
    private let checkout: CheckoutCoordinator
    private let terms: GigAssignedAuthorizationTerms
    private let actor: String
    private let identity: () -> Identity?
    private let openingIdentity: Identity?
    private static var active = Set<String>()

    init(
        gigId: String,
        actor: String,
        terms: GigAssignedAuthorizationTerms,
        api: APIClient,
        checkout: CheckoutCoordinator,
        purpose: Purpose = .first,
        identity: (() -> Identity?)? = nil
    ) {
        id = gigId
        self.purpose = purpose
        self.actor = actor
        self.terms = terms
        amount = terms.amount
        self.api = api
        self.checkout = checkout
        let resolve = identity ?? {
            let auth = api.authProvider ?? AuthManager.shared
            guard case let .signedIn(user) = auth.state else { return nil }
            let session: String
            if let sessionId = auth.sessionId {
                session = sessionId
            } else if let token = auth.accessToken {
                session = SHA256.hash(data: Data(token.utf8)).map { String(format: "%02x", $0) }.joined()
            } else { return nil }
            return Identity(actor: user.id, session: session, origin: api.apiBaseURL.absoluteString)
        }
        self.identity = resolve
        openingIdentity = resolve()
    }

    var isCurrent: Bool {
        !retired && openingIdentity?.actor == actor && openingIdentity != nil && identity() == openingIdentity
    }

    var authorized: Bool {
        isCurrent && progress?.authorizationReady == true
    }

    func retire() {
        retired = true
        progress = nil
        serverSession = nil
        renewal = nil
    }

    /// The hold stands and ends soon, or its renewal isn't through yet.
    var mayRenew: Bool {
        isCurrent && !busy && purpose == .renew && serverSession != nil && (progress?.canRenew == true || renewal != nil)
    }

    var title: String {
        switch purpose {
        case .first: "Payment authorization"
        case .again: "Hold the money again"
        case .renew: "Renew the hold"
        }
    }

    var continueLabel: String {
        switch purpose {
        case .first: "Continue authorization"
        case .again: "Hold \(PaymentRefundRequestDTO.money(amount)) again"
        case .renew: mayRenew ? "Renew the hold" : "Hold \(PaymentRefundRequestDTO.money(amount)) again"
        }
    }

    /// The words for a hold that is held again or renewed, as on the website; nil while it is checked.
    private var againMessage: String? {
        guard purpose != .first, let progress else { return purpose == .first ? nil : "Checking the hold…" }
        let money = PaymentRefundRequestDTO.money(amount)
        if progress.canRenew == true || renewal != nil {
            return "Work not done in time? \(money) is held anew first, and only then is the hold you have now let go. "
                + "Your bank may show both for a short time. Nothing is charged."
        }
        if progress.authorizationReady { return "\(money) is held on your card, and charged once the work is confirmed." }
        if let available = progress.authorizationAvailableAt, let date = GigAssignedAuthorizationProgress.date(available) {
            return "You can hold \(money) again from \(date.formatted(.dateTime.weekday(.wide).month(.wide).day()))."
        }
        guard progress.canRetry else { return nil }
        let silence = purpose == .again(done: true)
            ? " If you don’t answer or report a problem within three days, it counts as confirmed." : ""
        return "Nothing is held at the moment. \(money) is held on your card again, and charged once the work is confirmed.\(silence)"
    }

    var mayContinue: Bool {
        isCurrent && !busy && serverSession != nil && progress?.canRetry == true && !authorized
    }

    var message: String {
        guard isCurrent else { return "Your session changed. Reopen payment details to continue." }
        if let againMessage { return againMessage }
        if authorized { return "The payment hold is authorized. The worker can start." }
        if progress?.cancellationPending == true { return "The authorization is being canceled. Check its status before continuing." }
        if let available = progress?.authorizationAvailableAt, let date = GigAssignedAuthorizationProgress.date(available) {
            return "Authorization opens \(date.formatted(date: .abbreviated, time: .shortened)). No new hold will be created before then."
        }
        switch progress?.recoveryState {
        case .needsReview:
            return progress?.canRetry == true
                ? "The previous authorization ended. Continue to authorize the same task amount."
                : "This payment needs review before another authorization can be started."
        case .pending:
            return progress?.canRetry == true && progress?.paymentIntentId == nil
                ? "You can authorize payment now. Complete it before the worker starts."
                : "Authorization is pending. Check its status before continuing."
        default: return "Complete the card authorization before the worker starts."
        }
    }

    func checkStatus() async {
        guard begin() else { return }
        defer { finish() }
        do {
            try await readStatus()
        } catch { fail(said(error) ?? "Payment status is unconfirmed. Check again before continuing.") }
    }

    func continueAuthorization() async {
        let renew = mayRenew
        guard mayContinue || renew, let serverSession, begin() else { return }
        defer { finish() }
        do {
            let result: GigAssignedAuthorizationProgress = try await api.request(
                GigAssignedAuthorizationEndpoints.resume(gigId: id, body: terms.body(actor: actor, session: serverSession, renew: renew))
            )
            if renew { renewal = result.recoveryState == .actionRequired ? result.authorizationAttemptId : nil }
            try accept(result)
            guard result.recoveryState == .actionRequired else { return }
            // Recheck the actual server session/operation immediately before SDK presentation.
            try await readStatus(matching: result)
            guard let selected = progress, selected.recoveryState == .actionRequired else { return }
            try requireCurrent()
            let outcome = await checkout.presentHold(PaymentIntentSheetParams(
                clientSecret: selected.clientSecret, paymentIntentId: selected.paymentIntentId, isSetupIntent: false
            ), amountCents: amount)
            try requireCurrent()
            if renewal != nil, outcome != .paid {
                // Nothing has changed: the hold from before stands, and the same renewal can go on.
                error = notRenewed(selected.holdUntil)
                return
            }
            switch outcome {
            case .paid: try await readStatus(matching: selected)
            case .canceled: error = "Authorization has not been confirmed. Check its status before continuing."
            case .declined, .failed: error = "Authorization has not been confirmed. Retry the same payment or check its status."
            }
        } catch { fail(said(error) ?? "Authorization is unconfirmed. Check its status before retrying.") }
    }

    private func notRenewed(_ until: String?) -> String {
        "The hold wasn’t renewed." + (until.map { " The one you have now stays, until \($0)." } ?? "")
    }

    /// The server's own sentence about an amount that is held again: that the task has moved on, or that nothing can be held yet.
    private func said(_ error: any Error) -> String? {
        guard purpose != .first, case let APIError.clientError(status, body) = error, status == 409 else { return nil }
        renewal = nil
        return APIError.friendlyClientMessage(body)
    }

    private func readStatus(matching previous: GigAssignedAuthorizationProgress? = nil) async throws {
        try requireCurrent()
        let result: GigAssignedAuthorizationProgress = try await api.request(
            GigAssignedAuthorizationEndpoints.status(gigId: id, renewal: renewal)
        )
        try requireCurrent()
        if let previous, renewal != nil, result.authorizationAttemptId != previous.authorizationAttemptId {
            // Called off, confirmed or renewed elsewhere meanwhile: the new hold gave way.
            renewal = nil
            try accept(result)
            error = notRenewed(result.holdUntil)
            return
        }
        if let previous {
            guard result.authorizationAttemptId == previous.authorizationAttemptId,
                  result.paymentIntentId == previous.paymentIntentId else { throw APIError.invalidResponse }
        }
        try accept(result)
    }

    private func accept(_ result: GigAssignedAuthorizationProgress) throws {
        try requireCurrent()
        guard result.matches(gig: id, actor: actor, terms: terms, session: serverSession) else { throw APIError.invalidResponse }
        serverSession = result.sessionScope
        progress = result
        if result.authorizationReady { renewal = nil }
    }

    private var activeKey: String {
        "\(openingIdentity?.origin ?? "")|\(actor)|\(id)"
    }

    private func begin() -> Bool {
        guard isCurrent, !busy, Self.active.insert(activeKey).inserted else { return false }
        busy = true
        error = nil
        return true
    }

    private func finish() {
        busy = false
        Self.active.remove(activeKey)
    }

    private func requireCurrent() throws {
        guard isCurrent, !Task.isCancelled else {
            retired = true
            progress = nil
            throw APIError.invalidResponse
        }
    }

    private func fail(_ message: String) {
        error = isCurrent ? message : "Your session changed. Reopen payment details to continue."
    }
}
