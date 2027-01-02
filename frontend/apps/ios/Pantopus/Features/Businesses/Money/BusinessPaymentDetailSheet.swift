//
//  BusinessPaymentDetailSheet.swift
//  Pantopus
//
//  The bottom sheet for one paid invoice, pay-link, counter payment or any
//  payment from the Money hub's list: the server's lines in its order (a
//  negative line is a deduction), the payout, and the Refund card — Full or
//  Part, the tip rule, and after payout the server's reason plus "Contact
//  Pantopus support". On a big screen the invoice list opens it beside itself
//  instead: what it was for, the figures and the refund, side by side where
//  they fit.
//

import SwiftUI
import UIKit

/// Opens the sheet for one payment.
struct MoneyPaymentTarget: Identifiable, Hashable {
    let id: String
}

@MainActor
struct BusinessPaymentDetailSheet: View {
    @State private var viewModel: BusinessPaymentDetailViewModel
    /// A refund went through: the host re-reads its lists.
    let onChanged: @MainActor () -> Void
    /// Open beside the list it was picked from, not in a sheet: no Done.
    private let isBesideList: Bool
    /// What it was for: the invoice's own lines, shown when it is open beside the list, whose card leaves them out.
    /// The server's lines are only the money.
    private let items: [BusinessInvoiceRow.LineItem]
    /// Whether a refund is in flight: a list this is open beside keeps it open until the answer is in, as the sheet
    /// can't close until then.
    private let onRefunding: @MainActor (Bool) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.isHiddenSubTab) private var hidden
    @State private var toast: ToastMessage?
    @State private var showsEmailFallback = false

    init(
        businessId: String,
        paymentId: String,
        canRefund: Bool,
        isBesideList: Bool = false,
        items: [BusinessInvoiceRow.LineItem] = [],
        onChanged: @escaping @MainActor () -> Void = {},
        onRefunding: @escaping @MainActor (Bool) -> Void = { _ in }
    ) {
        _viewModel = State(initialValue: BusinessPaymentDetailViewModel(
            businessId: businessId,
            paymentId: paymentId,
            canRefund: canRefund
        ))
        self.isBesideList = isBesideList
        self.items = items
        self.onRefunding = onRefunding
        self.onChanged = onChanged
    }

    /// The iPad card's height at the default text size: the figures with the refund form under them, or alone.
    @ScaledMetric(relativeTo: .body) private var refundHeight: CGFloat = 700
    @ScaledMetric(relativeTo: .body) private var figuresHeight: CGFloat = 440
    /// What the loaded figures and the refund form take: a sale with tax and a tip has more lines, and its button was cut.
    @State private var linesHeight: CGFloat = 0
    /// The title and Done over them.
    private static let barHeight: CGFloat = 64

    var body: some View {
        page
            .accessibilityIdentifier("moneyPayment.sheet")
            .task(id: !hidden && scenePhase == .active && viewModel.currentAccount) {
                if !hidden, scenePhase == .active, viewModel.currentAccount {
                    await viewModel.load()
                } else {
                    viewModel.clearAccess()
                }
            }
            .onChange(of: viewModel.currentAccount) { _, current in
                if !current {
                    viewModel.clearAccess()
                    if !isBesideList { dismiss() }
                }
            }
            .onDisappear { if viewModel.attemptedRefund { onChanged() } }
            .onChange(of: viewModel.isRefunding) { _, isRefunding in onRefunding(isRefunding) }
            .onChange(of: viewModel.refundDone) { _, done in
                guard let done else { return }
                toast = ToastMessage(text: done, kind: .success)
                viewModel.refundDone = nil
                onChanged()
            }
            .onChange(of: viewModel.feeAsked) { _, asked in
                guard let asked else { return }
                toast = ToastMessage(text: asked, kind: .success)
                viewModel.feeAsked = nil
            }
            .emailFallbackAlert(address: "support@pantopus.com", isPresented: $showsEmailFallback)
    }

    @ViewBuilder private var page: some View {
        if isBesideList {
            content
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                .overlay(alignment: .bottom) { toastOverlay }
        } else {
            NavigationStack {
                content
                    .background(Theme.Color.appBg)
                    .navigationTitle(title)
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .topBarTrailing) {
                            Button("Done") { dismiss() }
                                // A refund in flight finishes before the sheet can close.
                                .disabled(viewModel.isRefunding)
                                .accessibilityIdentifier("moneyPayment.done")
                        }
                    }
                    .overlay(alignment: .bottom) { toastOverlay }
            }
            .frame(idealHeight: linesHeight > 0 ? linesHeight + Self.barHeight : viewModel.canRefund ? refundHeight : figuresHeight)
            .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
            .keepsTypedWords(hasTyped, isBusy: viewModel.isRefunding || viewModel.isAskingFee)
            // Done drops a refund being written without asking, so Esc is Done only while nothing was typed in it.
            .closesOnEscape("Done", enabled: !viewModel.isRefunding && !viewModel.isAskingFee && !hasTyped) { dismiss() }
        }
    }

    private var hasTyped: Bool {
        !viewModel.partText.isEmpty || !viewModel.note.isEmpty || !viewModel.feeReason.isEmpty
    }

    private var title: String {
        guard let payment = viewModel.payment else { return "Payment" }
        let kind = payment.summary.kindText ?? BusinessMoneyFormat.kindLabel(payment.summary.kind)
        guard let name = payment.summary.customer?.name else { return kind }
        return "\(kind) · \(name)"
    }

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case .loading:
            MoneyPaymentLoading(showsRefund: isBesideList && viewModel.canRefund)
                .padding(Spacing.s4)
                .frame(maxHeight: .infinity, alignment: .top)
        case let .error(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load this payment",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await viewModel.load() },
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
        case let .loaded(payment):
            ScrollView {
                if isBesideList {
                    VStack(alignment: .leading, spacing: Spacing.s4) {
                        Text(title)
                            .scaledFont(22, weight: .bold)
                            .foregroundStyle(Theme.Color.appText)
                            .accessibilityAddTraits(.isHeader)
                        if viewModel.canRefund, let refundable = payment.refundable {
                            WideColumns {
                                VStack(alignment: .leading, spacing: Spacing.s4) {
                                    itemsCard
                                    figures(payment)
                                }
                                .placeColumn(.leading, order: 0)
                                refundCard(payment, refundable: refundable)
                                    .padding(.top, Spacing.s4)
                                    .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                            }
                        } else {
                            itemsCard
                            figures(payment)
                        }
                    }
                    .padding(Spacing.s4)
                } else {
                    VStack(alignment: .leading, spacing: Spacing.s4) {
                        figures(payment)
                        if viewModel.canRefund, let refundable = payment.refundable {
                            refundCard(payment, refundable: refundable)
                        }
                    }
                    .padding(Spacing.s4)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { linesHeight = $0 }
                }
            }
        }
    }

    @ViewBuilder private var itemsCard: some View {
        if !items.isEmpty {
            MoneyLinesCard(lines: items.map { MoneyLineDTO(key: "item.\($0.id)", label: $0.title, cents: 0, text: $0.amountLabel) })
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("moneyPayment.items")
        }
    }

    @ViewBuilder private func figures(_ payment: BusinessPaymentDetailDTO) -> some View {
        header(payment)
        MoneyLinesCard(lines: payment.lines)
        if let fee = payment.feeQuestion {
            FeeQuestionCard(fee: fee, viewModel: viewModel)
        }
        if let payout = payment.payoutText {
            Text(payout)
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityIdentifier("moneyPayment.payoutText")
        }
    }

    private func header(_ payment: BusinessPaymentDetailDTO) -> some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text(payment.summary.paidText ?? BusinessMoneyFormat.money(payment.summary.paidCents))
                    .font(.system(size: 26, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Text([
                    BusinessMoneyFormat.dateTime(payment.summary.capturedAt),
                    payment.methodText,
                    payment.summary.broughtBy == "pantopus" ? "Brought by Pantopus" : "Your customer"
                ].compactMap { $0 }.joined(separator: " · "))
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Spacer(minLength: Spacing.s2)
            if let payout = BusinessMoneyFormat.payoutLabel(payment.summary.payout) {
                StatusChip(payout, variant: BusinessMoneyFormat.payoutVariant(payment.summary.payout))
            }
        }
    }
}

