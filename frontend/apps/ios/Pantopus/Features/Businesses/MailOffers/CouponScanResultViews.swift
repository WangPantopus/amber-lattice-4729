//
//  CouponScanResultViews.swift
//  Pantopus
//
//  The staff scanner's later screens (Wave E, Surface 3): the last check before a coupon is used up (the offer, what
//  was spent in one tap or typed, or not at all, and "Use this coupon"), why it can't be used, and the unmistakable
//  green "Redeemed".
//

import SwiftUI

// MARK: - The last check

@MainActor
struct CouponScanConfirmView: View {
    @Bindable var viewModel: CouponScanViewModel
    let coupon: ScannedCouponDTO
    let businessName: String
    @Environment(\.dynamicTypeSize) private var typeSize

    private var amounts: [Int] {
        coupon.usualAmountsCents ?? []
    }

    /// A free item or a two-for-one names no price: nothing is worked out from the amount, it only counts the sale.
    private var isPriced: Bool {
        coupon.offer.discountType == nil || ["percentage", "fixed"].contains(coupon.offer.discountType ?? "")
    }

    private static let discountAnchor = "couponScan.discountLine"

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                // On a wide sheet the offer and what was spent sit side by side; elsewhere one under the other.
                WideColumns {
                    VStack(alignment: .leading, spacing: Spacing.s3) {
                        offerCard
                    }
                    .placeColumn(.leading, order: 0)
                    VStack(alignment: .leading, spacing: Spacing.s3) {
                        amountCard
                        MailOffersNoteLine(icon: .info, text: withoutAmount)
                    }
                    .padding(.top, Spacing.s3)
                    .placeColumn(.trailing, order: 1, trimsTop: Spacing.s3)
                }
                .padding(.vertical, Spacing.s4)
                .wideColumnsMargins()
            }
            // Over the keyboard on a small phone the discount would sit under the button: it comes into view as it changes.
            .onChange(of: viewModel.isPricing) { _, _ in
                withAnimation { proxy.scrollTo(Self.discountAnchor, anchor: .bottom) }
            }
        }
        footer
    }

    private var offerCard: some View {
        MailOffersCard(identifier: "couponScan.offer") {
            HStack(spacing: 10) {
                Icon(.check, size: 20, strokeWidth: 2.6, color: Theme.Color.success)
                    .accessibilityHidden(true)
                Text("This coupon is good")
                    .scaledFont(17, weight: .bold)
                    .foregroundStyle(Theme.Color.success)
            }
            .accessibilityElement(children: .combine)
            Text(coupon.offer.name)
                .scaledFont(19, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            Text(facts)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    /// "One use · through Tue, Dec 22 · $25.00 minimum · for Fern Hollow Bakery".
    private var facts: String {
        [
            "One use",
            MailOffersFormat.dayText(coupon.offer.expiresAt).map { "through \($0)" },
            coupon.offer.minPurchaseText.map { "\($0) minimum" },
            businessName.isEmpty ? nil : "for \(businessName)"
        ]
        .compactMap { $0 }
        .joined(separator: " \u{00B7} ")
    }

    private var withoutAmount: String {
        let words = ["", "amount comes", "two amounts come", "three amounts come"]
        let usual = amounts.isEmpty || amounts.count > 3 ? "" : " The \(words[amounts.count]) from your usual sales."
        return "It works without an amount too. With one, your results are closer to the truth.\(usual)"
    }

    // MARK: - What was spent

    private var amountCard: some View {
        MailOffersCard(identifier: "couponScan.subtotal") {
            Text("What did they spend, before the discount?")
                .scaledFont(16, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            if !amounts.isEmpty {
                let layout = typeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(spacing: Spacing.s2)) : AnyLayout(HStackLayout(spacing: Spacing.s2))
                layout { ForEach(amounts, id: \.self) { amountButton($0) } }
            }
            PantopusTextField(
                amounts.isEmpty ? "The amount" : "Exact amount",
                text: $viewModel.subtotalText,
                placeholder: "0.00",
                keyboardType: .decimalPad,
                identifier: "couponScan.subtotalField",
                leadingText: "$"
            )
            discountLine
                .id(Self.discountAnchor)
        }
    }

    private func amountButton(_ cents: Int) -> some View {
        let isOn = viewModel.isPicked(cents)
        return Button {
            Keyboard.close()
            viewModel.pickAmount(cents)
        } label: {
            Text(MailOffersFormat.shortDollars(cents: cents))
                .scaledFont(16, weight: .bold)
                .monospacedDigit()
                .foregroundStyle(isOn ? Theme.Color.primaryInk : Theme.Color.appText)
                .frame(maxWidth: .infinity, minHeight: 48)
                .background(isOn ? Theme.Color.primary50 : Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(isOn ? Theme.Color.primary600 : Theme.Color.appBorderStrong, lineWidth: isOn ? 1.5 : 1)
                )
                .contentShape(Rectangle())
                .pointerLift()
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? .isSelected : [])
        .accessibilityIdentifier("couponScan.amount.\(cents / 100)")
    }

    @ViewBuilder private var discountLine: some View {
        if viewModel.isPricing {
            Shimmer(width: 160, height: 18, cornerRadius: Radii.sm)
                .accessibilityLabel("Working out the discount")
        } else if let note = viewModel.subtotalNote {
            MailOffersNoteLine(icon: .alertTriangle, text: note, color: Theme.Color.warning)
                .accessibilityIdentifier("couponScan.discount")
        } else if let discount = viewModel.priced, discount.ok, let off = discount.discountText {
            Text("\(off) off.\(discount.netText.map { " They pay \($0)." } ?? "")")
                .scaledFont(15, weight: .semibold)
                .monospacedDigit()
                .foregroundStyle(Theme.Color.success)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("couponScan.discount")
        } else if let discount = viewModel.priced, let why = discount.refusal?.body ?? discount.text {
            MailOffersNoteLine(icon: .alertTriangle, text: why, color: Theme.Color.warning)
                .accessibilityIdentifier("couponScan.discount")
        } else {
            Text(hint)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var hint: String {
        guard isPriced else { return "It counts the sale in your results." }
        return amounts.isEmpty ? "Type it and the discount shows here." : "Pick one and the discount shows here."
    }

    private var footer: some View {
        VStack(spacing: Spacing.s2) {
            PrimaryButton(title: "Use this coupon", isLoading: viewModel.isRedeeming) {
                Keyboard.close()
                await viewModel.redeem()
            }
            .accessibilityIdentifier("couponScan.redeem")
            Button { viewModel.reset() } label: {
                Text("Cancel, don\u{2019}t use it").frame(minHeight: 44).pointerClickArea().pointerHighlightsWords()
            }
            .scaledFont(15, weight: .semibold)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .disabled(viewModel.isRedeeming)
            .accessibilityIdentifier("couponScan.cancel")
        }
        .padBottomActionWidth()
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s3)
        .padding(.bottom, Spacing.s2)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .top) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
    }
}

// MARK: - It can't be used

/// Why the counter can't take it, in the server's words, and the one thing to do about it.
@MainActor
struct CouponScanRefusedView: View {
    let refusal: CouponRefusalDTO
    let isBusy: Bool
    let onGoOn: @MainActor () async -> Void

    var body: some View {
        ScrollView {
            MailOffersCard(identifier: "couponScan.refused.\(refusal.kind)") {
                HStack(alignment: .top, spacing: 10) {
                    Icon(.x, size: 20, strokeWidth: 2.6, color: Theme.Color.error)
                        .padding(.top, 1)
                        .accessibilityHidden(true)
                    Text(refusal.title)
                        .scaledFont(17, weight: .bold)
                        .foregroundStyle(Theme.Color.error)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                }
                Text(refusal.body)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                GhostButton(title: refusal.button, isLoading: isBusy) { await onGoOn() }
                    .accessibilityIdentifier("couponScan.goOn")
            }
            .padding(Spacing.s4)
            .readableColumnBesideFold()
        }
    }
}

// MARK: - The result

@MainActor
struct CouponScanResultView: View {
    enum Style {
        case success
        case warning
        case error
    }

    let style: Style
    let title: String
    let detail: String?
    let primaryTitle: String
    let primaryIdentifier: String
    let onPrimary: @MainActor () -> Void
    let onDone: @MainActor () -> Void

    /// On a big screen the answer is one block in the middle, the buttons right under its words; on a phone they are at
    /// the foot, by the thumb.
    private var isOneBlock: Bool {
        WideLayout.isBigScreen
    }

    var body: some View {
        VStack(spacing: Spacing.s4) {
            if !isOneBlock { Spacer(minLength: Spacing.s6) }
            Icon(icon, size: 56, strokeWidth: 2.2, color: Theme.Color.appTextInverse)
                .frame(width: 112, height: 112)
                .background(solid, in: Circle())
                .accessibilityHidden(true)
            Text(title)
                .scaledFont(26, weight: .heavy)
                .foregroundStyle(ink)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            if let detail, !detail.isEmpty {
                Text(detail)
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: isOneBlock ? 480 : nil)
            }
            if !isOneBlock { Spacer(minLength: Spacing.s6) }
            VStack(spacing: Spacing.s2) {
                PrimaryButton(title: primaryTitle) { onPrimary() }
                    .accessibilityIdentifier(primaryIdentifier)
                GhostButton(title: "Done") { onDone() }
                    .accessibilityIdentifier("couponScan.done")
            }
            .padBottomActionWidth()
            .padding(.top, isOneBlock ? Spacing.s2 : Spacing.s0)
        }
        .padding(Spacing.s5)
        // Fills the sheet; on the half-folded Duo the block keeps to one side of the crease.
        .centeredClearOfFold()
        .background(wash)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("couponScan.result")
    }

    private var icon: PantopusIcon {
        switch style {
        case .success: .check
        case .warning: .alertTriangle
        case .error: .x
        }
    }

    private var solid: Color {
        switch style {
        case .success: Theme.Color.successSolid
        case .warning: Theme.Color.warningSolid
        case .error: Theme.Color.errorSolid
        }
    }

    private var ink: Color {
        switch style {
        case .success: Theme.Color.success
        case .warning: Theme.Color.warning
        case .error: Theme.Color.error
        }
    }

    private var wash: Color {
        switch style {
        case .success: Theme.Color.successBg
        case .warning: Theme.Color.warningBg
        case .error: Theme.Color.errorBg
        }
    }
}
