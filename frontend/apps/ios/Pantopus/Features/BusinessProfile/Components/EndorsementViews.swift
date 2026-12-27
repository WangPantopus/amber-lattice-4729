//
//  EndorsementViews.swift
//  Pantopus
//
//  "Local endorsements" on a business's page, and the checklist that gives one.
//

import SwiftUI

/// What homes nearby endorse the business for, most first.
@MainActor
struct LocalEndorsementsCard: View {
    let summary: BusinessEndorsementsDTO

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("\(summary.count) endorsement\(summary.count == 1 ? "" : "s") from nearby residents")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            ForEach(summary.byCategory) { row in
                VStack(spacing: Spacing.s1) {
                    HStack {
                        Text(EndorsementCategory.label(row.category))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                        Spacer()
                        Text("\(row.count)")
                            .fontWeight(.semibold)
                            .foregroundStyle(Theme.Color.business)
                    }
                    .font(.system(size: 12))
                    GeometryReader { space in
                        Capsule()
                            .fill(Theme.Color.business)
                            .frame(width: space.size.width * share(row))
                    }
                    .frame(height: 6)
                    .background(Theme.Color.appSurfaceSunken, in: Capsule())
                    .accessibilityHidden(true)
                }
                .accessibilityElement(children: .combine)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessProfile.endorsements")
    }

    private func share(_ row: BusinessEndorsementsDTO.Category) -> CGFloat {
        let most = summary.byCategory.map(\.count).max() ?? 1
        return CGFloat(row.count) / CGFloat(max(1, most))
    }
}

enum EndorsementCategory {
    /// The server keeps categories in lowercase; businesses made before names were saved carry old slugs.
    static func label(_ raw: String) -> String {
        if let known = BusinessCategory.label(forLegacySlug: raw) { return known }
        return raw.prefix(1).uppercased() + raw.dropFirst()
    }
}

/// "Endorse for": the business's own categories, each on or off.
@MainActor
struct EndorseSheet: View {
    let businessId: String
    let businessName: String
    let categories: [String]
    let model: BusinessEndorsementModel
    @Environment(\.dismiss) private var dismiss
    /// The iPad card's height at the default text size: the bar and the words above the list, and a row for each category.
    @ScaledMetric(relativeTo: .body) private var chromeHeight: CGFloat = 160
    @ScaledMetric(relativeTo: .body) private var rowHeight: CGFloat = 50

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    Text("What would you tell people nearby \(businessName) is good at? It counts once for your home.")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    VStack(spacing: Spacing.s0) {
                        ForEach(categories, id: \.self) { category in
                            row(category)
                        }
                    }
                    .background(Theme.Color.appSurface)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    if let problem = model.problem {
                        Text(problem)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(Theme.Color.error)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("endorse.problem")
                    }
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Endorse")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
        }
        .frame(idealHeight: chromeHeight + rowHeight * CGFloat(categories.count))
        .presentationDetentsFittingContentOnIPad([.medium, .large])
        .onDisappear { model.clearProblem() }
        .accessibilityIdentifier("endorse")
        .closesOnEscape("Done") { dismiss() }
    }

    private func row(_ category: String) -> some View {
        let isOn = model.endorses(category)
        return Button { Task { await model.toggle(category, businessId: businessId) } } label: {
            HStack(spacing: Spacing.s3) {
                Text(EndorsementCategory.label(category))
                    .font(.system(size: 15))
                    .foregroundStyle(Theme.Color.appText)
                Spacer()
                if model.changing == category {
                    ProgressView()
                } else if isOn {
                    Icon(.check, size: 18, strokeWidth: 2.4, color: Theme.Color.business)
                }
            }
            .padding(.horizontal, Spacing.s4)
            .frame(minHeight: 50)
            .contentShape(Rectangle())
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .disabled(model.changing != nil)
        .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("endorse.category.\(category)")
    }
}
