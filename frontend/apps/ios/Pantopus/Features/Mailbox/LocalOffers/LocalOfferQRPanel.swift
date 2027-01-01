//
//  LocalOfferQRPanel.swift
//  Pantopus
//
//  The in-store QR (Wave E): the server's signed payload drawn bright and
//  high-contrast inside a slowly turning border, so a screenshot is plainly
//  not the live code, with the code a cashier can type instead. The payload
//  runs out after five minutes; the screen asks for a new one before then.
//  One that ran out before the next came is taken off the tile, and the typed
//  code, which doesn't run out, stays.
//

import SwiftUI

@MainActor
struct LocalOfferQRPanel: View {
    let qr: OfferQRResponse
    /// The QR can still be scanned; false, it ran out and the next one hasn't come yet.
    let isLive: Bool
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
                .opacity(isLive ? 1 : 0.25)
                .scaleEffect(1.6)
                .rotationEffect(.degrees(turning ? 360 : 0))
                .animation(reduceMotion ? nil : .linear(duration: 4).repeatForever(autoreverses: false), value: turning)
                .clipShape(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous))
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .fill(Color.white)
                    .padding(5)
                if !isLive {
                    Text("This QR ran out.\nGetting a new one\u{2026}")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.center)
                        .padding(18)
                } else if let image {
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
            .accessibilityLabel(isLive ? "Your coupon's QR code for \(businessName)" : "This QR ran out. Getting a new one.")
            .accessibilityIdentifier("localOfferDetail.qrCode")

            Text(isLive ? "Show this to \(businessName) staff at checkout" : "Staff can type this code while the QR comes back")
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
            VStack(spacing: 2) {
                if isLive {
                    Text("Or they can type this code")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Text(qr.manualCode)
                    .font(.system(size: 20, weight: .heavy, design: .monospaced))
                    .tracking(1)
                    .foregroundStyle(Theme.Color.appText)
                    .textSelection(.enabled)
                    .accessibilityIdentifier("localOfferDetail.manualCode")
            }
            HStack(spacing: 6) {
                Circle().fill(isLive ? Theme.Color.success : Theme.Color.warningSolid).frame(width: 7, height: 7)
                Text(isLive
                    ? "Live code \u{00B7} Single use \u{00B7} Keep this screen open for staff to scan"
                    : "Not live right now \u{00B7} Asking for a new QR")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(isLive ? Theme.Color.successDk : Theme.Color.warningStrong)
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
