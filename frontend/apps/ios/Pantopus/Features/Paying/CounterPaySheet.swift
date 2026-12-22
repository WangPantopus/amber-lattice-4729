//
//  CounterPaySheet.swift
//  Pantopus
//
//  A business's counter, paid in the app: the amount, the server's lines (with the coupon taken off when it was opened
//  from one), tip choices where the business takes tips, Pay, and the green paid screen to show the staff.
//  `CounterPayViewModel` does the work.
//

import SwiftUI

@MainActor
struct CounterPaySheet: View {
    @State private var viewModel: CounterPayViewModel
    @FocusState private var amountFocused: Bool
    @Environment(\.dismiss) private var dismiss
    /// Opens the business's chat about a payment, after the sheet has closed; nil leaves the row out.
    private let onProblem: (@MainActor (PaidScreenDTO.Problem) -> Void)?

    /// Closes it where it wasn't shown as a sheet.
    private let onClose: (@MainActor () -> Void)?

    init(
        target: CounterPayTarget,
        page: CounterPageResponse? = nil,
        onClose: (@MainActor () -> Void)? = nil,
        onProblem: (@MainActor (PaidScreenDTO.Problem) -> Void)? = nil
    ) {
        _viewModel = State(initialValue: CounterPayViewModel(target: target, page: page))
        self.onClose = onClose
        self.onProblem = onProblem
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    switch viewModel.phase {
                    case .checking:
                        Shimmer(height: 56, cornerRadius: Radii.lg)
                        Shimmer(height: 140, cornerRadius: Radii.lg)
                    case let .unavailable(message):
                        notice(icon: .store, text: message, ink: Theme.Color.appTextSecondary)
                    case let .unsettled(message):
                        unsettled(message)
                    case .ready:
                        ready
                    case let .paid(paid):
                        paidView(paid)
                    }
                }
                .padding(Spacing.s4)
                .readableColumnBesideFold()
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.Color.appBg)
            // The reading column goes inside the stack, where it reaches the page (padding outside a stack doesn't),
            // and keeps beside the Duo's fold: a column of fields and buttons. Close stays in the corner.
            .readableColumn()
            .navigationTitle("Pay \(viewModel.target.businessName)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(isPaid ? "Done" : "Cancel") { close() }
                        .disabled(viewModel.isPaying)
                        .accessibilityIdentifier("counterPay.close")
                }
            }
        }
        .task { await viewModel.load() }
        // The server's answer to a payment is read on this sheet, and its receipt is closed with Done.
        .interactiveDismissDisabled(viewModel.isPaying || isPaid)
        .dismissesKeyboardOnTapOutside()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("counterPay")
        // As a sheet (business page, local offer): page-sized on an iPad, not a fitted card (its reading column measures
        // the space it is given, so a card sized to the content would come out short); phones keep their sheet.
        .presentationSizingPageOnIPad()
    }

    /// The payer closed it themselves, so a receipt on it has been seen. One that goes any other way is shown again the
    /// next time this counter opens.
    private func close() {
        viewModel.closed()
        if let onClose { onClose() } else { dismiss() }
    }

    private var isPaid: Bool {
        if case .paid = viewModel.phase { return true }
        return false
    }

    @ViewBuilder private var ready: some View {
        if let label = viewModel.coupon?.label {
            HStack(spacing: Spacing.s2) {
                Icon(.ticket, size: 16, color: Theme.Color.warningStrong)
                Text("Your coupon is attached: \(label)")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.warningStrong)
                Spacer(minLength: Spacing.s0)
            }
            .padding(Spacing.s3)
            .background(Theme.Color.warningBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.warningLight, lineWidth: 1)
            )
            .accessibilityIdentifier("counterPay.coupon")
        }
        VStack(alignment: .leading, spacing: 6) {
            Text(amountLabel)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
            HStack(spacing: Spacing.s1) {
                Text("$")
                    .font(.system(size: 22, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .allowsHitTesting(false)
                TextField("0.00", text: $viewModel.amountText)
                    .font(.system(size: 22, weight: .semibold))
                    .monospacedDigit()
                    .keyboardType(.decimalPad)
                    .focused($amountFocused)
                    .disabled(viewModel.isPaying)
                    .accessibilityIdentifier("counterPay.amount")
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 52)
            .typesInFieldOnTap($amountFocused)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(amountFocused ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: 1)
            )
            if let coupon = viewModel.coupon, coupon.minPurchaseCents > 0 {
                Text("Minimum purchase \(CounterPayViewModel.dollars(coupon.minPurchaseCents)).")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
        }
        memoField
        if let message = viewModel.message {
            notice(icon: .alertTriangle, text: message, ink: Theme.Color.warningStrong)
                .accessibilityIdentifier("counterPay.message")
        }
        if let quote = viewModel.quote {
            OfferQuoteLines(lines: quote.lines)
            if quote.tipsOn, !quote.tipChoices.isEmpty {
                tips(quote)
            }
            if let note = quote.noFeeText {
                Text(note)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
        } else if viewModel.isQuoting {
            Shimmer(height: 150, cornerRadius: Radii.lg)
        }
        PrimaryButton(
            title: viewModel.quote.map { "Pay \($0.totalText)" } ?? "Pay",
            isLoading: viewModel.isPaying,
            isEnabled: viewModel.canPay
        ) {
            amountFocused = false
            await viewModel.pay()
        }
        .accessibilityIdentifier("counterPay.pay")
        if viewModel.coupon != nil {
            Text("Held for this checkout for ten minutes. If you back out, the coupon is yours to use again.")
                .font(.system(size: 12))
                .foregroundStyle(Theme.Color.appTextMuted)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func tips(_ quote: InvoicePayQuoteDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Add a tip")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
            HStack(spacing: Spacing.s2) {
                tipChip("No tip", selected: viewModel.tipKey == nil || viewModel.tipKey == "none") { viewModel.pickTip(nil) }
                ForEach(quote.tipChoices) { choice in
                    tipChip(choice.label, selected: viewModel.tipKey == choice.key) { viewModel.pickTip(choice) }
                }
            }
            if let note = quote.tipNote {
                Text(note)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
        }
    }

    private func tipChip(_ label: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(selected ? Theme.Color.appTextInverse : Theme.Color.appText)
                .padding(.horizontal, 14)
                .frame(minHeight: 40)
                .background(selected ? Theme.Color.primarySolid : Theme.Color.appSurface)
                .clipShape(Capsule())
                .overlay(Capsule().stroke(selected ? Color.clear : Theme.Color.appBorder, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }

    private var amountLabel: String {
        if viewModel.coupon != nil { return "Order total before the coupon" }
        return viewModel.target.coupon == nil ? "Amount" : "Order total"
    }

    private var memoField: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("What's it for? (optional)")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
            TextField("Two coffees", text: $viewModel.memo)
                .font(.system(size: 15))
                .disabled(viewModel.isPaying)
                .padding(.horizontal, 14)
                .frame(minHeight: 46)
                .typesInFieldOnTap()
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
                .accessibilityIdentifier("counterPay.memo")
        }
    }

    /// The last payment here is still being checked: nothing new can be paid until the server has answered.
    private func unsettled(_ message: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            notice(icon: .clock, text: message, ink: Theme.Color.warningStrong)
                .accessibilityIdentifier("counterPay.unsettled")
            PrimaryButton(title: "Check again") { await viewModel.checkAgain() }
                .accessibilityIdentifier("counterPay.checkAgain")
        }
    }

    @ViewBuilder
    private func paidView(_ paid: CounterPayViewModel.Paid) -> some View {
        if paid.isEarlier {
            notice(icon: .circleCheck, text: "Your last payment here went through. Here is its receipt.", ink: Theme.Color.success)
                .accessibilityIdentifier("counterPay.earlier")
        }
        if let screen = paid.screen {
            // On a big screen the receipt shown to the staff is one centred card, its buttons as wide under it.
            PaidScreenView(paid: screen, onProblem: onProblem.map { open in
                { problem in
                    close()
                    open(problem)
                }
            })
            .padBottomActionWidth()
        } else {
            paidWords(paid)
        }
        VStack(spacing: Spacing.s3) {
            PrimaryButton(title: "Done") { close() }
                .accessibilityIdentifier("counterPay.done")
            if paid.isEarlier {
                GhostButton(title: "Make another payment") { await viewModel.payAgain() }
                    .accessibilityIdentifier("counterPay.payAgain")
            }
        }
        .padBottomActionWidth()
    }

    private func paidWords(_ paid: CounterPayViewModel.Paid) -> some View {
        VStack(spacing: Spacing.s3) {
            Icon(
                paid.confirmed ? .circleCheck : .clock,
                size: 44,
                color: paid.confirmed ? Theme.Color.success : Theme.Color.warningStrong
            )
            Text(paid.confirmed ? "Paid" : "Confirming your payment")
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(paid.message)
                .font(.system(size: 14))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Spacing.s6)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("counterPay.paid")
    }

    private func notice(icon: PantopusIcon, text: String, ink: Color) -> some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(icon, size: 16, color: ink)
            Text(text)
                .font(.system(size: 13))
                .foregroundStyle(ink)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
    }
}
