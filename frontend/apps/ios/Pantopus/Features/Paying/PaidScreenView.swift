//
//  PaidScreenView.swift
//  Pantopus
//
//  The green paid screen a customer shows the staff (the web's `PaidScreen`): what was paid, by whom, when, its lines
//  and reference, and the verified review it earns. Every word and amount is the server's.
//

import SwiftUI

@MainActor
struct PaidScreenView: View {
    let paid: PaidScreenDTO
    /// Opens the business's chat with the payment's reference written in; nil draws no row.
    var onProblem: (@MainActor (PaidScreenDTO.Problem) -> Void)?
    @State private var review: PaidInvoiceReviewOffer

    init(
        paid: PaidScreenDTO,
        api: APIClient = .shared,
        onProblem: (@MainActor (PaidScreenDTO.Problem) -> Void)? = nil
    ) {
        self.paid = paid
        self.onProblem = onProblem
        _review = State(initialValue: Self.offer(paid, api: api))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            banner
            MoneyLinesCard(lines: paid.lines)
            VStack(alignment: .leading, spacing: Spacing.s2) {
                if let method { quiet(method) }
                if let refunded = paid.refundedText {
                    Text(refunded)
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                }
                if let receipt = paid.receipt { quiet(receipt.text) }
                if let problem = paid.problem, let onProblem {
                    Button { onProblem(problem) } label: {
                        Text(problem.text)
                            .scaledFont(12.5)
                            .underline()
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .hitArea(vertical: Spacing.s3)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("paidScreen.problem")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            PaidInvoiceReviewSection(offer: review) { await postReview() }
                .padding(.horizontal, -Spacing.s5)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("paidScreen")
    }

    private var banner: some View {
        let ink = paid.isRefunded ? Theme.Color.appText : Theme.Color.appTextInverse
        return VStack(spacing: Spacing.s1) {
            Icon(.circleCheck, size: 56, strokeWidth: 1.8, color: ink)
                .padding(.bottom, Spacing.s2)
            Text(paid.isRefunded ? "Refunded" : paid.amountText)
                .scaledFont(28, weight: .heavy)
                .monospacedDigit()
            if let payer = paid.payer {
                Text(payer).scaledFont(17, weight: .semibold)
            }
            Text([paid.businessName, paid.paidText].compactMap { $0 }.joined(separator: " \u{00B7} "))
                .scaledFont(13)
            if !paid.isRefunded, let words = paid.showStaffText {
                Text(words)
                    .scaledFont(13, weight: .semibold)
                    .padding(.horizontal, Spacing.s4)
                    .padding(.vertical, 6)
                    .background(ink.opacity(0.2), in: Capsule())
                    .padding(.top, Spacing.s3)
            }
        }
        .multilineTextAlignment(.center)
        .foregroundStyle(ink)
        .frame(maxWidth: .infinity)
        .padding(.horizontal, Spacing.s5)
        .padding(.vertical, Spacing.s8)
        .background(
            paid.isRefunded ? Theme.Color.appSurface : Theme.Color.successSolid,
            in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
        )
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("paidScreen.banner")
    }

    /// "Paid with Visa 4242 · Ref 1A2B3C4D".
    private var method: String? {
        let parts = [paid.methodText.map { "Paid with \($0)" }, paid.reference.map { "Ref \($0)" }].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " \u{00B7} ")
    }

    private func quiet(_ text: String) -> some View {
        Text(text)
            .scaledFont(12.5)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    private static func offer(_ paid: PaidScreenDTO, api: APIClient) -> PaidInvoiceReviewOffer {
        guard !paid.isRefunded, let review = paid.review else { return .none }
        if review.alreadyReviewed { return .posted(businessName: paid.businessName) }
        return review.ask.map { .ask(BusinessReviewModel(ask: $0, businessName: paid.businessName, api: api)) } ?? .none
    }

    private func postReview() async {
        guard case let .ask(model) = review else { return }
        switch await model.post() {
        case .posted: review = .posted(businessName: model.businessName)
        case let .closed(message): review = .closed(message: message)
        case .stay: break
        }
    }
}
