//
//  PlaceRiskAtAGlance.swift
//  Pantopus
//
//  "At a glance" on Risk & readiness: each topic's result, the area it
//  covers, its evidence, source and date. In two columns (an iPad, the open
//  iPhone Duo sideways) it is the page's index too: a topic brings its card
//  into view and marks it for a moment. A phone's rows are plain text, as
//  before: its cards follow right under them.
//

import SwiftUI

struct PlaceRiskAtAGlance: View {
    let topics: [PlaceSectionEnvelope]
    let vm: PlaceDetailViewModel
    let onShow: (PlaceSectionID) -> Void
    @Environment(\.placeColumnsSplit) private var twoColumns

    /// The topics with a card of their own on the page.
    private static let withCard: Set<PlaceSectionID> = [
        .heatCold, .flood, .seismic, .wildfire, .leadRadon, .drinkingWater, .environmentalHazards
    ]

    var body: some View {
        PlaceDetailSectionLabel(text: "At a glance")
        PlaceGroupSurface {
            ForEach(Array(topics.enumerated()), id: \.element.id) { index, env in
                if index > 0 { PlaceRowDivider() }
                PlaceEvidenceRow(
                    env: env,
                    verifiesFirst: vm.verifiesFirst,
                    onOpen: show(env.id),
                    openHint: "Goes to its card on this page.",
                    onUnlock: vm.verifyAction
                )
            }
        }
        // Beside the details, not over them, in two columns.
        Text(
            "No overall score: each topic stands on its own evidence. "
                + (twoColumns ? "The details keep every source and limit." : "The details below keep every source and limit.")
        )
        .font(Theme.Font.caption)
        .foregroundStyle(Theme.Color.appTextMuted)
        .padding(.top, 8)
    }

    private func show(_ id: PlaceSectionID) -> (() -> Void)? {
        guard twoColumns, Self.withCard.contains(id) else { return nil }
        return { onShow(id) }
    }
}

/// A topic's card on the page, for `PlaceRiskAtAGlance` to go to, with an edge around it for the moment after.
struct PlaceRiskTopicCard: ViewModifier {
    let id: PlaceSectionID
    let marked: PlaceSectionID?
    let read: AccessibilityFocusState<PlaceSectionID?>.Binding
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Not the topic's own ID, which its row in the list has too.
    struct Anchor: Hashable {
        let id: PlaceSectionID
    }

    func body(content: Content) -> some View {
        content
            .overlay {
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .strokeBorder(Theme.Color.primary600, lineWidth: 2)
                    .opacity(marked == id ? 1 : 0)
                    .animation(reduceMotion ? nil : .easeOut(duration: 0.4), value: marked)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
            .accessibilityFocused(read, equals: id)
            .id(Anchor(id: id))
    }
}
