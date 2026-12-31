//
//  GiftCardBuySheet.swift
//  Pantopus
//
//  "Gift card" on a business's page (Phase C1): how much, for whom, and Pay. Used only at that business.
//

import SwiftUI

/// The business whose gift card is being bought.
struct GiftCardTarget: Identifiable, Hashable {
    let businessId: String
    let businessName: String
    let offer: GiftCardOfferDTO
    let wayIn: String?

    var id: String {
        businessId
    }
}

@MainActor
struct GiftCardBuySheet: View {
    @State private var model: GiftCardBuyModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize

    init(target: GiftCardTarget) {
        _model = State(initialValue: GiftCardBuyModel(target))
    }

    /// The iPad card's height for this form at the default text size.
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 700

    var body: some View {
        NavigationStack {
            Group {
                if let outcome = model.outcome { finished(outcome) } else { form }
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Gift card")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(model.outcome == nil ? "Cancel" : "Done") { dismiss() }
                        .disabled(model.isPaying)
                        .accessibilityIdentifier("giftCard.close")
                }
            }
        }
        .keepsTypedWords(!closesFreely, isBusy: model.isPaying)
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.large], dragIndicator: .visible)
        .dismissesKeyboardOnTapOutside()
        .accessibilityIdentifier("giftCard")
        // No key pays: only the button does.
        .closesOnEscape(model.outcome == nil ? "Cancel" : "Done", enabled: closesFreely) { dismiss() }
    }

    /// Cancel drops what was typed without asking, so Esc is Cancel only while nothing was.
    private var closesFreely: Bool {
        if model.outcome != nil { return true }
        return !model.isPaying && [model.typed, model.recipientName, model.recipientEmail, model.note].allSatisfy(\.isEmpty)
    }

    private var form: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s5) {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text("A gift card for \(model.businessName). \(model.offer.worksText ?? "It can be used only there.")")
                        .scaledFont(15)
                        .foregroundStyle(Theme.Color.appText)
                    if let back = model.offer.backText {
                        Text(back)
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                amounts
                recipient
                if let problem = model.problem {
                    StorefrontNotice(icon: .alertCircle, text: problem, tone: .error)
                        .accessibilityIdentifier("giftCard.problem")
                }
            }
            .padding(Spacing.s4)
            .frame(maxWidth: 640)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom, spacing: 0) { payBar }
    }

    private var amounts: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            title("How much")
            // At the accessibility text sizes an amount gets more room.
            let narrowest: CGFloat = typeSize.isAccessibilitySize ? 160 : 92
            LazyVGrid(columns: [GridItem(.adaptive(minimum: narrowest), spacing: Spacing.s2)], spacing: Spacing.s2) {
                ForEach(model.offer.presets, id: \.self) { preset in
                    chip(BusinessMoneyFormat.money(preset), on: !model.isCustom && model.cents == preset) { model.pick(preset) }
                        .accessibilityIdentifier("giftCard.amount.\(preset)")
                }
                chip("Other", on: model.isCustom) { model.isCustom = true }
                    .accessibilityIdentifier("giftCard.amount.other")
            }
            if model.isCustom {
                PantopusTextField(
                    "Amount, \(BusinessMoneyFormat.money(model.offer.minCents)) to \(BusinessMoneyFormat.money(model.offer.maxCents))",
                    text: $model.typed,
                    placeholder: "40",
                    keyboardType: .decimalPad,
                    identifier: "giftCard.amount.typed",
                    leadingText: "$"
                )
            }
        }
    }

    private var recipient: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            title("Who it's for")
            Picker("Who it's for", selection: $model.isForSomeoneElse) {
                Text("Me").tag(false)
                Text("Someone else").tag(true)
            }
            .pickerStyle(.segmented)
            .accessibilityIdentifier("giftCard.who")
            if model.isForSomeoneElse {
                PantopusTextField("Their name (optional)", text: $model.recipientName, placeholder: "Dora", identifier: "giftCard.name")
                PantopusTextField(
                    "Their email",
                    text: $model.recipientEmail,
                    placeholder: "dora@example.com",
                    keyboardType: .emailAddress,
                    contentType: .emailAddress,
                    identifier: "giftCard.email"
                )
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                PantopusTextField(
                    "A note (optional)",
                    text: $model.note,
                    placeholder: "Coffee's on me",
                    identifier: "giftCard.note",
                    axis: .vertical
                )
                .onChange(of: model.note) { _, new in if new.count > 300 { model.note = String(new.prefix(300)) } }
            } else {
                Text("We email you the code. Add it in Orders, bookings & rewards, under Rewards, or type it in your bag.")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var payBar: some View {
        PantopusButton(
            title: model.amountCents.map { "Pay \(BusinessMoneyFormat.money($0))" } ?? "Pay",
            kind: .business,
            isLoading: model.isPaying,
            isEnabled: model.amountCents != nil
        ) {
            Keyboard.close()
            await model.pay()
        }
        .accessibilityIdentifier("giftCard.pay")
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .frame(maxWidth: 640)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
    }

    // MARK: - After

    private func finished(_ outcome: GiftCardBuyModel.Outcome) -> some View {
        let headline: String
        let words: String
        switch outcome {
        case let .sent(amount, email?):
            headline = "Your \(amount) gift card is on its way"
            words = "We emailed the code to \(email), and a receipt to you."
        case let .sent(amount, nil):
            headline = "Your \(amount) gift card is ready"
            words = "We emailed you the code. Add it in Orders, bookings & rewards, under Rewards, "
                + "or type it in your bag at \(model.businessName)."
        case let .checking(amount):
            headline = "Checking your payment"
            words = "As soon as your \(amount) goes through, the code is emailed. You don't have to pay again."
        }
        return EmptyState(
            icon: .gift,
            headline: headline,
            subcopy: words,
            cta: EmptyState.CTA(title: "Done") { dismiss() },
            tint: Theme.Color.businessBg,
            accent: Theme.Color.business
        )
        .frame(maxHeight: .infinity)
        .accessibilityIdentifier("giftCard.done")
    }

    // MARK: - Parts

    private func title(_ text: String) -> some View {
        Text(text)
            .scaledFont(14, weight: .bold)
            .foregroundStyle(Theme.Color.appText)
            .accessibilityAddTraits(.isHeader)
    }

    private func chip(_ label: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(on ? Theme.Color.appTextInverse : Theme.Color.appText)
                // "$100.00" is never broken: it gets smaller where even the wider column is too narrow.
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .padding(.horizontal, Spacing.s1)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(Capsule().fill(on ? Theme.Color.businessSolid : Theme.Color.appSurface))
                .overlay(Capsule().stroke(on ? Color.clear : Theme.Color.appBorder, lineWidth: 1))
                .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
    }
}
