//
//  CouponScanResultViews.swift
//  Pantopus
//
//  The staff scanner's two later screens (Wave E, Surface 3): the last check before a coupon is used up (the offer,
//  its minimum, an optional receipt subtotal and the big "Redeem coupon"), and the unmistakable result: green
//  "Redeemed", amber "Already redeemed", red "Expired".
//

import SwiftUI

// MARK: - The last check

@MainActor
struct CouponScanConfirmView: View {
    @Bindable var viewModel: CouponScanViewModel
    let coupon: ScannedCouponDTO

    var body: some View {
        ScrollView {
            // On a wide sheet the offer and the receipt's subtotal sit side by side; elsewhere one under the other.
            WideColumns {
                offerCard
                    .placeColumn(.leading, order: 0)
                subtotalCard
                    .padding(.top, Spacing.s3)
                    .placeColumn(.trailing, order: 1, trimsTop: Spacing.s3)
            }
            .padding(.vertical, Spacing.s4)
            .wideColumnsMargins()
        }
        footer
    }

    private var offerCard: some View {
        MailOffersCard(identifier: "couponScan.offer") {
            HStack(alignment: .top, spacing: Spacing.s3) {
                Icon(.shieldCheck, size: 24, color: Theme.Color.success)
                    .frame(width: 48, height: 48)
                    .background(Theme.Color.successBg, in: Circle())
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(coupon.offer.name)
                        .scaledFont(18, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    if let label = coupon.offer.discountLabel, !label.isEmpty {
                        MailOffersPill(text: label)
                    }
                }
            }
            row("Min purchase", coupon.offer.minPurchaseText ?? "No minimum", ink: Theme.Color.appText)
            row("Status", coupon.stateText, ink: Theme.Color.success)
        }
    }

    private func row(_ label: String, _ value: String, ink: Color) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
            Text(label)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
            Spacer(minLength: Spacing.s2)
            Text(value)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(ink)
                .multilineTextAlignment(.trailing)
        }
        .accessibilityElement(children: .combine)
    }

    private var subtotalCard: some View {
        MailOffersCard(identifier: "couponScan.subtotal") {
            PantopusTextField(
                "Receipt subtotal (optional)",
                text: $viewModel.subtotalText,
                placeholder: "24.50",
                keyboardType: .decimalPad,
                identifier: "couponScan.subtotalField",
                leadingText: "$"
            )
            if viewModel.isPricing {
                Shimmer(width: 120, height: 16, cornerRadius: Radii.sm)
                    .accessibilityLabel("Working out the discount")
            } else if let note = viewModel.subtotalNote {
                MailOffersNoteLine(icon: .alertTriangle, text: note, color: Theme.Color.warning)
                    .accessibilityIdentifier("couponScan.discount")
            } else if let discount = coupon.discount {
                discountLine(discount)
            }
            Text("Adding the subtotal shows what to take off, and lets the owner see what this coupon brought in.")
                .scaledFont(12)
                .foregroundStyle(Theme.Color.appTextMuted)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    @ViewBuilder
    private func discountLine(_ discount: ScannedCouponDTO.Discount) -> some View {
        if discount.ok, let off = discount.discountText {
            VStack(alignment: .leading, spacing: 2) {
                Text("\u{2192} \(off) off")
                    .scaledFont(17, weight: .bold)
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.success)
                if let net = discount.netText {
                    Text("Sale after the coupon: \(net)")
                        .scaledFont(12.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("couponScan.discount")
        } else if let text = discount.text {
            MailOffersNoteLine(icon: .alertTriangle, text: text, color: Theme.Color.warning)
                .accessibilityIdentifier("couponScan.discount")
        }
    }

    private var footer: some View {
        VStack(spacing: Spacing.s2) {
            Button {
                Keyboard.close()
                Task { await viewModel.redeem() }
            } label: {
                ZStack {
                    Text("Redeem coupon")
                        .scaledFont(17, weight: .bold)
                        .foregroundStyle(Theme.Color.appTextInverse)
                        .opacity(viewModel.isRedeeming ? 0 : 1)
                    if viewModel.isRedeeming {
                        ProgressView().tint(Theme.Color.appTextInverse)
                    }
                }
                .frame(maxWidth: .infinity, minHeight: 56)
                .background(Theme.Color.successSolid)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .pointerLift()
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(viewModel.isRedeeming)
            .accessibilityIdentifier("couponScan.redeem")
            Button { viewModel.reset() } label: {
                Text("Cancel").frame(minHeight: 44).pointerClickArea().pointerHighlightsWords()
            }
            .font(.system(size: 15, weight: .semibold))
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
