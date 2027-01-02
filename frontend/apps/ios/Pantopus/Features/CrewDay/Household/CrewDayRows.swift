//
//  CrewDayRows.swift
//  Pantopus
//
//  A visit and a day nearby, as rows: Your Crew Days, Today and a crew's page.
//

import SwiftUI

struct CrewDayVisitRow: View {
    let visit: CrewDayVisitCardDTO
    let onOpen: @MainActor () -> Void

    var body: some View {
        CrewDayRowButton(icon: .calendarCheck, identifier: "crewDay.visitRow", onOpen: onOpen) {
            FittingTitle(title: visit.title, chip: visit.unread ? "New message" : nil)
            Text([visit.crewName, visit.visitText].compactMap { $0 }.joined(separator: ", "))
                .scaledFont(13.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
            Text(visit.state.title)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(visit.state.tone == "warn" ? Theme.Color.warning : Theme.Color.appTextStrong)
                .padding(.top, 2)
            if visit.state.key != "bank_pays", visit.state.who == "you", let line = visit.state.deadlineLine, !line.isEmpty {
                Text(line).scaledFont(13.5, weight: .medium).foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
    }
}

struct CrewDayNearbyRow: View {
    let day: CrewDayOfferDTO
    let onOpen: @MainActor () -> Void

    var body: some View {
        CrewDayRowButton(icon: .truck, identifier: "crewDay.nearbyRow", onOpen: onOpen) {
            FittingTitle(title: day.title, chip: day.standing.flatMap { $0.label.isEmpty ? nil : $0.label })
            Text([day.crew?.name ?? (day.city.isEmpty ? nil : day.city), day.dateText].compactMap { $0 }.joined(separator: ", "))
                .scaledFont(13.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
            if let price = day.priceFrom, let cents = price.priceCents {
                Text(price.addsTax ? CrewDayEstimate.text(cents, isLowest: true) : "From \(CrewDayMoney.text(cents))")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .padding(.top, 2)
            }
        }
    }
}

/// A row's name, its chip beside it or under it.
private struct FittingTitle: View {
    let title: String
    let chip: String?

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: Spacing.s2) { content }
            VStack(alignment: .leading, spacing: Spacing.s1) { content }
        }
    }

    @ViewBuilder private var content: some View {
        Text(title).scaledFont(15.5, weight: .semibold).foregroundStyle(Theme.Color.appText)
        if let chip { CrewDayChip(text: chip, tone: "info") }
    }
}

/// A card that opens something.
struct CrewDayRowButton<Content: View>: View {
    var icon: PantopusIcon?
    /// Shown beside its list now.
    var isChosen = false
    let identifier: String
    let onOpen: @MainActor () -> Void
    @ViewBuilder let content: () -> Content
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.mainButtonKind) private var kind

    var body: some View {
        Button(action: onOpen) {
            HStack(alignment: .center, spacing: Spacing.s3) {
                if let icon, !typeSize.isAccessibilitySize {
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .fill(kind == .business ? Theme.Color.businessBg : Theme.Color.infoBg)
                        .frame(width: 40, height: 40)
                        .overlay(Icon(icon, size: 19, color: kind == .business ? Theme.Color.business : Theme.Color.primaryInk))
                        .accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 2, content: content)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.chevronRight, size: 18, color: Theme.Color.appTextMuted).accessibilityHidden(true)
            }
            .padding(Spacing.s4)
            .background(
                isChosen ? Theme.Color.businessBg : Theme.Color.appSurface,
                in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
            )
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(
                isChosen ? Theme.Color.business : Theme.Color.appBorder,
                lineWidth: 1
            ))
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier(identifier)
    }
}
