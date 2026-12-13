//
//  InvoiceDetailView.swift
//  Pantopus
//
//  A09.4 invoice detail. Wraps `TransactionalDetailShell` with the same
//  vocabulary as gig + listing. The invoice itself is read from
//  `GET /api/businesses/invoices/{id}`; the "Pay" CTA runs the real
//  pay → PaymentSheet → confirm sequence via the view-model. PaymentSheet
//  (presented by the SDK over the current screen) collects the card + handles
//  SCA/3-D Secure, and the result drives a success / declined / canceled
//  toast. On success the VM re-reads the invoice, so the paid frame is
//  whatever the backend says it is.
//

import SwiftUI

public struct InvoiceDetailView: View {
    @State private var viewModel: InvoiceDetailViewModel
    @State private var toast: ToastMessage?
    @State private var isPaying = false
    @State private var shareItem: ShareTextItem?
    @State private var confirmsDecline = false
    private let onBack: @MainActor () -> Void

    public init(
        viewModel: InvoiceDetailViewModel,
        onBack: @escaping @MainActor () -> Void = {}
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onBack = onBack
    }

    public var body: some View {
        TransactionalDetailShell(
            state: viewModel.state,
            onBack: onBack,
            onPrimaryAction: { pay() },
            // The paid dock's secondary button is "Share"; a person's unpaid
            // request has "Decline" there; an invoice's due dock has none.
            onSecondaryAction: {
                if viewModel.offersDecline {
                    confirmsDecline = true
                } else {
                    shareItem = ShareTextItem(text: viewModel.shareSummary)
                }
            },
            onRetry: { Task { await viewModel.refresh() } },
            onMessageCounterparty: nil,
            // A paid invoice from a business: the payer's verified review, asked for where the payment shows.
            scrollFooter: { PaidInvoiceReviewSection(offer: viewModel.reviewOffer) { await viewModel.postReview() } }
        )
        .task { await viewModel.load() }
        // Marks the surface as checkout-enabled (the Stripe sheet itself is
        // presented by the SDK, not a SwiftUI sheet we own).
        .accessibilityIdentifier("checkout.paymentSheet")
        .overlay(alignment: .bottom) { toastOverlay }
        .onChange(of: viewModel.paymentStatus) { _, status in
            handle(status)
        }
        .sheet(item: $shareItem) { item in
            SystemShareSheet(items: [item.text])
        }
        .confirmationDialog("Decline this request?", isPresented: $confirmsDecline, titleVisibility: .visible) {
            Button("Decline", role: .destructive) {
                Task {
                    if let message = await viewModel.decline() {
                        toast = ToastMessage(text: message, kind: .error)
                    } else {
                        toast = ToastMessage(text: "Request declined.", kind: .neutral)
                    }
                }
            }
            .accessibilityIdentifier("invoiceDetail.decline")
            Button("Keep it", role: .cancel) {}
        }
        // An invoice that takes a tip: the server's tip choices before the PaymentSheet.
        .sheet(isPresented: $viewModel.isTipSheetPresented) {
            InvoiceTipSheet(viewModel: viewModel)
        }
    }

    private func pay() {
        guard !isPaying else { return }
        isPaying = true
        Task {
            await viewModel.payNow()
            isPaying = false
        }
    }

    private func handle(_ status: InvoicePaymentStatus) {
        switch status {
        case .idle, .paying:
            break
        case .paid:
            toast = ToastMessage(text: "Payment complete.", kind: .success)
            viewModel.clearPaymentStatus()
        case .canceled:
            toast = ToastMessage(text: "Payment canceled.", kind: .neutral)
            viewModel.clearPaymentStatus()
        case let .declined(message):
            toast = ToastMessage(text: message, kind: .error)
            viewModel.clearPaymentStatus()
        }
    }

    @ViewBuilder private var toastOverlay: some View {
        if let toast {
            ToastView(message: toast)
                .padding(.bottom, Spacing.s8)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .accessibilityIdentifier(identifier(for: toast.kind))
                .dismissToast(after: toast, minimum: 2.5) {
                    self.toast = nil
                }
        }
    }

    private func identifier(for kind: ToastKind) -> String {
        switch kind {
        case .success: "checkout.paySuccess"
        case .error: "checkout.payDeclined"
        case .neutral: "checkout.cancel"
        }
    }
}

private struct ShareTextItem: Identifiable {
    let id = UUID()
    let text: String
}
