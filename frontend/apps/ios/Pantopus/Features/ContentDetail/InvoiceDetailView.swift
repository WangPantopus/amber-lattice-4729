//
//  InvoiceDetailView.swift
//  Pantopus
//
//  A09.4 invoice detail. Wraps `TransactionalDetailShell` with the same
//  vocabulary as gig + listing. The invoice itself is read from
//  `GET /api/businesses/invoices/{id}`; the "Pay" CTA runs the real
//  pay → PaymentSheet → confirm sequence via the view-model. PaymentSheet
//  (presented by the SDK over the current screen) collects the card + handles
//  SCA/3-D Secure, and the result drives a success / not confirmed yet /
//  declined / canceled toast. On success the VM re-reads the invoice, so the
//  paid frame is whatever the backend says it is.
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
            // A paid invoice from a business: the payer's verified review, asked for where the payment shows.
            scrollFooter: {
                // A person's request, when Pay asked for it: the server's sentence and "I'm 18 or older".
                if let ask = viewModel.adultAsk {
                    InvoiceAdultAskCard(message: ask, isLoading: viewModel.isConfirmingAdult) { await confirmAdult() }
                }
                PaidInvoiceReviewSection(offer: viewModel.reviewOffer) { await viewModel.postReview() }
            }
        )
        // Share, or Decline, is the dock's second button: on a big screen what it opens points at it.
        .buttonDialogs(secondary: dockDialogs)
        .task { await viewModel.load() }
        // Marks the surface as checkout-enabled (the Stripe sheet itself is
        // presented by the SDK, not a SwiftUI sheet we own).
        .accessibilityIdentifier("checkout.paymentSheet")
        .overlay(alignment: .bottom) { toastOverlay }
        .onChange(of: viewModel.paymentStatus) { _, status in
            handle(status)
        }
        .modifier(DeclineQuestion(isAsked: $confirmsDecline, isOn: !WideLayout.mayBeBigScreen, decline: decline))
        // An invoice that takes a tip: the server's tip choices before the PaymentSheet.
        .sheet(isPresented: $viewModel.isTipSheetPresented) {
            InvoiceTipSheet(viewModel: viewModel)
        }
    }

    private func dockDialogs() -> AnyView {
        AnyView(
            Color.clear
                .modifier(DeclineQuestion(isAsked: $confirmsDecline, isOn: WideLayout.mayBeBigScreen, decline: decline))
                .systemShareSheet(item: $shareItem) { [$0.text] }
        )
    }

    private func decline() {
        Task {
            if let message = await viewModel.decline() {
                toast = ToastMessage(text: message, kind: .error)
            } else {
                toast = ToastMessage(text: "Request declined.", kind: .neutral)
            }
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

    /// "I'm 18 or older", then the payment again: one at a time with Pay.
    private func confirmAdult() async {
        guard !isPaying else { return }
        isPaying = true
        await viewModel.confirmAdult()
        isPaying = false
    }

    private func handle(_ status: InvoicePaymentStatus) {
        switch status {
        case .idle, .paying:
            break
        case .paid:
            toast = ToastMessage(text: "Payment complete.", kind: .success)
            viewModel.clearPaymentStatus()
        case .unconfirmed:
            toast = ToastMessage(text: Self.unconfirmedText, kind: .neutral)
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
                .accessibilityIdentifier(identifier(for: toast))
                .dismissToast(after: toast, minimum: 2.5) {
                    self.toast = nil
                }
        }
    }

    /// The payment may have gone through, so nothing is claimed either way. The same words as Android's.
    private static let unconfirmedText = "We couldn't confirm this payment yet. Check the invoice before paying again."

    private func identifier(for toast: ToastMessage) -> String {
        switch toast.kind {
        case .success: "checkout.paySuccess"
        case .error: "checkout.payDeclined"
        case .neutral: toast.text == Self.unconfirmedText ? "checkout.payUnconfirmed" : "checkout.cancel"
        }
    }
}

/// "Are you 18 or older?" on a person's request: the same words and tags as Android's `AdultConfirmNotice`.
private struct InvoiceAdultAskCard: View {
    let message: String
    let isLoading: Bool
    let onConfirm: @MainActor () async -> Void
    private static let cardId = "invoiceDetail.adult"

    var body: some View {
        // It appears at the foot of the page, where the dock can cover it: it moves up into view.
        ScrollViewReader { proxy in
            card
                .id(Self.cardId)
                .onAppear { withAnimation(.easeOut(duration: 0.2)) { proxy.scrollTo(Self.cardId, anchor: .center) } }
        }
    }

    private var card: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            Icon(.shield, size: 18, color: Theme.Color.primary600)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text("Are you 18 or older?")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text(message)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                GhostButton(title: "I'm 18 or older", isLoading: isLoading) { await onConfirm() }
                    .padding(.top, Spacing.s1)
                    .accessibilityIdentifier("invoiceDetail.adultConfirm")
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.primary50, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .padding(.horizontal, Spacing.s5)
        .padding(.top, Spacing.s3)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(Self.cardId)
    }
}

/// "Decline this request?", asked from the page on phones and from the Decline button on a big screen.
private struct DeclineQuestion: ViewModifier {
    @Binding var isAsked: Bool
    let isOn: Bool
    let decline: @MainActor () -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(
            "Decline this request?",
            isPresented: Binding(get: { isOn && isAsked }, set: { if isOn { isAsked = $0 } }),
            titleVisibility: .visible
        ) {
            Button("Decline", role: .destructive, action: decline)
                .accessibilityIdentifier("invoiceDetail.decline")
            Button("Keep it", role: .cancel) {}
        }
    }
}

private struct ShareTextItem: Identifiable {
    let id = UUID()
    let text: String
}
