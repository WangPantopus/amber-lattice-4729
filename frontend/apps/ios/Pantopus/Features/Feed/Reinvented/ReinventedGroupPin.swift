//
//  ReinventedGroupPin.swift
//  Pantopus
//
//  One pin of the new Pulse's map, for itself or for the group it leads. A view of its own (founder's step 1, 2026-12-21:
//  a tap lights the pin): worked out in the map's content, what is lit was drawn again only when something else changed the
//  map, and a tapped pin was lit one tap late.
//

import SwiftUI

struct ReinventedGroupPin: View {
    let model: ReinventedMapModel
    let group: ReinventedPinGroup
    let onOpen: (ReinventedMapModel.Item, [ReinventedMapModel.Item]) -> Void

    var body: some View {
        let lit = model.focused == group.id || group.lead.matches(spotlight: model.spotlightId)
        let drawn = ReinventedMapPin(lead: group, asked: model.ask, focused: lit, pictures: model.picturing.contains(group.id))
        if group.count > 1 {
            drawn
                .scaleEffect(group.clusterScale, anchor: .bottom)
                .overlay(alignment: .topTrailing) { ReinventedPinCount(count: group.count).offset(x: 4, y: -4) }
                .onTapGesture { if !model.zoom(into: group) { onOpen(group.lead, group.members) } }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(group.count) here")
                .accessibilityHint("Zooms in")
                .accessibilityAddTraits(.isButton)
                .accessibilityIdentifier("reinventedPulse.group.\(group.id)")
        } else {
            drawn.onTapGesture { onOpen(group.lead, group.members) }
        }
    }
}
