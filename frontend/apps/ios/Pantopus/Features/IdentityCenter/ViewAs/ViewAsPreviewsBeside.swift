//
//  ViewAsPreviewsBeside.swift
//  Pantopus
//
//  "View as" on a big screen: what every audience sees, side by side, to
//  compare at a glance. Three across on an iPad held sideways, two on one held
//  upright and on the open iPhone Duo held sideways (one each side of its
//  fold). The picker above marks one of them and brings it into view. A phone,
//  a narrow window and the accessibility text sizes show the chosen audience's
//  preview alone (`ViewAsView`).
//

import SwiftUI

/// Where the previews go in a page this wide; nil where two don't fit beside each other.
struct ViewAsPreviewColumns: Equatable {
    /// The narrowest a preview gets: an iPhone SE's content width.
    static let minimum: CGFloat = 343
    static let margin = Spacing.s4
    static let gap = Spacing.s4

    let count: Int
    let spacing: CGFloat
    /// Each column's width beside the Duo's fold; nil where they share the page equally.
    var widths: [CGFloat]?

    @MainActor
    init?(width: CGFloat, hinge: PlaceHinge?) {
        let room = width - 2 * Self.margin
        if let hinge {
            // The fold in the previews' own coordinates, inside the page's margin.
            let inside = PlaceHinge(minX: hinge.minX - Self.margin, maxX: hinge.maxX - Self.margin)
            guard let split = WideLayout.columns(width: room, hinge: inside) else { return nil }
            count = 2
            spacing = split.trailingX - split.leadingWidth
            widths = [split.leadingWidth, split.trailingWidth]
        } else {
            let fitting = Int((room + Self.gap) / (Self.minimum + Self.gap))
            guard fitting >= 2 else { return nil }
            count = min(fitting, 3)
            spacing = Self.gap
        }
    }
}

@MainActor
struct ViewAsPreviewsBeside: View {
    let viewModel: ViewAsViewModel
    let columns: ViewAsPreviewColumns

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                Grid(alignment: .top, horizontalSpacing: columns.spacing, verticalSpacing: Spacing.s4) {
                    ForEach(rows, id: \.first) { row in
                        GridRow {
                            ForEach(Array(row.enumerated()), id: \.element) { column, audience in
                                cell(audience, width: columns.widths?[column])
                            }
                        }
                    }
                }
                .padding(ViewAsPreviewColumns.margin)
            }
            .onChange(of: viewModel.selected) { _, audience in
                withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.25)) { reader.scrollTo(audience) }
            }
            .onAppear {
                // The Duo just opened, or the window grew: the preview that was up stays in view.
                if viewModel.hasPicked { reader.scrollTo(viewModel.selected) }
            }
        }
        .accessibilityIdentifier("viewAsContent")
    }

    private var rows: [[ViewerAudience]] {
        let audiences = viewModel.audiencesBeside
        return stride(from: 0, to: audiences.count, by: columns.count).map {
            Array(audiences[$0..<min($0 + columns.count, audiences.count)])
        }
    }

    /// One audience's preview, as tall as the tallest of its row; the picker's choice has a ring.
    private func cell(_ audience: ViewerAudience, width: CGFloat?) -> some View {
        let isChosen = audience == viewModel.selected
        return preview(audience)
            .overlay {
                if isChosen {
                    RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                        .strokeBorder(audience.pillar.color, lineWidth: 3)
                }
            }
            .frame(width: width)
            .frame(minWidth: 0, maxWidth: width == nil ? .infinity : nil)
            .accessibilityElement(children: .contain)
            .accessibilityAddTraits(isChosen ? .isSelected : [])
            .accessibilityIdentifier("viewAsPreview_\(audience.id)")
            .id(audience)
    }

    @ViewBuilder private func preview(_ audience: ViewerAudience) -> some View {
        switch viewModel.previews[audience] ?? .loading {
        case .loading:
            ViewAsLoadingCard(fillsHeight: true)
        case .failed:
            ErrorState(headline: "Couldn't load \(audience.label)") {
                await viewModel.reload(audience)
            }
            .padding(.vertical, Spacing.s5)
            .background(Theme.Color.appBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
        case let .loaded(loaded):
            ViewAsPreviewCard(render: loaded.render, fillsHeight: true)
        }
    }
}
