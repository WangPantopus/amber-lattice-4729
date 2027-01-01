//
//  SavedPlacesMap.swift
//  Pantopus
//
//  Saved places on a big screen: the list on the left and the places on a map on the right (founder, 2026-12-20: the
//  iPhone Duo and iPad screens are "there for a reason ... not the same as iPhone simply"; maps first). Where the
//  window holds two columns (`WideLayout.splits`) the list keeps a phone's width, up to the fold on the open Duo held
//  sideways, and the map takes the rest of the window; a pin opens its place as the row does. Phones and narrow windows
//  keep the list alone, as before.
//

import MapKit
import SwiftUI

/// The saved places list, with the places on a map beside it where the window holds two columns.
struct SavedPlacesBesideMap<Rows: View>: View {
    let rows: [SavedPlaceRow]
    let onOpen: @MainActor (SavedPlaceRow) -> Void
    @ViewBuilder let list: () -> Rows
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var width: CGFloat = 0
    /// The Duo's fold where it runs down the screen (held sideways): the list ends at it.
    @State private var hinge: PlaceHinge?
    /// The map's camera, kept here (for the whole list) rather than in the map, so turning or resizing between one
    /// column and two keeps where the person panned and zoomed to.
    @State private var camera: MapCameraPosition = .automatic
    /// The person moved the map: it stays as they left it. Until then it shows every place, in every shape.
    @State private var moved = false

    /// The list's width beside the map: a phone's, or up to the open Duo's fold.
    private var listWidth: CGFloat {
        foldGap > 0 ? ListBesideDetailWidth.list(in: width, hinge: hinge) : 420
    }

    /// The fold between a list that ends at it and the map's own half; zero elsewhere.
    private var foldGap: CGFloat {
        ListBesideDetailWidth.foldGap(in: width, hinge: hinge)
    }

    var body: some View {
        let allowed = WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
        let wide = WideLayout.splits(width: width, dynamicTypeSize: dynamicTypeSize)
        HStack(spacing: Spacing.s0) {
            list()
                .frame(width: wide ? listWidth : nil)
            if wide {
                Rectangle().fill(Theme.Color.appBorder).frame(width: 1)
                SavedPlacesMap(rows: rows, camera: $camera, moved: $moved, onOpen: onOpen)
                    // The map runs on under the Duo's fold; what it frames and its controls stay past it.
                    .safeAreaPadding(.leading, foldGap)
            }
        }
        // The room it is offered, not its parts' own widths, so it can get narrower too.
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        // A filter or a removal changes the places: frame the ones left.
        .onChange(of: rows.map(\.id)) { _, _ in
            camera = .automatic
            moved = false
        }
        // A turned iPad: the map keeps its scale and loses the places at its sides, so it frames them again in its new shape.
        .task(id: width) {
            try? await Task.sleep(for: .milliseconds(350))
            if !Task.isCancelled, !moved { camera = .automatic }
        }
        .readsPlaceHinge($hinge)
        // On a window that holds both, the list and the map take its whole width. The open Duo asks too: its reading
        // column is narrower than the two (`wideColumnsScreen()` asks on an iPad only).
        .readableColumnWidens(from: allowed ? WideLayout.minimumScreenWidth : .infinity)
    }
}

/// Each saved place as a pin, framed to show them all.
private struct SavedPlacesMap: View {
    let rows: [SavedPlaceRow]
    @Binding var camera: MapCameraPosition
    @Binding var moved: Bool
    let onOpen: @MainActor (SavedPlaceRow) -> Void

    var body: some View {
        Map(position: $camera) {
            ForEach(rows) { row in
                Annotation(row.label, coordinate: CLLocationCoordinate2D(latitude: row.latitude, longitude: row.longitude)) {
                    Button { onOpen(row) } label: {
                        Icon(.mapPin, size: 18, strokeWidth: 2.2, color: Theme.Color.appTextInverse)
                            .frame(width: 34, height: 34)
                            .background(Theme.Color.primarySolid, in: Circle())
                            .overlay(Circle().stroke(Theme.Color.appSurface, lineWidth: 2))
                            .pointerLift(cornerRadius: Radii.pill)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Open \(row.label) on the map")
                    .accessibilityIdentifier("savedPlaces.map.pin.\(row.id)")
                }
            }
        }
        .mapStyle(.standard(pointsOfInterest: .excludingAll))
        // Where the map rests, as a camera to come back to: a moved position carries none of its own.
        .onMapCameraChange(frequency: .onEnd) { context in
            if camera.positionedByUser { moved = true }
            camera = .camera(context.camera)
        }
        .accessibilityIdentifier("savedPlaces.map")
    }
}
