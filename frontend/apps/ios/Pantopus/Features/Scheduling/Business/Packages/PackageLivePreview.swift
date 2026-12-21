//
//  PackageLivePreview.swift
//  Pantopus
//
//  What a buyer sees of a package: its summary and what its credits are good for. The buy sheet (`BuyPackageView`)
//  draws them, and so does the preview beside the package editor on a big screen (`FormShell.livePreview(_:)`).
//

import SwiftUI

/// The package as it is being edited, as the buy sheet will show it.
struct PackageLivePreview: View {
    let model: PackageEditorViewModel

    private var name: String {
        let trimmed = model.name.trimmingCharacters(in: .whitespaces)
        return trimmed.isEmpty ? "Package" : trimmed
    }

    /// As the buy sheet words it; the editor knows the service's name.
    private var service: String {
        guard let id = model.selectedEventTypeId else { return "All of this provider's services" }
        return model.eventTypes.first { $0.id == id }?.name ?? "The selected service"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            LivePreviewHeading(text: "What buyers see")
            if model.phase == .loading {
                Shimmer(height: 132, cornerRadius: Radii.xl)
                Shimmer(height: 52, cornerRadius: Radii.lg)
            } else {
                PackageSummaryCard(
                    name: name,
                    sessions: model.sessionsCount,
                    perSession: model.perSessionLabel,
                    total: SchedulingMoney.format(cents: SchedulingMoney.parseCents(model.priceText))
                )
                PackageEligibleRow(service: service, accent: model.accent, accentBg: model.accentBg)
                    .padding(.top, Spacing.s1)
                if !model.isActive {
                    LivePreviewFacts(facts: [.init(icon: .eyeOff, text: "Off: buyers can't purchase it")], accent: model.accent)
                }
            }
        }
    }
}

struct PackageSummaryCard: View {
    let name: String
    let sessions: Int
    let perSession: String
    let total: String

    var body: some View {
        PkgCard {
            Text(name)
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            line(label: "\(sessions) session\(sessions == 1 ? "" : "s") × \(perSession)", value: total)
            line(label: "Per session", value: perSession)
            Divider()
                .background(Theme.Color.appBorder)
                .padding(.vertical, 3)
            line(label: "Total", value: total, strong: true)
        }
    }

    private func line(label: String, value: String, strong: Bool = false) -> some View {
        HStack {
            Text(label)
                .font(.system(size: strong ? 13.5 : 12.5, weight: strong ? .bold : .medium))
                .foregroundStyle(strong ? Theme.Color.appText : Theme.Color.appTextStrong)
            Spacer()
            Text(value)
                .font(.system(size: strong ? 16 : 13, weight: .bold))
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appText)
        }
    }
}

struct PackageEligibleRow: View {
    let service: String
    let accent: Color
    let accentBg: Color

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Icon(.ticketCheck, size: 16, color: accent)
                .padding(.top, 1)
            VStack(alignment: .leading, spacing: 2) {
                Text("Use credits on")
                    .font(.system(size: 11.5, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Text(service)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextStrong)
            }
            Spacer()
        }
        .padding(.horizontal, 13)
        .padding(.vertical, 11)
        .background(accentBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }
}
