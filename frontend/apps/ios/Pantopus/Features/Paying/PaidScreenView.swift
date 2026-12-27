//
//  PaidScreenView.swift
//  Pantopus
//
//  The green paid screen a customer shows the staff (the web's `PaidScreen`): what was paid, by whom, when, its lines
//  and reference, and the verified review it earns. Every word and amount is the server's.
//

import QuickLook
import SwiftUI

@MainActor
struct PaidScreenView: View {
    let paid: PaidScreenDTO
    /// Opens the business's chat with the payment's reference written in; nil draws no row.
    var onProblem: (@MainActor (PaidScreenDTO.Problem) -> Void)?
    @State private var review: PaidInvoiceReviewOffer
    /// The PDF receipt on screen, with the system's own Share and Save.
    @State private var paper: URL?
    @State private var isReadingPaper = false
    @State private var paperProblem: String?
    /// The app's window this is in, for the receipt's file.
    @Environment(\.appSceneID) private var sceneID
    private let api: APIClient

    init(
        paid: PaidScreenDTO,
        api: APIClient = .shared,
        onProblem: (@MainActor (PaidScreenDTO.Problem) -> Void)? = nil
    ) {
        self.paid = paid
        self.onProblem = onProblem
        self.api = api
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
                if let invoiceId = paid.invoiceId { paperRow(invoiceId: invoiceId) }
                if let problem = paid.problem, let onProblem {
                    Button { onProblem(problem) } label: {
                        Text(problem.text)
                            .scaledFont(12.5)
                            .underline()
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .pointerHighlight(outset: Spacing.s2)
                            .hitArea(horizontal: WideLayout.mayBeBigScreen ? Spacing.s2 : Spacing.s0, vertical: Spacing.s3)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("paidScreen.problem")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            PaidInvoiceReviewSection(offer: review) { await postReview() }
                .padding(.horizontal, -Spacing.s5)
        }
        .quickLookPreview($paper)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("paidScreen")
    }

    @ViewBuilder
    private func paperRow(invoiceId: String) -> some View {
        Button {
            Task { await readPaper(invoiceId: invoiceId) }
        } label: {
            HStack(spacing: Spacing.s1) {
                Icon(.fileText, size: 14, color: Theme.Color.primary600)
                Text(isReadingPaper ? "Opening\u{2026}" : "PDF receipt")
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.primary600)
            }
            .pointerHighlight(outset: Spacing.s2)
            .hitArea(horizontal: WideLayout.mayBeBigScreen ? Spacing.s2 : Spacing.s0, vertical: Spacing.s3)
        }
        .buttonStyle(.plain)
        .disabled(isReadingPaper)
        .accessibilityIdentifier("paidScreen.pdf")
        if let paperProblem { quiet(paperProblem) }
    }

    private func readPaper(invoiceId: String) async {
        isReadingPaper = true
        paperProblem = nil
        defer { isReadingPaper = false }
        do {
            let path = CustomerTransactionsEndpoints.receiptPath(invoiceId: invoiceId)
            let name = "Receipt from \(paid.businessName)"
            paper = try await CustomerPapers.read(path: path, name: name, window: sceneID, api: api)
        } catch {
            paperProblem = MoneyErrorBody.message(for: error, fallback: "Couldn't open the receipt. Try again.")
        }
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
