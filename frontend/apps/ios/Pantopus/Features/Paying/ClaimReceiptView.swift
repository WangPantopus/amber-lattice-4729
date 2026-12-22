//
//  ClaimReceiptView.swift
//  Pantopus
//
//  "Save to Pantopus" from a receipt someone paid without an account (`/claim-receipt?t=…`). Signed out, the link waits
//  through sign-in or sign-up; then this shows what it is and whose account it goes to, and saves it on one tap. Saving
//  can't be undone, so it is never done on its own.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class ClaimReceiptViewModel {
    enum Phase {
        case loading
        case ready(GuestClaimPreviewDTO)
        case saved(GuestClaimDTO)
        /// It can't be saved, and why. `canRetry` when asking again could help.
        case refused(message: String, canRetry: Bool)
    }

    private(set) var phase: Phase = .loading
    private(set) var isSaving = false
    private(set) var review: PaidInvoiceReviewOffer = .none
    private let token: String
    private let api: APIClient

    init(token: String, api: APIClient = .shared) {
        self.token = token
        self.api = api
    }

    func load() async {
        guard case .loading = phase else { return }
        do {
            let preview: GuestClaimPreviewDTO = try await api.request(GuestClaimEndpoints.preview(token: token))
            if preview.status == "claimed" {
                // Theirs already, or someone else's: only asking says which.
                await save()
            } else {
                phase = .ready(preview)
            }
        } catch {
            refuse(error)
        }
    }

    func retry() async {
        phase = .loading
        await load()
    }

    func save() async {
        guard !isSaving else { return }
        isSaving = true
        defer { isSaving = false }
        do {
            let answer: GuestClaimDTO = try await api.request(GuestClaimEndpoints.claim(token: token))
            if let ask = answer.review?.ask {
                review = .ask(BusinessReviewModel(ask: ask, businessName: answer.business?.name ?? "the business", api: api))
            }
            phase = .saved(answer)
            NotificationCenter.default.post(name: .mailboxMailChanged, object: nil)
        } catch {
            refuse(error)
        }
    }

    func postReview() async {
        guard case let .ask(model) = review else { return }
        switch await model.post() {
        case .posted: review = .posted(businessName: model.businessName)
        case let .closed(message): review = .closed(message: message)
        case .stay: break
        }
    }

    private func refuse(_ error: any Error) {
        let body = ClaimRefusalBody.from(error)
        let words: (String, Bool)? = switch body?.code {
        case "CLAIM_INVALID": ("This link isn't one of ours, or part of it is missing.", false)
        case "CLAIM_EXPIRED": ("This link has run out. Open the newer one in your receipt email.", false)
        case "ALREADY_CLAIMED": ("Someone else has already saved this receipt to their account.", false)
        case "PAYMENT_NOT_COMPLETE": ("This payment hasn't gone through yet. Try again in a moment.", true)
        case "ALREADY_IN_PLAN": ("You already have your own place in this plan.", false)
        case "REFUND_IN_PROGRESS": ("A refund is going through. Try again in a minute.", true)
        case "OWN_BUSINESS": ("This was paid to a business you work for, so it can't go to your account.", false)
        default: nil
        }
        if let words {
            phase = .refused(message: words.0, canRetry: words.1)
        } else if case .notFound? = error as? APIError {
            phase = .refused(message: "This link isn't one of ours, or part of it is missing.", canRetry: false)
        } else {
            phase = .refused(message: "Couldn't save this. Check your connection and try again.", canRetry: true)
        }
    }
}

/// These routes answer `{ error: <CODE>, message }`, and the money routes `{ error: <sentence>, code }`: either way, the code.
struct ClaimRefusalBody: Decodable {
    private let error: String?
    private let named: String?

    private enum CodingKeys: String, CodingKey {
        case error
        case named = "code"
    }

    var code: String? {
        named ?? error
    }

    static func from(_ error: any Error) -> ClaimRefusalBody? {
        guard let data = MoneyErrorBody.rawBody(of: error)?.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(ClaimRefusalBody.self, from: data)
    }
}

