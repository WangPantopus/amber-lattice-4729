//
//  LocalOfferQRPanel.swift
//  Pantopus
//
//  The in-store QR (Wave E): the server's signed payload drawn bright and
//  high-contrast inside a slowly turning border, so a screenshot is plainly
//  not the live code, with the code a cashier can type instead. The payload
//  runs out after five minutes; the screen asks for a new one before then.
//

import SwiftUI

@MainActor
struct LocalOfferQRPanel: View {
    let qr: OfferQRResponse
    let businessName: String

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var image: CGImage?
    @State private var turning = false

    var body: some View {
        VStack(spacing: Spacing.s3) {
            ZStack {
                // The turning border: a colour wheel larger than the tile, spun behind its rounded outline.
                AngularGradient(
                    colors: [Theme.Color.primary600, Theme.Color.success, Theme.Color.warningSolid, Theme.Color.primary600],
                    center: .center
                )
                .scaleEffect(1.6)
                .rotationEffect(.degrees(turning ? 360 : 0))
                .animation(reduceMotion ? nil : .linear(duration: 4).repeatForever(autoreverses: false), value: turning)
                .clipShape(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous))
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .fill(Color.white)
                    .padding(5)
                if let image {
                    Image(decorative: image, scale: 1)
                        .interpolation(.none)
                        .resizable()
                        .scaledToFit()
                        .padding(18)
                }
            }
            .frame(width: 232, height: 232)
            // A QR is dark on white in either appearance, so scanners read it.
            .environment(\.colorScheme, .light)
            .accessibilityElement()
            .accessibilityLabel("Your coupon's QR code for \(businessName)")
            .accessibilityIdentifier("localOfferDetail.qrCode")

            Text("Show this to \(businessName) staff at checkout")
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
            VStack(spacing: 2) {
                Text("Or they can type this code")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Text(qr.manualCode)
                    .font(.system(size: 20, weight: .heavy, design: .monospaced))
                    .tracking(1)
                    .foregroundStyle(Theme.Color.appText)
                    .textSelection(.enabled)
                    .accessibilityIdentifier("localOfferDetail.manualCode")
            }
            HStack(spacing: 6) {
                Circle().fill(Theme.Color.success).frame(width: 7, height: 7)
                Text("Live code \u{00B7} Single use \u{00B7} Keep this screen open for staff to scan")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(Theme.Color.successDk)
                    .multilineTextAlignment(.center)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(Spacing.s4)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .task(id: qr.qrPayload) { image = MoneyQRCode.render(qr.qrPayload) }
        .onAppear { turning = true }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("localOfferDetail.qrPanel")
    }
}
