//
//  CrewDayShareSheet.swift
//  Pantopus
//
//  The invitation to hand out: its link, and a card with its QR code to print. Never a private link, a price quote or a
//  home. It is the same for every home, and never shows who has booked.
//

import SwiftUI
import UIKit

struct CrewDayShareSheet: View {
    let day: CrewDayDetailDTO
    let onClose: @MainActor () -> Void
    let onPreview: @MainActor (CrewDayRoute) -> Void
    @State private var copied = false

    var body: some View {
        CrewDaySheet(
            title: "Street invitation",
            line: "The same for every home. It never shows who has booked.",
            closes: "Close",
            detents: [.large],
            onClose: onClose
        ) {
            CrewDayPrintCard(day: day, scales: true)
                .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            CrewDayShareButton(offer: day.offer, isMain: true, title: "Share the link")
            FittingColumns(minimum: 150, spacing: Spacing.s2) {
                CrewDayIconButton(title: "Print a card", icon: .printer) { CrewDayPrinter.print(day) }
                    .accessibilityIdentifier("crewDay.print")
                CrewDayIconButton(title: "Preview", icon: .eye) { onPreview(.invitation(code: day.offer.code)) }
                    .accessibilityIdentifier("crewDay.preview.open")
            }
            Button {
                UIPasteboard.general.string = day.offer.shareUrl
                copied = true
            } label: {
                HStack(spacing: Spacing.s2) {
                    Icon(copied ? .check : .copy, size: 15, color: Theme.Color.primaryInk)
                    // Without what the link says about where it came from.
                    Text(copied ? "Link copied" : String(day.offer.shareUrl.prefix { $0 != "?" }))
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlight()
            }
            .buttonStyle(.plain)
            .accessibilityLabel(copied ? "Link copied" : "Copy the link")
            .accessibilityIdentifier("crewDay.copyLink")
        }
    }
}

/// The card as it is printed: dark on white in either appearance, so a phone reads its code.
struct CrewDayPrintCard: View {
    let day: CrewDayDetailDTO
    /// On screen its words follow the reader's text size; on paper they don't.
    var scales = false

    private var lines: [String] {
        ["\(day.offer.streetLabel), \(day.offer.city)", "\(day.offer.dateText), \(day.offer.windowText)", day.offer.crew?.name ?? ""]
            .filter { !$0.isEmpty }
    }

    private func amount(of price: CrewDayOptionDTO) -> String {
        let cents = price.priceCents ?? 0
        if price.addsTax { return CrewDayEstimate.text(cents).lowercased() }
        return CrewDayMoney.text(cents) + (day.offer.taxIncluded ? " including tax" : "")
    }

    private var below: [String] {
        let price = day.offer.priceOptions.first { !$0.needsLook && $0.priceCents != nil }
        let going = day.offer.confirmed ? "\(day.offer.crew?.name ?? "The crew") is coming that day."
            : "It goes ahead with \(day.offer.minHomes ?? 0) homes by \(day.offer.decideByText ?? ""). No charge if it falls through."
        return [
            price.map { "\($0.label) homes \(amount(of: $0))" } ?? "",
            "Scan to see what's included or ask about your home. You can decide later.",
            going
        ]
        .filter { !$0.isEmpty }
    }

    var body: some View {
        VStack(spacing: Spacing.s1) {
            Text(day.offer.serviceLabel).scaledFont(21, weight: .bold)
            ForEach(lines, id: \.self) { Text($0).scaledFont(14.5) }
            if let code = MoneyQRCode.render(day.offer.shareUrl) {
                Image(decorative: code, scale: 1)
                    .interpolation(.none)
                    .resizable()
                    .scaledToFit()
                    .frame(width: 190, height: 190)
                    .padding(.vertical, Spacing.s3)
                    .accessibilityElement()
                    .accessibilityLabel("QR code that opens the invitation")
            }
            ForEach(below, id: \.self) { Text($0).scaledFont(14.5) }
        }
        .foregroundStyle(Theme.Color.appText)
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .padding(Spacing.s5)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .environment(\.colorScheme, .light)
        .modifier(PaperSize(isPaper: !scales))
    }

    private struct PaperSize: ViewModifier {
        let isPaper: Bool

        func body(content: Content) -> some View {
            if isPaper { content.dynamicTypeSize(.large) } else { content }
        }
    }
}

@MainActor
enum CrewDayPrinter {
    /// The card in the middle of a letter page, through the system's print sheet.
    static func print(_ day: CrewDayDetailDTO) {
        guard let data = page(day) else { return }
        let info = UIPrintInfo.printInfo()
        info.outputType = .general
        info.jobName = day.offer.title
        let controller = UIPrintInteractionController.shared
        controller.printInfo = info
        controller.printingItem = data
        controller.present(animated: true)
    }

    static func page(_ day: CrewDayDetailDTO) -> Data? {
        let paper = CGRect(x: 0, y: 0, width: 612, height: 792)
        let renderer = ImageRenderer(content: CrewDayPrintCard(day: day).frame(width: 360).scaleEffect(1.4).frame(width: 612, height: 792))
        let data = NSMutableData()
        guard let consumer = CGDataConsumer(data: data) else { return nil }
        var box = paper
        guard let context = CGContext(consumer: consumer, mediaBox: &box, nil) else { return nil }
        renderer.render { _, draw in
            context.beginPDFPage(nil)
            draw(context)
            context.endPDFPage()
        }
        context.closePDF()
        return data as Data
    }
}
