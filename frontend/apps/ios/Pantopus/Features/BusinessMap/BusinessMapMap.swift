//
//  BusinessMapMap.swift
//  Pantopus
//
//  The business map's map (build contract §1, MapKit as the Pulse map): count bubbles in a wide view, the Pantopus
//  businesses gathered into pills there, and up close the listing pins and the Pantopus pills, overlapping ones as one
//  pin with its count (a tap zooms in, as on the Pulse map). Apple's own points of interest are left off, so the
//  map's pins are the only businesses on it.
//

import MapKit
import SwiftUI

struct BusinessMapMap: View {
    let map: BusinessMapModel
    let onPick: (BusinessMapItem) -> Void

    var body: some View {
        let wide = map.searchPins == nil && (map.mode == .cells || map.mode == .zoomIn)
        Map(position: Binding(get: { map.position }, set: { map.position = $0 })) {
            UserAnnotation()
            if wide, map.mode == .cells {
                let largest = map.largestCell
                ForEach(map.cells) { cell in
                    Annotation("", coordinate: CLLocationCoordinate2D(latitude: cell.lat, longitude: cell.lng), anchor: .center) {
                        BusinessMapCountBubble(count: cell.count, largest: largest)
                            .onTapGesture { map.flyIn(to: CLLocationCoordinate2D(latitude: cell.lat, longitude: cell.lng)) }
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel("\(BusinessMapWords.count(cell.count)) businesses, zoom in")
                            .accessibilityAddTraits(.isButton)
                            .accessibilityIdentifier("businessMap.cell.\(cell.cell)")
                    }
                    .annotationTitles(.hidden)
                }
            }
            ForEach(map.groups) { group in
                // Gathered in a wide view, the pill hangs under its area's count bubble rather than over it.
                let hangs = wide && group.count > 1
                Annotation("", coordinate: hangs ? map.underBubble(group.coordinate) : group.coordinate, anchor: hangs ? .top : .center) {
                    pin(group, wide: wide)
                }
                .annotationTitles(.hidden)
            }
            if let addr = map.searchedAddress, addr.isAddress {
                Annotation("", coordinate: addr.coordinate, anchor: .center) {
                    ZStack {
                        Circle()
                            .fill(Theme.Color.error.opacity(0.24))
                            .frame(width: 30, height: 30)
                        Circle()
                            .fill(Theme.Color.error)
                            .frame(width: 14, height: 14)
                            .overlay(Circle().stroke(Color.white, lineWidth: 2.5))
                    }
                    .shadow(color: .black.opacity(0.28), radius: 4, y: 2)
                    .accessibilityLabel("Searched address, \(addr.shortLabel)")
                    .accessibilityIdentifier("businessMap.searchedPin")
                }
                .annotationTitles(.hidden)
            }
        }
        .mapStyle(.standard(pointsOfInterest: .excludingAll))
        .mapControls {}
        .onMapCameraChange(frequency: .continuous) { _ in
            if !map.moving { map.moving = true }
        }
        .onMapCameraChange(frequency: .onEnd) { context in
            map.moving = false
            map.moved(to: context.region)
        }
        .background {
            GeometryReader { geo in
                Color.clear
                    .onAppear { map.mapSize = geo.size }
                    .onChange(of: geo.size) { _, size in map.mapSize = size }
            }
        }
        .accessibilityIdentifier("businessMap.map")
    }

    @ViewBuilder
    private func pin(_ group: BusinessPinGroup, wide: Bool) -> some View {
        let chosen = map.chosen?.id == group.id
        if group.count > 1, wide, group.lead.isOnPantopus {
            // A wide view: the Pantopus businesses of an area as one pill.
            BusinessMapPantopusGather(count: group.count)
                .onTapGesture { map.flyIn(to: group.region.center) }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(group.count) businesses on Pantopus here, zoom in")
                .accessibilityAddTraits(.isButton)
                .accessibilityIdentifier("businessMap.gather.\(group.id)")
        } else if group.count > 1 {
            drawn(group.lead, chosen: chosen)
                // Its own width: on a 26 pt dot "99+" was squeezed to "…".
                .overlay(alignment: .topTrailing) { ReinventedPinCount(count: group.count).fixedSize().offset(x: 8, y: -8) }
                .onTapGesture { if !map.zoom(into: group) { onPick(group.lead) } }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(group.count) businesses here, \(group.lead.name) and others")
                .accessibilityHint("Zooms in")
                .accessibilityAddTraits(.isButton)
                .accessibilityIdentifier("businessMap.group.\(group.id)")
        } else {
            drawn(group.lead, chosen: chosen)
                .onTapGesture { onPick(group.lead) }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(group.lead.spokenName + (chosen ? ", selected" : ""))
                .accessibilityAddTraits(chosen ? [.isButton, .isSelected] : .isButton)
                .accessibilityIdentifier("businessMap.pin.\(group.id)")
        }
    }

    @ViewBuilder
    private func drawn(_ item: BusinessMapItem, chosen: Bool) -> some View {
        switch item {
        case let .business(marker):
            BusinessMapBusinessPin(marker: marker, chosen: chosen)
        case let .listing(listing):
            BusinessMapListingPin(listing: listing, chosen: chosen, showsIcon: map.showsIcons, showsName: map.showsNames)
        }
    }
}
