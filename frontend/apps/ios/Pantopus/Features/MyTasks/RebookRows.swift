//
//  RebookRows.swift
//  Pantopus
//
//  "Rebook a favorite helper" on an iPad and the open iPhone Duo: a line for each helper, two lines across where they
//  fit. The list below keeps its room: the first few helpers show until "Show all", which scrolls once there are many.
//

import SwiftUI

/// The helpers as rows, in place of the phone's strip of cards.
struct RebookRows: View {
    let viewModel: RebookRailViewModel
    let showsAll: Bool
    let onRebook: @MainActor (RebookableGigDTO) -> Void

    /// How many show before "Show all".
    static let fewest = 2
    /// About five rows; more scroll inside it.
    private static let tallest: CGFloat = 300

    @State private var rowsHeight: CGFloat = 0

    var body: some View {
        ScrollView {
            rows
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { rowsHeight = $0 }
        }
        .scrollBounceBehavior(.basedOnSize)
        .frame(height: min(rowsHeight, Self.tallest))
    }

    private var rows: some View {
        FittingColumns(minimum: 300, spacing: Spacing.s2) {
            ForEach(showsAll ? viewModel.items : Array(viewModel.items.prefix(Self.fewest))) { gig in
                row(gig)
            }
        }
        .padding(.horizontal, Spacing.s4)
    }

    private func row(_ gig: RebookableGigDTO) -> some View {
        HStack(spacing: Spacing.s2) {
            RebookHelperAvatar(worker: gig.worker)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                    Text(gig.worker?.displayName ?? "Helper")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                    if let completed = RebookRailViewModel.completedLabel(gig.completedAt) {
                        Text(completed)
                            .font(.system(size: 11))
                            .foregroundStyle(Theme.Color.appTextMuted)
                            .lineLimit(1)
                            .fixedSize()
                    }
                }
                HStack(spacing: 3) {
                    Icon(.star, size: 12, strokeWidth: 2.2, color: Theme.Color.warning)
                    Text(RebookRailViewModel.ratingLabel(gig.worker?.rating))
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize()
                    Text(RebookRailViewModel.taskLabel(category: gig.category, price: gig.price))
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                        .padding(.leading, Spacing.s1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            RebookButton(gig: gig, fillsWidth: false, action: viewModel.rebookAction(gig, onRebook: onRebook))
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("rebookRail.\(gig.id)")
    }
}

/// "Show all 10" beside the title, while there are more helpers than the first few.
struct RebookShowAll: View {
    let count: Int
    @Binding var showsAll: Bool

    var body: some View {
        if count > RebookRows.fewest {
            Spacer(minLength: Spacing.s0)
            Button {
                showsAll.toggle()
            } label: {
                Text(showsAll ? "Show fewer" : "Show all \(count)")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.primaryInk)
                    .lineLimit(1)
                    .fixedSize()
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
            }
            .buttonStyle(.plain)
            .padding(.trailing, Spacing.s4)
            .accessibilityIdentifier("rebookRail.showAll")
        }
    }
}

/// The blue "Rebook", across a card of the strip or as wide as its words in a row.
struct RebookButton: View {
    let gig: RebookableGigDTO
    let fillsWidth: Bool
    let action: @MainActor () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 4) {
                Icon(.arrowsRepeat, size: 13, strokeWidth: 2.2, color: Theme.Color.appTextInverse)
                Text("Rebook")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextInverse)
            }
            .padding(.horizontal, fillsWidth ? Spacing.s0 : Spacing.s3)
            .frame(maxWidth: fillsWidth ? .infinity : nil)
            .frame(height: 34)
            .background(Theme.Color.primarySolid)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .pointerLift(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("rebookRail.\(gig.id).rebook")
    }
}

/// The helper's photo, or their initials.
struct RebookHelperAvatar: View {
    let worker: RebookableWorkerDTO?

    var body: some View {
        if let raw = worker?.avatarUrl, let url = URL(string: raw) {
            CachedAsyncImage(url: url) { image in
                image.resizable().scaledToFill()
            } placeholder: {
                initials
            }
            .frame(width: 40, height: 40)
            .clipShape(Circle())
        } else {
            initials
        }
    }

    private var initials: some View {
        ZStack {
            Circle().fill(Theme.Color.personalBg)
            Text(worker?.initials ?? "?")
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(Theme.Color.primaryInk)
        }
        .frame(width: 40, height: 40)
    }
}
