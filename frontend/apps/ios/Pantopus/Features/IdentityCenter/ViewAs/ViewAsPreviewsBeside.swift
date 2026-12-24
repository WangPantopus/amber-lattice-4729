//
//  ViewAsPreviewsBeside.swift
//  Pantopus
//
//  "View as" on a big screen: what every audience sees, side by side, to
//  compare at a glance. Three across on an iPad held sideways and on the
//  largest held upright, two on the others held upright and on the open iPhone
//  Duo (one each side of its fold when that runs down). The picker above them
//  marks one and brings it into view; it scrolls with them, so a card has the
//  whole screen. A phone, a narrow window and the accessibility text sizes show
//  the chosen audience's preview alone (`ViewAsView`).
//

import SwiftUI

/// Where the previews go in a page this wide; nil where two don't fit beside each other.
struct ViewAsPreviewColumns: Equatable {
    /// The narrowest a preview gets beside others: its rows are short and one line each, at one size.
    static let minimum: CGFloat = 300
    static let margin = Spacing.s5
    static let gap = Spacing.s5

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
    let onManagePrivacy: @MainActor () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                VStack(spacing: Spacing.s0) {
                    ViewAsPicker(viewModel: viewModel)
                        .id(Self.top)
                    previews
                        .padding(ViewAsPreviewColumns.margin)
                    if let text = viewModel.footerText {
                        ViewAsPrivacyFooter(text: text, onManagePrivacy: onManagePrivacy)
                    }
                }
            }
            .onChange(of: viewModel.selected) { _, audience in
                withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.25)) { show(audience, in: reader) }
            }
            .onAppear {
                // The Duo just opened, or the window grew: the preview that was up stays in view.
                if viewModel.hasPicked { show(viewModel.selected, in: reader) }
            }
        }
        .accessibilityIdentifier("viewAsContent")
    }

    private static let top = "viewAs.top"

    /// Brings a preview into view from its name down; the first row with the picker above it, so the next pick is at hand.
    private func show(_ audience: ViewerAudience, in reader: ScrollViewProxy) {
        if rows.first?.contains(audience) == true {
            reader.scrollTo(Self.top, anchor: .top)
        } else {
            reader.scrollTo(audience, anchor: .top)
        }
    }

    private var previews: some View {
        Grid(alignment: .top, horizontalSpacing: columns.spacing, verticalSpacing: ViewAsPreviewColumns.gap) {
            ForEach(rows, id: \.first) { row in
                GridRow {
                    ForEach(Array(row.enumerated()), id: \.element) { column, audience in
                        cell(audience, width: columns.widths?[column])
                    }
                }
            }
        }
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
        case .failed where audience == .personaAudience && viewModel.hasNoBeacon:
            // Nothing to try again: there is no Beacon to look at.
            note {
                EmptyState(
                    icon: audience.icon,
                    headline: "You don't have a Beacon yet",
                    subcopy: "Once you have one, this shows what its followers see."
                )
            }
        case .failed:
            note {
                ErrorState(headline: "Couldn't load what \(audience.whoSees)") {
                    await viewModel.reload(audience)
                }
            }
        case let .loaded(loaded):
            ViewAsPreviewCard(render: loaded.render, fillsHeight: true)
        }
    }

    /// What stands in a preview's place when there is none.
    private func note(@ViewBuilder _ content: () -> some View) -> some View {
        content()
            .padding(.vertical, Spacing.s5)
            .background(Theme.Color.appBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
    }
}

private extension ViewerAudience {
    /// The end of "Couldn't load what …".
    var whoSees: String {
        switch self {
        case .public: "everyone sees"
        case .personaAudience: "your Beacon's followers see"
        case .neighbor: "someone nearby sees"
        case .connection: "your connections see"
        case .gigParticipant: "someone on a task with you sees"
        case .household: "your household sees"
        }
    }
}
