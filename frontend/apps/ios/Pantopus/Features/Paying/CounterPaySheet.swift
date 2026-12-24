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
    /// How tall what is shown is, for the card it is on an iPad.
    @State private var height: CGFloat = 0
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
            PayingPage(hasTwoSides: hasTwoSides, contentHeight: $height) { content }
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
        .keepsTypedWords(!viewModel.amountText.isEmpty, isBusy: viewModel.isPaying || isPaid)
        .closesOnEscape("Cancel", enabled: !viewModel.isPaying && !isPaid && viewModel.amountText.isEmpty) { close() }
        .dismissesKeyboardOnTapOutside()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("counterPay")
        // As a sheet (business page, local offer): on an iPad a card a page wide and as tall as what it shows, so the
        // amount and the total stand side by side; phones keep their sheet.
        .quoteCardHeight(height)
        .presentationSizingPageFittedOnIPad()
    }

    @ViewBuilder private var content: some View {
        switch viewModel.phase {
        case .checking:
            CounterPayLoading()
        case let .unavailable(message):
            PayingSign(icon: .store, text: message, ink: Theme.Color.appTextSecondary, isInSheet: isSheet) { EmptyView() }
        case let .unsettled(message):
            unsettled(message)
        case .ready:
            PayingSides { bought } due: { due }
        case let .paid(paid):
            paidView(paid)
        }
    }

    /// The amount stands beside what it comes to. Anything else is one thing to read.
    private var hasTwoSides: Bool {
        switch viewModel.phase {
        case .checking, .ready: true
        case .unavailable, .unsettled, .paid: false
        }
    }

    /// Shown as a sheet, not from its link (`CounterPayDoor`).
    private var isSheet: Bool {
        onClose == nil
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

    /// The amount and what it is for.
    @ViewBuilder private var bought: some View {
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
    }

    /// What it comes to, and paying it.
    @ViewBuilder private var due: some View {
        if let message = viewModel.message {
            Group {
                if viewModel.quote == nil, !viewModel.isQuoting {
                    CounterTotalToCome(problem: message)
                } else {
                    PayingNotice(icon: .alertTriangle, text: message, ink: Theme.Color.warningStrong)
                }
            }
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
            Shimmer(height: CounterTotalToCome.height, cornerRadius: Radii.lg)
        } else if viewModel.message == nil {
            CounterTotalToCome()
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
                .pointerLift(cornerRadius: Radii.pill)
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
        PayingSign(
            icon: .clock,
            text: message,
            ink: Theme.Color.warningStrong,
            identifier: "counterPay.unsettled",
            isInSheet: isSheet
        ) {
            PrimaryButton(title: "Check again") { await viewModel.checkAgain() }
                .accessibilityIdentifier("counterPay.checkAgain")
        }
    }

    @ViewBuilder
    private func paidView(_ paid: CounterPayViewModel.Paid) -> some View {
        if paid.isEarlier {
            PayingNotice(
                icon: .circleCheck,
                text: "Your last payment here went through. Here is its receipt.",
                ink: Theme.Color.success
            )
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
}

/// The counter still being read, in the shape it opens in.
@MainActor
struct CounterPayLoading: View {
    var body: some View {
        PayingSides {
            PayingBlocks(alone: [56, 140], beside: [71, 65])
        } due: {
            PayingBlocks(beside: [CounterTotalToCome.height, 44])
        }
    }
}

/// Where the total goes, before there is an amount or when the one typed can't be paid (`problem` says why): only beside
/// the amount, so Pay keeps its place when the total comes and goes. In one column Pay follows the fields, or the line
/// about them.
@MainActor
private struct CounterTotalToCome: View {
    static let height: CGFloat = 150
    var problem: String?
    @Environment(\.wideColumnsSplit) private var isBeside

    var body: some View {
        if isBeside {
            VStack(spacing: Spacing.s2) {
                Icon(
                    problem == nil ? .receiptText : .alertTriangle,
                    size: 24,
                    color: problem == nil ? Theme.Color.appTextMuted : Theme.Color.warning
                )
                Text(problem ?? "What you'll pay shows here once you enter the amount.")
                    .font(.system(size: 13))
                    .foregroundStyle(problem == nil ? Theme.Color.appTextSecondary : Theme.Color.appText)
                    .multilineTextAlignment(.center)
            }
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity, minHeight: Self.height)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .accessibilityElement(children: .combine)
        } else if let problem {
            PayingNotice(icon: .alertTriangle, text: problem, ink: Theme.Color.warningStrong)
        }
    }
}