// MARK: - Refund

extension BusinessPaymentDetailSheet {
    private func refundCard(_ payment: BusinessPaymentDetailDTO, refundable: BusinessRefundableDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("Refund")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            if !refundable.canRefund {
                closedRefund(refundable)
            } else {
                if viewModel.hasPendingRefund {
                    Text("The last refund hasn’t been confirmed. Retrying checks the same request.")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                } else {
                    Picker("How much to refund", selection: $viewModel.mode) {
                        Text("Full").tag(BusinessRefundMode.full)
                        Text("Part").tag(BusinessRefundMode.part)
                    }
                    .pickerStyle(.segmented)
                    .disabled(!refundable.canPartial || !refundable.fullAllowed)
                    .accessibilityIdentifier("moneyPayment.refundMode")
                    if viewModel.mode == .full {
                        Text("All that's left: \(BusinessMoneyFormat.money(refundable.leftCents)).")
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    } else {
                        PantopusTextField(
                            "Amount (up to \(BusinessMoneyFormat.money(refundable.maxPartialCents)))",
                            text: $viewModel.partText,
                            placeholder: "0.00",
                            keyboardType: .decimalPad,
                            identifier: "moneyPayment.partAmount",
                            leadingText: "$"
                        )
                    }
                    if let tipNote = payment.tipNote {
                        noteLine(tipNote, icon: .info)
                    }
                    if let package = refundable.package {
                        noteLine(
                            "\(package.used) of \(package.total) sessions used. A refund takes back the unused sessions "
                                + "it pays for.",
                            icon: .calendar
                        )
                    }
                    PantopusTextField(
                        "Note (optional)",
                        text: $viewModel.note,
                        placeholder: "For your records",
                        identifier: "moneyPayment.note"
                    )
                }
                if let error = viewModel.refundError {
                    Text(error)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.error)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("moneyPayment.refundError")
                    if viewModel.refundErrorNeedsSupport {
                        supportLink
                    }
                }
                DestructiveButton(
                    title: viewModel.refundButtonTitle,
                    isLoading: viewModel.isRefunding,
                    isEnabled: viewModel.canSubmit
                ) {
                    await viewModel.refund()
                }
                .accessibilityIdentifier("moneyPayment.refund")
            }
        }
        .padding(Spacing.s4)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("moneyPayment.refundCard")
    }

    private func closedRefund(_ refundable: BusinessRefundableDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text(refundable.closedText ?? "This payment can't be refunded here.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("moneyPayment.refundClosed")
            DestructiveButton(title: "Refund", isEnabled: false) {}
            // After payout, a failed refund or a dispute, only Pantopus support can help.
            if BusinessPaymentDetailViewModel.supportReasons.contains(refundable.closedReason ?? "") {
                supportLink
            }
        }
    }

    private var supportLink: some View {
        Button { contactSupport() } label: {
            Text("Contact Pantopus support")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Color.business)
                .pointerHighlight(outset: Spacing.s2)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("moneyPayment.contactSupport")
    }

    private func noteLine(_ text: String, icon: PantopusIcon) -> some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(icon, size: 14, color: Theme.Color.appTextSecondary)
                .padding(.top, 1)
            Text(text)
                .font(.system(size: 12))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("moneyPayment.tipNote")
    }

    private func contactSupport() {
        let subject = "Refund for payment \(viewModel.paymentId)"
        var components = URLComponents()
        components.scheme = "mailto"
        components.path = "support@pantopus.com"
        components.queryItems = [URLQueryItem(name: "subject", value: subject)]
        guard let url = components.url else { return }
        Task {
            if await !UIApplication.shared.open(url) { showsEmailFallback = true }
        }
    }

    @ViewBuilder private var toastOverlay: some View {
        if let toast {
            ToastView(message: toast)
                .padding(.bottom, Spacing.s8)
                .transition(.opacity)
                .accessibilityIdentifier("moneyPayment.toast")
                .dismissToast(after: toast, minimum: 2.5) { self.toast = nil }
        }
    }
}

