//
//  LocalOfferTicket.swift
//  Pantopus
//
//  The perforated amber coupon ticket (A17.5, `docs/designs/A17/coupon.jsx`
//  `CouponTicket`, as Wave E's prototype draws it): a brand panel and a
//  single-use stub joined by a dashed perforation, with round cutouts punched
//  at both ends of it. Drawn from a plain model so the resident's offer and
//  the business's composer preview show the same ticket.
//

import SwiftUI

/// What the ticket shows. Every word is the server's or the composer's.
struct LocalOfferTicketModel: Hashable {
    var businessName: String
    var monogram: String
    var logoURL: URL?
    /// The campaign's photo (16:9), drawn above the ticket; nil for none.
    var heroURL: URL?
    var verified: Bool
    /// "14d left"; nil hides the pill.
    var daysLeftText: String?
    var daysLeft: Int = 14
    /// Under the business's name: "0.4 mi · Local offer".
    var metaLine: String?
    /// "25% OFF"; a postcard or a note shows its headline here.
    var amount: String
    var subline: String?
    /// "$8 minimum · 1 per home".
    var footLine: String?
    /// The single-use code, once the home holds the coupon.
    var code: String?
    /// "Single use", "Redeemed", "Expired".
    var stubLabel: String = "Single use"
    var state: State = .live

    enum State: Hashable {
        case live, redeemed, expired
    }
}

@MainActor
struct LocalOfferTicket: View {
    let model: LocalOfferTicketModel
    /// The stub's width; the perforation runs along its leading edge.
    private let stubWidth: CGFloat = 104
    private let notch: CGFloat = 10

    var body: some View {
        VStack(spacing: Spacing.s2) {
            if let heroURL = model.heroURL {
                LocalOfferHeroPhoto(url: heroURL)
                    .saturation(model.state == .live ? 1 : 0.35)
            }
            ticket
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("localOffer.ticket")
    }

    private var ticket: some View {
        HStack(spacing: Spacing.s0) {
            brandPanel
            stub
                .frame(width: stubWidth)
        }
        .background(
            LinearGradient(
                colors: [Theme.Color.warningBg, Theme.Color.warningLight.opacity(model.state == .live ? 0.6 : 0.25)],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
        )
        .overlay(alignment: .trailing) {
            Perforation()
                .stroke(Theme.Color.warningSolid, style: StrokeStyle(lineWidth: 1.5, dash: [5, 4]))
                .frame(width: 1.5)
                .padding(.vertical, notch + 2)
                .padding(.trailing, stubWidth)
                .accessibilityHidden(true)
        }
        .clipShape(TicketShape(stubWidth: stubWidth, notch: notch, corner: 18), style: FillStyle(eoFill: true))
        .saturation(model.state == .live ? 1 : 0.35)
        .shadow(color: Theme.Color.warningSolid.opacity(0.18), radius: 12, y: 6)
        // The ticket is amber paper in either appearance, so its inks stay the light ones.
        .environment(\.colorScheme, .light)
    }

    private var brandPanel: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            HStack(spacing: 6) {
                if model.verified {
                    pill(icon: .badgeCheck, text: "Verified", ink: Theme.Color.successDk, border: Theme.Color.successLight)
                }
                Spacer(minLength: Spacing.s1)
                if let days = model.daysLeftText {
                    pill(
                        icon: .clock,
                        text: days,
                        ink: model.daysLeft <= 3 ? Theme.Color.error : Theme.Color.warningStrong,
                        border: model.daysLeft <= 3 ? Theme.Color.errorLight : Theme.Color.warningLight
                    )
                }
            }
            .padding(.bottom, Spacing.s3)
            HStack(spacing: 10) {
                LocalOfferMonogram(text: model.monogram, logoURL: model.logoURL, size: 38)
                VStack(alignment: .leading, spacing: 1) {
                    Text(model.businessName)
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                    if let meta = model.metaLine {
                        Text(meta)
                            .font(.system(size: 10.5))
                            .foregroundStyle(Theme.Color.warningDeep)
                            .lineLimit(1)
                    }
                }
            }
            .padding(.bottom, 14)
            Text(model.amount)
                .font(.system(size: 40, weight: .heavy))
                .monospacedDigit()
                .tracking(-1.2)
                .foregroundStyle(Theme.Color.warningStrong)
                .lineLimit(2)
                .minimumScaleFactor(0.5)
                .accessibilityAddTraits(.isHeader)
            if let subline = model.subline, !subline.isEmpty {
                Text(subline)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.warningDeep)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 5)
            }
            if let foot = model.footLine, !foot.isEmpty {
                Rectangle()
                    .fill(Theme.Color.warningLight)
                    .frame(height: 1)
                    .padding(.top, 10)
                Text(foot)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.warningStrong)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, Spacing.s2)
            }
        }
        .padding(EdgeInsets(top: 14, leading: Spacing.s4, bottom: Spacing.s4, trailing: 14))
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var stub: some View {
        VStack(spacing: Spacing.s2) {
            Text(model.stubLabel.uppercased())
                .font(.system(size: 10, weight: .bold))
                .tracking(0.8)
                .foregroundStyle(model.state == .redeemed ? Theme.Color.successDk : Theme.Color.warningStrong)
                .multilineTextAlignment(.center)
            ZStack {
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .fill(Theme.Color.appSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                            .stroke(Theme.Color.warningLight, lineWidth: 1)
                    )
                Icon(
                    model.state == .redeemed ? .circleCheck : .qrCode,
                    size: 34,
                    strokeWidth: 1.8,
                    color: model.state == .redeemed ? Theme.Color.success : Theme.Color.appText
                )
            }
            .frame(width: 64, height: 64)
            if let code = model.code {
                Text(code)
                    .font(.system(size: 10.5, weight: .bold, design: .monospaced))
                    .foregroundStyle(Theme.Color.warningDeep)
                    .lineLimit(2)
                    .minimumScaleFactor(0.7)
                    .multilineTextAlignment(.center)
            }
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, Spacing.s3)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.Color.appSurface.opacity(0.45))
    }

    private func pill(icon: PantopusIcon, text: String, ink: Color, border: Color) -> some View {
        HStack(spacing: 3) {
            Icon(icon, size: 11, strokeWidth: 2.4, color: ink)
            Text(text)
                .font(.system(size: 10, weight: .bold))
                .foregroundStyle(ink)
                .lineLimit(1)
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, 3)
        .background(Theme.Color.appSurface)
        .clipShape(Capsule())
        .overlay(Capsule().stroke(border, lineWidth: 1))
    }
}

