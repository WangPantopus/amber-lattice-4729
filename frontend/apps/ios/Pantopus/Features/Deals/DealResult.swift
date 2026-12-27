//
//  DealResult.swift
//  Pantopus
//
//  A result read in two seconds (`docs/product/deal-agent/17-founder-review.md`, 1.4 and 2.2, and `17-review-screens.html`, 80 and 81):
//  where it stands in the server's one word, the price as the largest thing, and why this one behind a closed row.
//

import SwiftUI

/// Where a deal stands: the server's word, in its color. Without one there is nothing to draw.
struct DealBadgeLabel: View {
    let badge: DealBadge?
    /// The box it stands on: on one of its own color it is white, or nobody would see its edge.
    var on = DealCard.Tone.plain

    var body: some View {
        if let badge {
            if let line = badge.line {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    pill(badge)
                    Text(line)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextStrong)
                        .fixedSize(horizontal: false, vertical: true)
                }
            } else {
                pill(badge)
            }
        }
    }

    private func pill(_ badge: DealBadge) -> some View {
        Text(badge.label.dotsStay)
            .scaledFont(12, weight: .semibold)
            .foregroundStyle(ink)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 9)
            .padding(.vertical, 3)
            .background(fill, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .accessibilityIdentifier("deal.badge.\(badge.key)")
    }

    private var ink: Color {
        switch badge?.tone {
        case "blue": Theme.Color.primaryInkStrong
        case "amber": Theme.Color.warning
        case "green": Theme.Color.success
        default: Theme.Color.appTextStrong
        }
    }

    private var fill: Color {
        switch badge?.tone {
        case "blue": Theme.Color.primary100
        case "amber": on == .warning ? Theme.Color.appSurface : Theme.Color.warningBg
        case "green": on == .good ? Theme.Color.appSurface : Theme.Color.successBg
        default: Theme.Color.appHover
        }
    }
}

extension DealBadge {
    /// The same color as a chip in today's lists.
    var chipVariant: StatusChipVariant {
        switch tone {
        case "blue": .info
        case "amber": .warning
        case "green": .success
        default: .neutral
        }
    }
}

/// "$85 total": the largest thing on a card. What comes after a dot ("Fees included", "Collected tomorrow") stands under it.
struct DealPrice: View {
    let text: String

    private var parts: [String] {
        text.components(separatedBy: " · ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(parts[0])
                .scaledFont(28, weight: .bold)
                .monospacedDigit()
            if parts.count > 1 {
                Text(parts.dropFirst().joined(separator: " · ").dotsStay)
                    .scaledFont(17, weight: .semibold)
            }
        }
        .foregroundStyle(Theme.Color.appText)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// "Why I chose this one ›": closed at first, opened in its place.
struct DealWhy: View {
    var title = "Why I chose this one"
    let line: String
    var identifier = "deal.whyThis"
    @State private var isOpen = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Button { withAnimation(.easeInOut(duration: 0.2)) { isOpen.toggle() } } label: {
                HStack(spacing: Spacing.s1) {
                    Text(title)
                        .scaledFont(15, weight: .semibold)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    Icon(isOpen ? .chevronUp : .chevronRight, size: 14, strokeWidth: 2.4, color: Theme.Color.primaryInk)
                        .accessibilityHidden(true)
                }
                .foregroundStyle(Theme.Color.primaryInk)
                .frame(minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
            }
            .buttonStyle(.plain)
            .accessibilityValue(isOpen ? "Open" : "Closed")
            .accessibilityIdentifier(identifier)
            if isOpen {
                Text(line.dotsStay)
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("\(identifier).line")
            }
        }
    }
}

/// "12 listings checked · 3 matches · Best current total $230", as it is on record, and when it was looked at last.
struct DealProgressLine: View {
    let progress: DealProgress

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(progress.line.dotsStay)
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            if let at = DealTimes.date(progress.asOf) {
                Text("as of \(at.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: Locale(identifier: "en_US"))))")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("deal.progress")
    }
}

extension View {
    /// The one that is recommended: framed, and the only one with a filled button.
    func dealResultFrame() -> some View {
        let shape = RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous)
        return padding(Spacing.s4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface, in: shape)
            .overlay(shape.strokeBorder(Theme.Color.primary600, lineWidth: 2))
    }
}

/// "Change search · Pause · Stop looking": what is there and isn't the next step, in one quiet line where it fits.
struct DealQuietRow: View {
    let acts: [DealAct]

    var body: some View {
        if !acts.isEmpty {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: Spacing.s1) { buttons(isTight: true) }
                VStack(spacing: Spacing.s1) { buttons(isTight: false) }
            }
            .frame(maxWidth: .infinity)
        }
    }

    private func buttons(isTight: Bool) -> some View {
        ForEach(acts, id: \.identifier) { act in
            DealQuietButton(act: act, rests: !act.isEnabled || acts.contains(where: \.isBusy), isTight: isTight)
        }
    }
}

/// While it is read: as high as what comes.
struct DealSkeleton: View {
    var rows = 4

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Shimmer(width: 200, height: 22, cornerRadius: Radii.sm)
            ForEach(0..<rows, id: \.self) { _ in
                Shimmer(height: 66, cornerRadius: Radii.xl)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading")
        .accessibilityIdentifier("deal.loading")
    }
}
