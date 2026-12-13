//
//  LocalOfferDetailParts.swift
//  Pantopus
//
//  Two small parts of the local offer screen (`LocalOfferDetailView`): Directions, and tier E3's read ring.
//

import SwiftUI

/// Directions to the business in Apple Maps. The offer carries no address (a business's mailer never needs the
/// resident's, nor the other way round), so Maps looks the business up by name near the person.
enum LocalOfferDirections {
    @MainActor
    static func open(businessName: String) {
        var components = URLComponents()
        components.scheme = "https"
        components.host = "maps.apple.com"
        components.queryItems = [URLQueryItem(name: "q", value: businessName), URLQueryItem(name: "dirflg", value: "d")]
        if let url = components.url { UIApplication.shared.open(url) }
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
