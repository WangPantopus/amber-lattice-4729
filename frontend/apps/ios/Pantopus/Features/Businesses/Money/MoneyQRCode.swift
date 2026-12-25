//
//  MoneyQRCode.swift
//  Pantopus
//
//  A real QR (CoreImage) of a pay-link or the counter QR's address, drawn
//  once per address at print resolution, plus the share and print actions
//  the money screens offer for it.
//

import CoreImage.CIFilterBuiltins
import SwiftUI
import UIKit

@MainActor
struct MoneyQRCode: View {
    let url: String
    var side: CGFloat = 220

    @State private var image: CGImage?

    /// The white around the code that scanners look for: four of its squares where it is drawn large.
    private var border: CGFloat {
        side >= 300 ? Spacing.s6 : Spacing.s3
    }

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .fill(Theme.Color.appSurface)
            if let image {
                Image(decorative: image, scale: 1)
                    .interpolation(.none)
                    .resizable()
                    .scaledToFit()
                    .padding(border)
            } else {
                RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
                    .fill(Theme.Color.appSurfaceSunken)
                    .padding(border)
            }
        }
        .frame(width: side, height: side)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        // QR codes are dark on light in either appearance, so scanners read them.
        .environment(\.colorScheme, .light)
        .accessibilityElement()
        .accessibilityLabel("QR code for \(url)")
        .accessibilityIdentifier("money.qr")
        .task(id: url) { image = Self.render(url) }
    }

    /// One shared context: CIContext is expensive to make and safe to share.
    private static let context = CIContext()

    static func render(_ string: String, size: CGFloat = 1024) -> CGImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(string.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage, output.extent.width > 0 else { return nil }
        let scale = max(size / output.extent.width, 1)
        let scaled = output.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        return context.createCGImage(scaled, from: scaled.extent)
    }

    /// The system print sheet for the QR, with its address under it.
    static func print(_ url: String, title: String) {
        guard let cgImage = render(url, size: 1200) else { return }
        let info = UIPrintInfo.printInfo()
        info.outputType = .grayscale
        info.jobName = title
        let controller = UIPrintInteractionController.shared
        controller.printInfo = info
        controller.printingItem = UIImage(cgImage: cgImage)
        controller.present(animated: true)
    }
}

/// Copy link · Share · Print, under a link or the counter QR. Share opens from its button: on an iPad it points at it.
@MainActor
struct MoneyLinkActions: View {
    let url: String
    var showsPrint = false
    var printTitle = "Pantopus QR"
    let onCopied: @MainActor () -> Void
    @State private var isSharing = false

    var body: some View {
        HStack(spacing: Spacing.s2) {
            action("Copy link", icon: .copy, identifier: "money.link.copy") {
                UIPasteboard.general.string = url
                onCopied()
            }
            action("Share", icon: .share, identifier: "money.link.share") { isSharing = true }
                .systemShareSheet(isPresented: $isSharing) { [URL(string: url) ?? url] }
            if showsPrint {
                action("Print", icon: .printer, identifier: "money.link.print") {
                    MoneyQRCode.print(url, title: printTitle)
                }
            }
        }
    }

    private func action(
        _ title: String,
        icon: PantopusIcon,
        identifier: String,
        perform: @escaping @MainActor () -> Void
    ) -> some View {
        Button { perform() } label: {
            HStack(spacing: Spacing.s1) {
                Icon(icon, size: 14, strokeWidth: 2, color: Theme.Color.business)
                Text(title)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.business)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
            .background(Theme.Color.businessBg)
            .clipShape(Capsule())
            .pointerLift(cornerRadius: Radii.pill)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}
