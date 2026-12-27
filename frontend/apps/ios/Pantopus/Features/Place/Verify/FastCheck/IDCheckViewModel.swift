//
//  IDCheckViewModel.swift
//  Pantopus
//
//  "Confirm with your ID" for someone who lives here (VERIFY2, contract 3.2):
//  Stripe's page takes a photo of the ID and a selfie, then the server compares
//  the name and address with the account and this home. Nothing from the ID
//  reaches the app: only where the check stands.
//

import Foundation
import Observation

@Observable
@MainActor
final class IDCheckViewModel {
    enum Stage: Equatable {
        /// What is checked, and "Continue to Stripe".
        case ready
        /// Stripe is still reading the ID. `isWaiting` is false once the app stopped asking by itself.
        case checking(isWaiting: Bool)
        case verified
        case noMatch
    }

    let homeId: String
    let address: String
    private let api: APIClient
    private let webPresenter: any ConnectWebPresenting

    private(set) var stage: Stage = .ready
    private(set) var isOpening = false
    /// Stripe couldn't read the ID, or the check couldn't start: said above the button, which tries again.
    private(set) var notice: String?

    init(homeId: String, address: String, api: APIClient = .shared, webPresenter: (any ConnectWebPresenting)? = nil) {
        self.homeId = homeId
        self.address = address
        self.api = api
        self.webPresenter = webPresenter ?? ConnectWebPresenter()
    }

    /// Opening the page: a check already with Stripe goes on where it was. A check that ended earlier doesn't: the
    /// person came here to make a new one.
    func load() async {
        guard stage == .ready, !isOpening else { return }
        guard let status = try? await read(), stage == .ready, !isOpening else { return }
        switch status.state {
        case "processing":
            await follow()
        case "verified" where HomeVerifyOptionsStore.shared.cached(homeId: homeId)?.isVerified == false:
            // It passed while the app was closed, and Place hasn't read it yet.
            finish()
        case "try_again":
            notice = HomeVerifyWords.idTryAgain
        default:
            break
        }
    }

    /// "Continue to Stripe": its page over the app, then the answer when the person comes back.
    func start() async {
        guard !isOpening else { return }
        isOpening = true
        notice = nil
        defer { isOpening = false }
        do {
            let started: IDCheckStartResponse = try await api.request(HomeFastVerifyEndpoints.idStart(homeId: homeId))
            guard let url = StripeIdentityPage.url(started.verificationUrl) else {
                notice = Self.unavailable
                return
            }
            await webPresenter.present(url: url)
        } catch {
            // Already with Stripe: show where it stands rather than a refusal.
            guard case let APIError.clientError(_, body) = error, APIError.code(in: body) == "ID_CHECK_PROCESSING" else {
                notice = Self.message(for: error)
                return
            }
        }
        await follow()
    }

    /// Asks where the check stands, and again every three seconds for up to half a minute while Stripe is reading.
    func follow() async {
        stage = .checking(isWaiting: true)
        for round in 0...10 {
            if round > 0 { try? await Task.sleep(for: .seconds(3)) }
            guard !Task.isCancelled else { break }
            // A read that failed is asked again on the next round.
            guard let status = try? await read() else { continue }
            guard status.state != "processing" else { continue }
            await show(status)
            return
        }
        stage = .checking(isWaiting: false)
    }

    private func read() async throws -> IDCheckStatusResponse {
        try await api.request(HomeFastVerifyEndpoints.idStatus(homeId: homeId))
    }

    private func show(_ status: IDCheckStatusResponse) async {
        switch status.state {
        case "verified":
            finish()
        case "no_match":
            // The ways left, as the server lists them after this try.
            await HomeVerifyOptionsStore.shared.load(homeId: homeId)
            stage = .noMatch
        case "try_again":
            notice = HomeVerifyWords.idTryAgain
            stage = .ready
        default:
            // They closed Stripe's page before the end: nothing changed.
            stage = .ready
        }
    }

    private func finish() {
        HomeVerifyOptionsStore.shared.changed(homeId: homeId)
        stage = .verified
    }

    private static let unavailable = "The ID check isn't available right now. Choose another way to confirm."

    static func message(for error: any Error) -> String {
        guard let apiError = error as? APIError else { return unavailable }
        return switch apiError {
        case let .clientError(_, body): FastCheckErrors.message(body) ?? APIError.friendlyClientMessage(body) ?? unavailable
        case let .server(_, body): FastCheckErrors.message(body) ?? unavailable
        case .transport: "Can't reach Pantopus. Check your connection."
        default: unavailable
        }
    }
}
