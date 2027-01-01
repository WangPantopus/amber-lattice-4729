//
//  PayoutSetupCard.swift
//  Pantopus
//
//  "Add your bank account": for whoever was picked for a paid task, on its page, and for whoever has money waiting in
//  the wallet. The sentences and the button come from the server (backend/services/payoutSetup.js), the same as on the
//  website. The button opens Stripe's own page; once that is closed, Stripe is asked how things stand now.
//

import SwiftUI

struct PayoutSetupCard: View {
    let setup: PayoutSetupDTO
    /// The task it is shown on; nil in the wallet.
    var gigId: String?
    /// Back from Stripe. `true`: the bank account is there.
    let onReturn: @MainActor (_ isReady: Bool) async -> Void

    @State private var isOpening = false
    @State private var failure: String?
    /// What Stripe said when its page was closed, until the page around is read again.
    @State private var fresh: PayoutSetupDTO?

    private var shown: PayoutSetupDTO {
        fresh ?? setup
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(alignment: .top, spacing: Spacing.s3) {
                Icon(.landmark, size: 18, strokeWidth: 2, color: Theme.Color.primaryInk)
                    .frame(width: 36, height: 36)
                    .background(Circle().fill(Theme.Color.primary50))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(shown.title)
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("payoutSetup.title")
                    Text(shown.line)
                        .font(.system(size: 13.5))
                        .foregroundStyle(Theme.Color.appTextStrong)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("payoutSetup.line")
                }
            }
            if let failure {
                Text(failure)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("payoutSetup.error")
            }
            if let button = shown.button {
                GigNoteButton(title: isOpening ? "Opening Stripe…" : button, identifier: "payoutSetup.open", action: act)
                    .disabled(isOpening)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.primary300, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("payoutSetup")
        .onChange(of: setup) { fresh = nil }
    }

    private func act() {
        if shown.action == "support" {
            if let url = URL(string: "mailto:support@pantopus.com?subject=Payouts") { UIApplication.shared.open(url) }
            return
        }
        guard !isOpening else { return }
        isOpening = true
        failure = nil
        Task {
            defer { isOpening = false }
            do {
                let now = try await PayoutSetupFlow.run(gigId: gigId)
                fresh = now.payoutSetup
                await onReturn(now.ready)
            } catch {
                failure = (error as? APIError)?.errorDescription ?? "Stripe can’t be reached right now. Try again in a moment."
            }
        }
    }
}

/// Stripe's page for the bank account, and how things stand once it is closed.
enum PayoutSetupFlow {
    @MainActor
    static func run(
        gigId: String? = nil,
        api: APIClient = .shared,
        presenter: (any ConnectWebPresenting)? = nil
    ) async throws -> PayoutSetupStatusResponse {
        let link: PayoutSetupLinkResponse = try await api.request(ConnectEndpoints.openPayoutSetup(gigId: gigId))
        guard let url = URL(string: link.url) else { throw APIError.invalidURL }
        await (presenter ?? ConnectWebPresenter()).present(url: url)
        return try await api.request(ConnectEndpoints.payoutSetup(gigId: gigId))
    }
}