@MainActor
struct ClaimReceiptView: View {
    @State private var viewModel: ClaimReceiptViewModel
    private let onClose: @MainActor () -> Void

    init(token: String, onClose: @escaping @MainActor () -> Void) {
        _viewModel = State(initialValue: ClaimReceiptViewModel(token: token))
        self.onClose = onClose
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: Spacing.s4) { content }
                    .padding(Spacing.s4)
                    // One thing to read and one to do: a card in the middle of a big screen.
                    .shortPageCard()
                    .readableColumnBesideFold()
            }
            .background(Theme.Color.appBg)
            // The reading column goes inside the stack, where it reaches the page (padding outside a stack doesn't),
            // and keeps beside the Duo's fold: a column of fields and buttons. Close stays in the corner.
            .readableColumn()
            .navigationTitle("Your receipt")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { onClose() }
                        .disabled(viewModel.isSaving)
                        .accessibilityIdentifier("claimReceipt.close")
                }
            }
        }
        .task { await viewModel.load() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("claimReceipt")
    }

    @ViewBuilder private var content: some View {
        switch viewModel.phase {
        case .loading:
            Shimmer(height: 150, cornerRadius: Radii.lg)
            Shimmer(height: 50, cornerRadius: Radii.lg)
        case let .ready(preview):
            paper(preview)
            words("It goes to \(account), with your other receipts. You can review the business too.")
            PrimaryButton(title: "Save to Pantopus", isLoading: viewModel.isSaving) { await viewModel.save() }
                .accessibilityIdentifier("claimReceipt.save")
        case let .saved(answer):
            Icon(.circleCheck, size: 48, color: Theme.Color.success)
                .padding(.top, Spacing.s5)
            Text(answer.text ?? "Saved to Pantopus.")
                .font(.system(size: 20, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityIdentifier("claimReceipt.saved")
            words("It's in Orders, bookings & rewards, under Receipts.")
            PaidInvoiceReviewSection(offer: viewModel.review) { await viewModel.postReview() }
                .padding(.horizontal, -Spacing.s5)
            if let link = answer.link {
                PrimaryButton(title: "Open it") {
                    onClose()
                    DeepLinkRouter.shared.handle(path: link)
                }
                .accessibilityIdentifier("claimReceipt.open")
            }
        case let .refused(message, canRetry):
            Icon(.alertCircle, size: 44, color: Theme.Color.warningStrong)
                .padding(.top, Spacing.s5)
            words(message)
                .accessibilityIdentifier("claimReceipt.refused")
            if canRetry { PrimaryButton(title: "Try again") { await viewModel.retry() } }
        }
    }

    private func paper(_ preview: GuestClaimPreviewDTO) -> some View {
        // On a big screen the page is a card already, and this is its head.
        let isFramed = !WideLayout.isBigScreen
        let shape = RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
        return VStack(spacing: Spacing.s2) {
            Icon(.receiptText, size: 32, color: Theme.Color.primary600)
            if let amount = preview.amountText {
                Text(amount)
                    .font(.system(size: 26, weight: .heavy))
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appText)
            }
            if let business = preview.business {
                Text(business.name)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
            }
            let rest = [preview.title, preview.paidText].compactMap { $0 }.joined(separator: " \u{00B7} ")
            if !rest.isEmpty { words(rest) }
        }
        .frame(maxWidth: .infinity)
        .padding(isFramed ? Spacing.s5 : Spacing.s2)
        .background(isFramed ? Theme.Color.appSurface : Color.clear)
        .clipShape(shape)
        .overlay(shape.stroke(isFramed ? Theme.Color.appBorder : Color.clear, lineWidth: 1))
        .accessibilityElement(children: .combine)
    }

    private func words(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 14))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
    }

    /// Whose account it goes to: more than one person signs in on a shared phone.
    private var account: String {
        if case let .signedIn(user) = AuthManager.shared.state, !user.email.isEmpty { return user.email }
        return "your account"
    }
}
