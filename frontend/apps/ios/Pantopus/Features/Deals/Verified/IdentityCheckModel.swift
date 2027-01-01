//
//  IdentityCheckModel.swift
//  Pantopus
//
//  "Verify my identity": Stripe's page over the app, as a home's ID check opens it, then where the check stands. Nothing from the ID
//  reaches the app.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class IdentityCheckModel {
    private(set) var isBusy = false
    /// Why it couldn't start: the check isn't available, or the day's limit.
    private(set) var refusal: String?
    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private let webPresenter: any ConnectWebPresenting

    init(api: APIClient = .shared, webPresenter: (any ConnectWebPresenting)? = nil) {
        self.api = api
        self.webPresenter = webPresenter ?? ConnectWebPresenter()
    }

    /// `onChange` runs once they are back, and once more when Stripe has decided meanwhile.
    func start(back: IdentityCheckBack?, onChange: @MainActor () async -> Void) async {
        guard !isBusy else { return }
        guard NetworkMonitor.shared.isOnline else {
            refusal = DealWords.offline
            return
        }
        isBusy = true
        refusal = nil
        defer { isBusy = false }
        do {
            let started: IdentityCheckStarted = try await api.request(IdentityCheckEndpoints.start(back: back))
            // A photo that was refused is tried again on the same page of Stripe's: "try_again", with its address.
            if started.state == "started" || started.verificationUrl != nil {
                guard let url = StripeIdentityPage.url(started.verificationUrl) else {
                    refusal = Self.unavailable
                    return
                }
                await webPresenter.present(url: url)
            }
        } catch {
            guard !Task.isCancelled else { return }
            refusal = DealWords.refused(error) == nil ? Self.unavailable : DealWords.words(for: error)
            return
        }
        await follow(onChange)
    }

    /// Stripe takes a few seconds to a few minutes: asked again every three seconds, for half a minute.
    private func follow(_ onChange: @MainActor () async -> Void) async {
        var isShown = false
        for round in 0...10 {
            if round > 0 { try? await Task.sleep(for: .seconds(3)) }
            guard !Task.isCancelled else { return }
            let status: IdentityCheckStatus? = try? await api.request(IdentityCheckEndpoints.status)
            let isOpen = status.map { $0.need.state == "checking" } ?? true
            if !isOpen || !isShown { await onChange() }
            isShown = true
            if !isOpen { return }
        }
    }

    private static let unavailable = "The identity check isn\u{2019}t available right now. Try again later."
}