/// The payment's shape while it is read. Beside a list its refund gets the other column, as it will.
@MainActor
private struct MoneyPaymentLoading: View {
    let showsRefund: Bool

    var body: some View {
        WideColumns {
            VStack(spacing: Spacing.s3) {
                Shimmer(height: 64, cornerRadius: Radii.lg)
                Shimmer(height: 180, cornerRadius: Radii.lg)
            }
            .placeColumn(.leading, order: 0)
            if showsRefund {
                Shimmer(height: 280, cornerRadius: Radii.lg)
                    .padding(.top, Spacing.s3)
                    .placeColumn(.trailing, order: 1, trimsTop: Spacing.s3)
            }
        }
    }
}

/// The server's lines, in its order; the last "yours" / "total" line bold.
@MainActor
struct MoneyLinesCard: View {
    let lines: [MoneyLineDTO]

    private static let emphasized: Set<String> = ["yours", "total", "paid"]

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ForEach(Array(lines.enumerated()), id: \.offset) { index, line in
                HStack {
                    Text(line.label)
                        .font(.system(size: 14, weight: Self.emphasized.contains(line.key) ? .semibold : .regular))
                        .foregroundStyle(Theme.Color.appText)
                    Spacer(minLength: Spacing.s2)
                    Text(line.text)
                        .font(.system(size: 14, weight: Self.emphasized.contains(line.key) ? .semibold : .regular))
                        .monospacedDigit()
                        .foregroundStyle(line.cents < 0 ? Theme.Color.appTextSecondary : Theme.Color.appText)
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s3)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("moneyLine.\(line.key)")
                if index < lines.count - 1 {
                    Rectangle()
                        .fill(Theme.Color.appBorderSubtle)
                        .frame(height: 1)
                        .padding(.horizontal, Spacing.s4)
                }
            }
        }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
    }
}
