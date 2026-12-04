//
//  BusinessCustomerHistorySheet.swift
//  Pantopus
//
//  One person from "People you know": their dealings with the business,
//  newest first (`GET …/customers/:userId/history`). A paid row opens its
//  payment and refund sheet; "Send invoice" opens the Send sheet with this
//  person already picked as the named customer.
//

import SwiftUI

@MainActor
struct BusinessCustomerHistorySheet: View {
    @State private var viewModel: BusinessCustomerHistoryViewModel
    @State private var sendModel: BusinessSendViewModel?
    @State private var paymentTarget: MoneyPaymentTarget?
    @State private var toast: ToastMessage?
    @Environment(\.dismiss) private var dismiss
    private let access: BusinessMoneyAccessDTO?
    private let onOpenPayouts: (@MainActor () -> Void)?

    init(
        businessId: String,
        customer: BusinessCustomerDTO,
        access: BusinessMoneyAccessDTO?,
        onOpenPayouts: (@MainActor () -> Void)?
    ) {
        _viewModel = State(initialValue: BusinessCustomerHistoryViewModel(businessId: businessId, customer: customer))
        self.access = access
        self.onOpenPayouts = onOpenPayouts
    }

    private var canManage: Bool {
        access?.canManage == true
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    header
                    if canManage, viewModel.customer.canInvoice {
                        PrimaryButton(title: "Send invoice") {
                            sendModel = BusinessSendViewModel(
                                businessId: viewModel.businessId,
                                access: access,
                                tab: .named,
                                recipient: viewModel.invoiceRecipient
                            )
                        }
                        .accessibilityIdentifier("customerHistory.sendInvoice")
                    }
                    history
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle(viewModel.customer.firstName)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                        .accessibilityIdentifier("customerHistory.done")
                }
            }
            .overlay(alignment: .bottom) {
                if let toast {
                    ToastView(message: toast)
                        .padding(.bottom, Spacing.s8)
                        .dismissToast(after: toast, minimum: 2.5) { self.toast = nil }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .accessibilityIdentifier("customerHistory.sheet")
        .task { await viewModel.load() }
        .sheet(item: $sendModel) { model in
            CreateBusinessInvoiceSheet(
                viewModel: model,
                onSent: { message in
                    sendModel = nil
                    toast = ToastMessage(text: message, kind: .success)
                    Task { await viewModel.load() }
                },
                onDismiss: { sendModel = nil },
                onOpenPayouts: onOpenPayouts.map { open in
                    {
                        sendModel = nil
                        open()
                    }
                }
            )
        }
        .sheet(item: $paymentTarget) { target in
            BusinessPaymentDetailSheet(
                businessId: viewModel.businessId,
                paymentId: target.id,
                canRefund: canManage && access?.switches.invoiceRefunds == true
            ) { Task { await viewModel.load() } }
        }
    }

    private var header: some View {
        let customer = viewModel.customer
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(["\(customer.paidCount) paid", customer.paidText.map { "\($0) in all" }]
                .compactMap { $0 }.joined(separator: " · "))
                .font(.system(size: 15))
                .foregroundStyle(Theme.Color.appTextSecondary)
            HStack(spacing: Spacing.s2) {
                CustomerBadge(broughtBy: customer.broughtBy, wayIn: customer.wayIn, wayText: customer.wayText)
                if let since = BusinessMoneyFormat.shortMonth(customer.firstMet) {
                    Text("since \(since)")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("customerHistory.header")
    }

    @ViewBuilder private var history: some View {
        switch viewModel.state {
        case .loading:
            VStack(spacing: Spacing.s2) {
                ForEach(0..<3, id: \.self) { _ in Shimmer(height: 56, cornerRadius: Radii.md) }
            }
        case let .error(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load their history",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await viewModel.load() },
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
        case let .loaded(entries) where entries.isEmpty:
            Text("Nothing yet.")
                .font(.system(size: 14))
                .foregroundStyle(Theme.Color.appTextSecondary)
        case let .loaded(entries):
            VStack(spacing: Spacing.s0) {
                ForEach(Array(entries.enumerated()), id: \.offset) { index, entry in
                    if index > 0 {
                        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.horizontal, Spacing.s4)
                    }
                    historyRow(entry)
                }
            }
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("customerHistory.list")
        }
    }

    @ViewBuilder
    private func historyRow(_ entry: BusinessCustomerHistoryEntryDTO) -> some View {
        let opens = entry.paymentId != nil && ["paid", "refunded"].contains(entry.status ?? "")
        let content = HStack(spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text(entry.what)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text([
                    BusinessMoneyFormat.shortDay(entry.at),
                    (entry.refundedCents ?? 0) > 0 ? "\(BusinessMoneyFormat.money(entry.refundedCents ?? 0)) refunded" : nil,
                    (entry.tipCents ?? 0) > 0 ? "\(BusinessMoneyFormat.money(entry.tipCents ?? 0)) tip" : nil
                ].compactMap { $0 }.joined(separator: " · "))
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Spacer(minLength: Spacing.s2)
            VStack(alignment: .trailing, spacing: Spacing.s1) {
                if let amount = entry.amountText {
                    Text(amount)
                        .font(.system(size: 15, weight: .semibold))
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appText)
                }
                if let status = entry.status {
                    StatusChip(BusinessMoneyFormat.statusLabel(status), variant: BusinessMoneyFormat.statusVariant(status))
                }
            }
            if opens {
                Icon(.chevronRight, size: 14, color: Theme.Color.appTextMuted)
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .contentShape(Rectangle())

        if opens, let paymentId = entry.paymentId {
            Button { paymentTarget = MoneyPaymentTarget(id: paymentId) } label: { content }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isButton)
                .accessibilityIdentifier("customerHistory.payment.\(paymentId)")
        } else {
            content
                .accessibilityElement(children: .combine)
        }
    }
}