/// The campaign's photo, 16:9, as the server cropped it. A photo that can't be loaded takes no room.
@MainActor
struct LocalOfferHeroPhoto: View {
    let url: URL

    var body: some View {
        AsyncImage(url: url) { phase in
            switch phase {
            case let .success(image):
                frame { image.resizable().scaledToFill() }
            case .empty:
                frame { Theme.Color.appSurfaceSunken }
            default:
                EmptyView()
            }
        }
        .accessibilityHidden(true)
        .accessibilityIdentifier("localOffer.hero")
    }

    private func frame(@ViewBuilder _ content: () -> some View) -> some View {
        Color.clear
            .aspectRatio(16.0 / 9.0, contentMode: .fit)
            .overlay(content())
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    }
}

/// The business's logo, or its two letters on the bakery-brown tile the design draws.
@MainActor
struct LocalOfferMonogram: View {
    let text: String
    var logoURL: URL?
    var size: CGFloat = 36

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.26, style: .continuous)
                .fill(LinearGradient(
                    colors: [Theme.Color.warningStrong, Theme.Color.warningDeep],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                ))
            Text(text)
                .font(.system(size: size * 0.34, weight: .heavy))
                .tracking(0.4)
                .foregroundStyle(Theme.Color.appTextInverse)
            if let logoURL {
                AsyncImage(url: logoURL) { image in
                    image.resizable().scaledToFill()
                } placeholder: {
                    Color.clear
                }
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size * 0.26, style: .continuous))
        .environment(\.colorScheme, .light)
        .accessibilityHidden(true)
    }
}

/// A rounded rectangle with a round cutout punched at each end of the perforation.
private struct TicketShape: Shape {
    let stubWidth: CGFloat
    let notch: CGFloat
    let corner: CGFloat

    func path(in rect: CGRect) -> Path {
        var path = Path(roundedRect: rect, cornerRadius: corner, style: .continuous)
        let x = rect.maxX - stubWidth
        path.addEllipse(in: CGRect(x: x - notch, y: rect.minY - notch, width: notch * 2, height: notch * 2))
        path.addEllipse(in: CGRect(x: x - notch, y: rect.maxY - notch, width: notch * 2, height: notch * 2))
        return path
    }
}

private struct Perforation: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.midX, y: rect.minY))
        path.addLine(to: CGPoint(x: rect.midX, y: rect.maxY))
        return path
    }
}

extension LocalOfferTicketModel {
    /// "14d left", "Last day", nil once it's over.
    static func daysLeftText(_ days: Int) -> String? {
        switch days {
        case ..<1: nil
        case 1: "Last day"
        default: "\(days)d left"
        }
    }

    /// "★ 4.8 · 0.4 mi", from what the business's page shows; nil when there is neither.
    static func metaLine(rating: Double?, distanceMiles: Double?) -> String? {
        let stars = rating.map { String(format: "\u{2605} %.1f", $0) }
        let parts = [stars, distanceText(distanceMiles)].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " \u{00B7} ")
    }

    /// "0.4 mi".
    static func distanceText(_ miles: Double?) -> String? {
        // Next door reads as no distance at all, not "0.0 mi".
        guard let miles, miles >= 0.05 else { return nil }
        return miles < 10 ? String(format: "%.1f mi", miles) : "\(Int(miles.rounded())) mi"
    }
}

#if DEBUG
#Preview {
    LocalOfferTicket(model: LocalOfferTicketModel(
        businessName: "Brass Owl Bakery",
        monogram: "BO",
        verified: true,
        daysLeftText: "14d left",
        metaLine: "0.4 mi \u{00B7} Local offer",
        amount: "25% OFF",
        subline: "Your next bakery order or pastry box",
        footLine: "$8 minimum \u{00B7} 1 per home",
        code: "BO-7K9M-2P4X"
    ))
    .padding()
}
#endif
