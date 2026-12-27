//
//  PersonMoneySheet.swift
//  Pantopus
//
//  "Request money" and "Pay" in a one-to-one chat between two people (money
//  loop, step 3): the amount and what it is for, then either the request goes
//  out (with what reaches you, from the server) or the card sheet opens at
//  once. "Set up payouts first" leads to the personal payouts screen; a payer
//  is told when the other person can't take payments yet. Same tags and
//  states as Android `PersonMoneySheet`.
//

import SwiftUI

@MainActor
struct PersonMoneySheet: View {
    @Bindable var viewModel: PersonMoneyViewModel
    let onDone: @MainActor (MoneyCardDTO?, String) -> Void
    let onClose: @MainActor () -> Void
    /// "Set up payouts": the Wallet, whose "Set up payouts" starts the personal Stripe sign-up.
    let onSetUpPayouts: @MainActor () -> Void
    /// The form's height in the card an iPad shows it in: a stack doesn't pass its content's on.
    @ScaledMetric(relativeTo: .body) private var formHeight: CGFloat = 440
    /// What a request adds: the lines of what they pay and what you get.
    @ScaledMetric(relativeTo: .body) private var quoteHeight: CGFloat = 100
    /// A notice in the form's place (payouts first, they can't take payments) is short: the card is as tall as it says.
    @State private var noticeHeight: CGFloat = 0

    /// The form shows, not a notice in its place.
    private var showsForm: Bool {
        !viewModel.needsPayouts && viewModel.cannotReceiveText == nil && viewModel.blockedText == nil
    }

    /// The bar over what is shown, 56 pt, and no less than a card of a few lines.
    private var cardHeight: CGFloat {
        guard showsForm || noticeHeight == 0 else { return max(240, noticeHeight + 56) }
        return viewModel.mode == .request ? formHeight + quoteHeight : formHeight
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if viewModel.needsPayouts {
                        payoutsFirst
                    } else if let text = viewModel.cannotReceiveText {
                        notice(text, identifier: "personMoney.cantTakePayments")
                    } else if let text = viewModel.blockedText {
                        notice(text, identifier: "personMoney.blocked")
                    } else {
                        form
                    }
                }
                .padding(Spacing.s4)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { noticeHeight = $0 }
            }
            .background(Theme.Color.appBg)
            .navigationTitle(viewModel.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Cancel") { onClose() }
                        .disabled(viewModel.isSending)
                        .accessibilityIdentifier("personMoney.cancel")
                }
            }
            .mailClosesOnEscape(
                "Cancel",
                dropsWords: !viewModel.amountText.isEmpty || !viewModel.whatFor.isEmpty || viewModel.isSending,
                perform: onClose
            )
        }
        .frame(idealHeight: cardHeight)
        .keepsTypedWords(!viewModel.amountText.isEmpty || !viewModel.whatFor.isEmpty, isBusy: viewModel.isSending)
        .accessibilityIdentifier("personMoney.sheet")
    }

    // MARK: - Form

    private var form: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            Text(viewModel.mode == .request
                ? "Ask \(viewModel.otherName) to pay you for something. They pay by card; no fee is added for them."
                : "Pay \(viewModel.otherName) for something by card. No fee is added for you.")
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            PantopusTextField(
                "Amount",
                text: $viewModel.amountText,
                placeholder: "0.00",
                state: viewModel.errorField == "amount_cents" ? .error(viewModel.error ?? "") : .default,
                isRequired: true,
                keyboardType: .decimalPad,
                identifier: "personMoney.amount",
                leadingText: "$"
            )
            PantopusTextField(
                "What it's for",
                text: $viewModel.whatFor,
                placeholder: viewModel.mode == .request ? "Concert tickets" : "Your half of dinner",
                state: viewModel.errorField == "what_for" ? .error(viewModel.error ?? "") : .default,
                isRequired: true,
                identifier: "personMoney.what"
            )
            if viewModel.mode == .request, let quote = viewModel.quote {
                SendQuoteBlock(quote: quote, identifier: "personMoney")
            }
            if let note = viewModel.payNote {
                Text(note)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityIdentifier("personMoney.noFee")
            }
            if viewModel.asksAdult {
                Toggle(isOn: $viewModel.confirmsAdult) {
                    Text("I'm 18 or older")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                }
                .tint(Theme.Color.primary600)
                .accessibilityIdentifier("personMoney.adult")
            }
            if let error = viewModel.error, viewModel.errorField == nil {
                Text(error)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("personMoney.error")
            }
            if let note = viewModel.canceledNote {
                Text(note)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityIdentifier("personMoney.canceled")
            }
            PrimaryButton(
                title: viewModel.buttonTitle,
                isLoading: viewModel.isSending,
                isEnabled: viewModel.canSubmit
            ) {
                Keyboard.close()
                if case let .done(card, message) = await viewModel.submit() {
                    onDone(card, message)
                }
            }
            .accessibilityIdentifier("personMoney.send")
        }
        .onChange(of: viewModel.amountText, initial: true) { _, _ in viewModel.scheduleQuote() }
    }

    // MARK: - Before the form

    private var payoutsFirst: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Set up payouts first")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            Text(
                "Money \(viewModel.otherName) pays you goes to your own payout account, then to your bank. "
                    + "Set it up once with Stripe, then send your request."
            )
            .font(.system(size: 13))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            Button { onSetUpPayouts() } label: {
                Text("Set up payouts")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .background(Theme.Color.primarySolid, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            }
            .buttonStyle(.plain)
            .pointerLift(cornerRadius: Radii.md)
            .padding(.top, Spacing.s2)
            .accessibilityIdentifier("personMoney.setUpPayouts")
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.warningBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("personMoney.payoutsFirst")
    }

    private func notice(_ text: String, identifier: String) -> some View {
        Text(text)
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurfaceSunken)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .accessibilityIdentifier(identifier)
    }
}
