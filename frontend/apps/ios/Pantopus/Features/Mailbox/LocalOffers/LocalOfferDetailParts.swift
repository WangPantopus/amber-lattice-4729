//
//  LocalOfferDetailParts.swift
//  Pantopus
//
//  Two small parts of the local offer screen (`LocalOfferDetailView`): Directions, and tier E3's read ring.
//

import CoreLocation
import SwiftUI

/// Directions to the business in Apple Maps: to its point when the server says the point is exact, to its public
/// street address otherwise, and by name near the person for a business that keeps its address private (its point is
/// only near it, so it is never used).
enum LocalOfferDirections {
    @MainActor
    static func open(businessName: String, place: LocalOfferPlaceDTO?) {
        if let place, !place.approximate, let latitude = place.latitude, let longitude = place.longitude {
            BusinessMapOpen.directions(to: CLLocationCoordinate2D(latitude: latitude, longitude: longitude), name: businessName)
            return
        }
        var components = URLComponents()
        components.scheme = "https"
        components.host = "maps.apple.com"
        let exactAddress = place?.approximate == false && place?.address != nil ? place?.addressLine : nil
        components.queryItems = [
            URLQueryItem(name: exactAddress == nil ? "q" : "daddr", value: exactAddress ?? businessName),
            URLQueryItem(name: "dirflg", value: "d")
        ]
        if let url = components.url { UIApplication.shared.open(url) }
    }
}

/// Under the ticket, from what the business's page shows publicly: what its verification is, whether it is open,
/// and where it is.
@MainActor
struct LocalOfferFacts: View {
    let offer: LocalOfferDTO

    var body: some View {
        let rows = facts
        if !rows.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                ForEach(rows, id: \.text) { row in
                    HStack(alignment: .top, spacing: Spacing.s2) {
                        Icon(row.icon, size: 15, color: row.ink)
                        Text(row.text)
                            .font(.system(size: 13, weight: row.strong ? .semibold : .regular))
                            .foregroundStyle(row.strong ? row.ink : Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: Spacing.s0)
                    }
                }
            }
            .padding(.horizontal, Spacing.s1)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("localOfferDetail.facts")
        }
    }

    private struct Fact {
        let icon: PantopusIcon
        let text: String
        let ink: Color
        var strong = false
    }

    private var facts: [Fact] {
        var rows: [Fact] = []
        if let verification = offer.business.verification {
            rows.append(Fact(icon: .shieldCheck, text: verification.text, ink: Theme.Color.successDk, strong: true))
        }
        if let line = offer.hours?.openLine, !line.isEmpty {
            let open = offer.hours?.openNow == true
            rows.append(Fact(icon: .clock, text: line, ink: open ? Theme.Color.successDk : Theme.Color.appTextSecondary))
        }
        let distance = LocalOfferTicketModel.distanceText(offer.distanceMiles)
        let place = [offer.place?.addressLine, distance].compactMap { $0 }.joined(separator: " \u{00B7} ")
        if !place.isEmpty {
            rows.append(Fact(icon: .mapPin, text: place, ink: Theme.Color.appTextSecondary))
        }
        return rows
    }
}

/// Tier E3's read ring: fills over the foreground time a read needs, then says what the home earned.
@MainActor
struct LocalOfferReadRing: View {
    let progress: Double
    let outcome: LocalOfferDetailViewModel.ReadOutcome

    var body: some View {
        HStack(spacing: 6) {
            ZStack {
                Circle().stroke(Theme.Color.appSurfaceSunken, lineWidth: 3)
                Circle()
                    .trim(from: 0, to: earned ? 1 : progress)
                    .stroke(
                        earned ? Theme.Color.success : Theme.Color.primary600,
                        style: StrokeStyle(lineWidth: 3, lineCap: .round)
                    )
                    .rotationEffect(.degrees(-90))
                    .animation(.linear(duration: 0.2), value: progress)
                if earned {
                    Icon(.check, size: 11, strokeWidth: 3, color: Theme.Color.success)
                }
            }
            .frame(width: 22, height: 22)
            Text(label)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(earned ? Theme.Color.success : Theme.Color.appTextSecondary)
                .lineLimit(1)
        }
        .frame(minWidth: 84, minHeight: 44, alignment: .trailing)
        .padding(.trailing, Spacing.s2)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
        .accessibilityIdentifier("localOfferDetail.readRing")
    }

    private var earned: Bool {
        if case .earned = outcome { return true }
        return false
    }

    private var label: String {
        switch outcome {
        case .reading: "Reading\u{2026}"
        case let .earned(cents, _): "+\(cents)\u{00A2} earned"
        case .none: "Read"
        }
    }
}

/// The server's lines in its order: the coupon's line in green, the total bold.
@MainActor
struct OfferQuoteLines: View {
    let lines: [MoneyLineDTO]

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ForEach(Array(lines.enumerated()), id: \.offset) { index, line in
                HStack {
                    Text(line.label)
                    Spacer(minLength: Spacing.s2)
                    Text(line.text)
                        .monospacedDigit()
                }
                .font(.system(size: 14, weight: weight(line)))
                .foregroundStyle(line.key == "coupon" ? Theme.Color.success : Theme.Color.appText)
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s3)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("offerCheckout.line.\(line.key)")
                if index < lines.count - 1 {
                    Rectangle()
                        .fill(Theme.Color.appBorderSubtle)
                        .frame(height: 1)
                        .padding(.horizontal, Spacing.s4)
                }
            }
        }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
    }

    private func weight(_ line: MoneyLineDTO) -> Font.Weight {
        line.key == "total" || line.key == "coupon" ? .semibold : .regular
    }
}
